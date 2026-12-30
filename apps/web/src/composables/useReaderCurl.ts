import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import type { ComputedRef, Ref, ShallowRef } from 'vue';
import type { useReaderStore } from '../stores/reader';
import { isDesktop } from '../desktop';
import { measureChapterPages, type MeasureInput, type PageChunk } from '../utils/paged-layout';
import { paintTextPage, paintBackOf, type CurlPageStyle } from '../utils/page-curl/texture';

/**
 * 阅读浮层第 8 组「卷曲翻页」（`#849` 「仿真」档）的状态机（本轮从 `ReaderOverlay.vue` 原样搬出）。
 *
 * 搬出的是**纯计算与状态机**：
 *  · 纹理准备（`prepareCurl` / `curlTextureOf` / `curlStyleOf` / `curlSig`）与相邻章预载；
 *  · rAF 驱动的进度（`runCurlAnim`）、起手/收尾（`startPageCurl` / `finishPageCurl`）；
 *  · 跨章 hop（`beginCurlHop` / `animateCurlHop` / `cancelCurlHop`）；
 *  · 手势拖拽三段（`onCurlPointerDown/Move/Up`）。
 *
 * ⚠️ 刻意**没搬**：
 *  · `<template>` 里的 `.se-paged-curl` 结构与 `PageCurl` 组件（结构不动，只把状态交出去）；
 *  · 章边界导航 `nextChapterPastEnd` / `prevChapterToEnd`（它们还牵 `pendingTailFor` / toast / edgeFlash，
 *    属「滚动与翻页」那份状态机）—— 拖拽松手时通过 deps 回调，组件里那两段代码逐字未改；
 *  · 点击翻页的入口 `onPageAreaClick`（它只读 `dragEndAt()` 做「拖后 click」抑制）。
 *
 * 行为零差异：所有阈值（10px 死区、0.28 / 0.6 甩动、CURL_MS=320、缓存 3 页、预热 220/80/360ms）、
 * class / 内联 style 的写法、以及「先撤覆盖层再改页码」的顺序都与搬之前逐字相同。
 */
export interface ReaderCurlDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 分页几何是否生效 */
  pagedActive: ComputedRef<boolean>;
  /** 归一后的翻页动画档位（2 = 仿真） */
  pageAnim: ComputedRef<number>;
  pageCount: ComputedRef<number>;
  /** 页表（页码 → 切片）；纹理只读它，不重建 */
  pagedPages: ShallowRef<PageChunk[][]>;
  pagedReady: Ref<boolean>;
  curPage: Ref<number>;
  /**
   * 正文容器。组件里 `pageBodyEl` 声明在卷曲块**之后**，这里必须用 getter 迟取，
   * 否则 setup 期直接读 `.value` 会 `ReferenceError`（TDZ）。
   */
  pageBodyEl: () => HTMLElement | null;
  gotoPage: (p: number) => void;
  buildPagedInput: () => MeasureInput | null;
  /** 相邻章首屏/末屏预载用（`utils/paged-layout` 的离屏测量） */
  readableNeighborIdx: (dir: -1 | 1) => number | null;
  reducedMotionNow: () => boolean;
  /** 章边界拖拽松手后接下一章 / 上一章（原组件内函数，逐字未改） */
  nextChapterPastEnd: (fromDrag?: boolean) => Promise<void>;
  prevChapterToEnd: (fromDrag?: boolean) => Promise<void>;
}

export function useReaderCurl(deps: ReaderCurlDeps) {
  const {
    r,
    pagedActive,
    pageAnim,
    pageCount,
    pagedPages,
    pagedReady,
    curPage,
    gotoPage,
    buildPagedInput,
    readableNeighborIdx,
    reducedMotionNow,
    nextChapterPastEnd,
    prevChapterToEnd,
  } = deps;
  const bodyEl = deps.pageBodyEl;

/* ════════════════════════════════════════════════════════════════════════
 * `#849` 「仿真」档 = **真卷曲**（几何/光栅器在 `utils/page-curl`）
 *
 * 三条纪律：
 * ① **翻页完成后才改 `curPage`**：卷曲期间 DOM 停在旧页（canvas 在上面画「纸面 + 底板」），
 *    动画结束的同一 tick 里撤覆盖层 + `gotoPage(target)` ⇒ Vue 只 flush 一次，不闪；
 * ② **卷曲过程中零测量、零重排**：纹理用现成的 `PageChunk` 切片重绘，页表**不重建**；
 *    只在起手那一帧读一次容器矩形与 `getComputedStyle`（纯读、不写样式 ⇒ 不触发重排）；
 * ③ 降级链留在 `PageCurl` 内部（WebGL → Canvas2D → CSS 透视 → 无动画）；
 *    系统开了「减少动效」时直接走原来的瞬切（不启动卷曲）。
 *
 * ⚠️ 组件**常驻挂载**（首次翻页后不再卸载）：WebGL 引擎的构造/着色器编译只在第一次付代价，
 * 每翻一页重建一次会把主线程卡出十几毫秒的抖动。
 * ════════════════════════════════════════════════════════════════════════ */
const curlOn = ref(false);
/** 组件是否已挂载（首次翻页前为 false；之后一直留着，靠 `visibility` 隐藏） */
const curlMounted = ref(false);
const curlProgress = ref(0);
const curlDir = ref<1 | -1>(1);
const curlWidth = ref(0);
const curlHeight = ref(0);
const curlDpr = ref(1);
const curlFront = shallowRef<HTMLCanvasElement | null>(null);
const curlBack = shallowRef<HTMLCanvasElement | null>(null);
const curlNext = shallowRef<HTMLCanvasElement | null>(null);
/** 网格密度：Web 锁 20×10、桌面 32×16 */
const curlGrid = computed<[number, number]>(() => (isDesktop() ? [32, 16] : [20, 10]));

/** 卷曲时长（与原「仿真」档的 0.32s 同步，见 `FLIP_MS[2]`） */
const CURL_MS = 320;
/** 纹理缓存上限：当前页 + 前后各一页 */
const CURL_CACHE_MAX = 3;
interface CurlTex { sig: string; front: HTMLCanvasElement }
const curlCache = new Map<number, CurlTex>();
let curlRaf = 0;
let curlStartAt = 0;
let curlTargetPage = 0;
let curlToken = 0;
/** 卷曲期间的「下一次翻页」：最多排队一次 */
let curlPendingDir: -1 | 1 | 0 = 0;
let curlWarmTimer = 0;
/** 跨章卷曲在途（旧章画面冻在覆盖层上，等新章页表就绪再播；见 `beginCurlHop`） */
let curlHop: { dir: -1 | 1 } | null = null;

/** 「仿真」档的手势拖拽状态（pointerdown 起、越过 10px 死区才真正起卷） */
interface CurlDragState {
  pointerId: number;
  startX: number;
  startY: number;
  dir: -1 | 1;
  started: boolean;
  /** 章边界：页表里没有目标页，松手后才走跨章卷曲 */
  edge: boolean;
  /** 章边界但**预载纹理已就绪**：拖拽过程直接起卷（跟手），松手后补切章 */
  hop: boolean;
  lastX: number;
  lastAt: number;
  velocity: number;
}
let curlDrag: CurlDragState | null = null;
/** 最近一次拖拽结束时刻：紧随其后的 click 不能再触发一次翻页 */
let curlDragEndAt = 0;

function num(v: string | undefined, dflt: number): number {
  const n = Number.parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : dflt;
}

/** 从**真实渲染的那一页**取排版参数（与 `.rd-content` 完全同一份，不另写一套默认值） */
function curlStyleOf(view: HTMLElement): { style: CurlPageStyle; sig: string } | null {
  const pageEl = view.querySelector<HTMLElement>('.se-paged-page');
  const content = pageEl?.querySelector<HTMLElement>('.rd-content');
  if (!pageEl || !content) return null;
  const cs = getComputedStyle(content);
  const pEl = content.querySelector<HTMLElement>('p:not(.rd-p-cont)')
    ?? content.querySelector<HTMLElement>('p');
  const pcs = pEl ? getComputedStyle(pEl) : null;
  const titleEl = content.querySelector<HTMLElement>('.rd-book-title');
  const tcs = titleEl ? getComputedStyle(titleEl) : null;
  const bg = getComputedStyle(pageEl).backgroundColor;
  const vars = r.readerStyleVars as Record<string, string>;
  const fontSize = num(cs.fontSize, 20);
  // 缩进/段距按 CSS 变量算：页上第一个 `<p>` 可能是续片（`rd-p-cont` ⇒ text-indent: 0），
  // 直接读它的 `text-indent` 会把整页缩进写成 0。
  const indentEm = Number.parseFloat(vars['--rd-indent'] ?? '');
  const style: CurlPageStyle = {
    background: bg && bg !== 'rgba(0, 0, 0, 0)' ? bg : undefined,
    color: cs.color,
    fontFamily: cs.fontFamily,
    fontWeight: cs.fontWeight,
    fontSize,
    lineHeight: num(cs.lineHeight, fontSize + 12),
    letterSpacing: cs.letterSpacing === 'normal' ? 0 : num(cs.letterSpacing, 0),
    paddingLeft: num(cs.paddingLeft, 16),
    paddingRight: num(cs.paddingRight, 16),
    paddingTop: num(cs.paddingTop, 6),
    paddingBottom: num(cs.paddingBottom, 6),
    paragraphSpacing: num(vars['--rd-ps'], pcs ? num(pcs.marginBottom, 2) : 2),
    indent: Number.isFinite(indentEm) ? fontSize * indentEm : (pcs ? num(pcs.textIndent, fontSize * 2) : fontSize * 2),
    paintTitle: !!tcs && tcs.display !== 'none',
  };
  if (tcs && tcs.display !== 'none') {
    style.titleSize = num(tcs.fontSize, fontSize + 7);
    style.titleColor = tcs.color;
    style.titleFontFamily = tcs.fontFamily;
    style.titleWeight = tcs.fontWeight;
    style.titleLineHeight = num(tcs.lineHeight, (style.titleSize ?? fontSize) * 1.25);
    style.titleAlign = tcs.textAlign === 'center' ? 'center' : tcs.textAlign === 'right' ? 'right' : 'left';
    style.titleMarginTop = num(tcs.marginTop, 0);
    style.titleMarginBottom = num(tcs.marginBottom, 0);
  }
  return { style, sig: JSON.stringify(style) };
}

/** 章节 + 尺寸 + 排版量的复合签名：换章/改字号/换窗口尺寸后旧纹理全部作废 */
function curlSig(base: string, geo: { w: number; h: number; dpr: number }): string {
  return `${r.sourceId ?? ''}|${r.chapterIdx}|${pagedPages.value.length}|${geo.w}x${geo.h}@${geo.dpr}|${base}`;
}

function curlTextureOf(
  pageNo: number,
  geo: { w: number; h: number; dpr: number },
  style: CurlPageStyle,
  sig: string,
): HTMLCanvasElement | null {
  const hit = curlCache.get(pageNo);
  if (hit && hit.sig === sig) return hit.front;
  const chunks = pagedPages.value[pageNo - 1];
  if (!chunks || chunks.length === 0) return null;
  const hasTitle = chunks.some((c) => c.para < 0);
  const tex = paintTextPage({
    width: geo.w,
    height: geo.h,
    dpr: geo.dpr,
    paragraphs: r.displayParagraphs ?? [],
    chunks,
    title: hasTitle ? r.displayTitle || '' : null,
    style,
  });
  curlCache.set(pageNo, { sig, front: tex });
  while (curlCache.size > CURL_CACHE_MAX) {
    const first = curlCache.keys().next();
    if (first.done) break;
    curlCache.delete(first.value);
  }
  return tex;
}

/**
 * 建纹理并把覆盖层亮起（**不启动动画**）：点击翻页、手势拖拽、跨章卷曲共用这一步。
 * 返回 false 表示当前页表/样式还拿不到纹理（例如章边界），调用方走各自的兜底。
 */
function prepareCurl(dir: -1 | 1, target: number): boolean {
  const view = bodyEl()?.querySelector<HTMLElement>('.se-paged-view');
  if (!view) return false;
  const st = curlStyleOf(view);
  if (!st) return false;
  const rect = view.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  if (w < 40 || h < 40) return false;
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const geo = { w, h, dpr };
  const sig = curlSig(st.sig, geo);
  // 正面 = 被翻走的那一页；底板 = 翻完后露出的那一页（回翻时两者互换）
  const sheetPage = dir === 1 ? curPage.value : target;
  const underPage = dir === 1 ? target : curPage.value;
  const front = curlTextureOf(sheetPage, geo, st.style, sig);
  const next = curlTextureOf(underPage, geo, st.style, sig);
  if (!front || !next) return false;

  curlWidth.value = w;
  curlHeight.value = h;
  curlDpr.value = dpr;
  curlFront.value = front;
  curlBack.value = paintBackOf(front, { background: st.style.background });
  curlNext.value = next;
  curlDir.value = dir;
  curlTargetPage = target;
  curlProgress.value = dir === 1 ? 0 : 1;
  curlMounted.value = true;
  curlOn.value = true;
  return true;
}

/** smoothstep 驱动进度；`onDone(token)` 仅在本次动画仍有效时回调 */
function runCurlAnim(from: number, to: number, ms: number, onDone: (token: number) => void): void {
  const token = ++curlToken;
  curlStartAt = performance.now();
  if (curlRaf) cancelAnimationFrame(curlRaf);
  const tick = (now: number): void => {
    if (token !== curlToken) return;
    const t = Math.min(1, Math.max(0, (now - curlStartAt) / Math.max(1, ms)));
    const e = t * t * (3 - 2 * t); // 起手不急、收尾不撞
    curlProgress.value = from + (to - from) * e;
    if (t >= 1) { onDone(token); return; }
    curlRaf = requestAnimationFrame(tick);
  };
  curlRaf = requestAnimationFrame(tick);
}

/** 起手翻页：建纹理后按 CURL_MS 走到终态，交给 `PageCurl` 逐帧驱动 */
function startPageCurl(dir: -1 | 1, target: number): boolean {
  if (!prepareCurl(dir, target)) return false;
  runCurlAnim(dir === 1 ? 0 : 1, dir === 1 ? 1 : 0, CURL_MS, (token) => finishPageCurl(token));
  return true;
}

/** 卷曲收尾：**先撤覆盖层再改页码**，同一 tick 完成 ⇒ 不闪、不重排 */
function finishPageCurl(token: number): void {
  if (token !== curlToken) return;
  if (curlRaf) { cancelAnimationFrame(curlRaf); curlRaf = 0; }
  const target = curlTargetPage;
  curlOn.value = false;
  gotoPage(target);
  const pend = curlPendingDir;
  curlPendingDir = 0;
  if (pend) {
    const t = curPage.value + pend;
    if (t >= 1 && t <= pageCount.value) { startPageCurl(pend, t); return; }
  }
  scheduleCurlWarm();
  scheduleCurlNeighborWarm();
}

function abortCurl(): void {
  curlToken += 1;
  if (curlRaf) { cancelAnimationFrame(curlRaf); curlRaf = 0; }
  curlOn.value = false;
  curlPendingDir = 0;
  curlHop = null;
  curlDrag = null;
}

/**
 * 预热相邻页纹理（`setTimeout` 而非 `requestIdleCallback`：后者在后台标签页可能几秒不跑）。
 * 只画缓存，不动 DOM、不碰页表。
 */
function scheduleCurlWarm(): void {
  if (curlWarmTimer) window.clearTimeout(curlWarmTimer);
  curlWarmTimer = window.setTimeout(() => {
    curlWarmTimer = 0;
    if (!pagedActive.value || pageAnim.value !== 2 || curlOn.value) return;
    const view = bodyEl()?.querySelector<HTMLElement>('.se-paged-view');
    if (!view) return;
    const st = curlStyleOf(view);
    if (!st) return;
    const rect = view.getBoundingClientRect();
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    if (w < 40 || h < 40) return;
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const geo = { w, h, dpr };
    const sig = curlSig(st.sig, geo);
    for (const p of [curPage.value + 1, curPage.value - 1]) {
      if (p >= 1 && p <= pageCount.value) curlTextureOf(p, geo, st.style, sig);
    }
  }, 220);
}

/**
 * 跨章拖拽的**相邻章首屏/末屏**预载（用户 2026-11-09：跨章要能拖拽、跟手）。
 *
 * ## 为什么内容预载还不够
 * `reader` store 会提前把后面几章**正文**取进内存/IndexedDB（`PRELOAD_MAX=8`），但**页表只量当前章**
 * （`usePagedChapter` 只持有当前章的 `pages`）。于是章边界拖拽时拿不到「下一章首页」的切片，
 * 只能等切章 + 重新排版完再播动画（旧实现的 `beginCurlHop`）。
 *
 * 这里在**落到章首/章末页时**提前把相邻章的页表量出来，只留首屏（dir=1）或末屏（dir=-1）的纹理；
 * 拖拽起卷直接用这张纹理当正面/底板，松手后照常切章，等新章页表就绪再补完动画。
 * 与 Legado 上游同构：`prevChapter/nextChapter` 是**已排好版**的 `TextChapter`，
 * `nextPage()/prevPage()` 跨章时直接拿邻章首页/末页（见 `docs/ref/2026-11-07-reader-pagination-scroll-comic-research.md`）。
 */
interface CurlNeighborPage {
  chIdx: number;
  sig: string;
  geo: { w: number; h: number; dpr: number };
  tex: HTMLCanvasElement;
}
let curlNeighborNext: CurlNeighborPage | null = null;
let curlNeighborPrev: CurlNeighborPage | null = null;
let curlNeighborTimer = 0;

function dropCurlNeighbor(): void {
  curlNeighborNext = null;
  curlNeighborPrev = null;
  if (curlNeighborTimer) { window.clearTimeout(curlNeighborTimer); curlNeighborTimer = 0; }
}

/** 落到章首/章末页后延迟预热（留一帧给翻页收尾；不与在途卷曲抢纹理） */
function scheduleCurlNeighborWarm(delay = 80): void {
  if (!canCurlAnim() || curlOn.value || curlHop) return;
  if (curlNeighborTimer) window.clearTimeout(curlNeighborTimer);
  curlNeighborTimer = window.setTimeout(() => {
    curlNeighborTimer = 0;
    void warmCurlNeighbors();
  }, delay);
}

async function warmCurlNeighbors(): Promise<void> {
  if (!canCurlAnim() || curlOn.value || curlHop || !pagedReady.value) return;
  if (curPage.value >= pageCount.value) void warmCurlNeighbor(1);
  if (curPage.value <= 1) void warmCurlNeighbor(-1);
}

/** 量相邻章页表 → 只画首屏/末屏纹理（正文走 store 的预载，通常内存/磁盘命中） */
async function warmCurlNeighbor(dir: -1 | 1): Promise<void> {
  const fromIdx = r.chapterIdx;
  const targetIdx = readableNeighborIdx(dir);
  if (targetIdx === null) return;
  const view = bodyEl()?.querySelector<HTMLElement>('.se-paged-view');
  if (!view) return;
  const st = curlStyleOf(view);
  if (!st) return;
  const rect = view.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  if (w < 40 || h < 40) return;
  const geo = { w, h, dpr: Math.min(2, Math.max(1, window.devicePixelRatio || 1)) };
  const sig = `${curlSig(st.sig, geo)}|n${targetIdx}`;
  const slot = dir === 1 ? curlNeighborNext : curlNeighborPrev;
  if (slot && slot.sig === sig) return;
  const base = buildPagedInput();
  if (!base) return;
  let sec: Awaited<ReturnType<typeof r.loadNeighborChapter>>;
  try {
    sec = await r.loadNeighborChapter(targetIdx);
  } catch {
    return; // 卷标题 / 网络失败：保留旧缓存，拖拽时按原兜底走
  }
  if (!sec.paragraphs.length) return;
  const layout = await measureChapterPages({
    ...base,
    chapterKey: `${r.sourceId ?? ''}|${targetIdx}|${sec.title}`,
    paragraphs: sec.paragraphs,
    title: { ...base.title, text: sec.title },
  });
  if (!layout || !layout.pages.length) return;
  // 测量期间可能已换章 / 翻离边界 / 退出仿真档 ⇒ 结果作废（绝不覆盖正在用的纹理）
  if (!canCurlAnim() || curlOn.value || r.chapterIdx !== fromIdx) return;
  if (dir === 1 ? curPage.value < pageCount.value : curPage.value > 1) return;
  const chunks = dir === 1 ? layout.pages[0] : layout.pages[layout.pages.length - 1];
  if (!chunks?.length) return;
  const hasTitle = chunks.some((c) => c.para < 0);
  const tex = paintTextPage({
    width: w,
    height: h,
    dpr: geo.dpr,
    paragraphs: sec.paragraphs,
    chunks,
    title: hasTitle ? sec.title : null,
    style: st.style,
  });
  const entry: CurlNeighborPage = { chIdx: targetIdx, sig, geo, tex };
  if (dir === 1) curlNeighborNext = entry;
  else curlNeighborPrev = entry;
}

/** 取当前有效的预载纹理（章节/版式/尺寸任一变化都会失配 ⇒ 返回 null 走旧兜底） */
function curlNeighborOf(dir: -1 | 1): CurlNeighborPage | null {
  const c = dir === 1 ? curlNeighborNext : curlNeighborPrev;
  if (!c) return null;
  const view = bodyEl()?.querySelector<HTMLElement>('.se-paged-view');
  if (!view) return null;
  const st = curlStyleOf(view);
  if (!st) return null;
  const rect = view.getBoundingClientRect();
  const geo = {
    w: Math.max(1, Math.round(rect.width)),
    h: Math.max(1, Math.round(rect.height)),
    dpr: Math.min(2, Math.max(1, window.devicePixelRatio || 1)),
  };
  return c.sig === `${curlSig(st.sig, geo)}|n${c.chIdx}` ? c : null;
}

/**
 * 章边界**拖拽起卷**：正面/底板直接取「当前页 + 预载的邻章首屏/末屏」，
 * 不等切章完成 ⇒ 拖拽过程中就有卷曲、跟手。
 */
function prepareCurlHopDrag(dir: -1 | 1): boolean {
  if (!canCurlAnim()) return false;
  const nb = curlNeighborOf(dir);
  const view = bodyEl()?.querySelector<HTMLElement>('.se-paged-view');
  const st = view ? curlStyleOf(view) : null;
  if (!nb || !view || !st) return false;
  const geo = nb.geo;
  const sig = curlSig(st.sig, geo);
  const cur = curlTextureOf(curPage.value, geo, st.style, sig);
  if (!cur) return false;
  curlWidth.value = geo.w;
  curlHeight.value = geo.h;
  curlDpr.value = geo.dpr;
  curlDir.value = dir;
  if (dir === 1) {
    curlFront.value = cur; // 当前章末页被翻走
    curlBack.value = paintBackOf(cur, { background: st.style.background });
    curlNext.value = nb.tex; // 下一章首屏已在底下
    curlProgress.value = 0;
  } else {
    curlFront.value = nb.tex; // 上一章末屏作为被翻回来的那一页
    curlBack.value = paintBackOf(nb.tex, { background: st.style.background });
    curlNext.value = cur; // 当前章首页在底下
    curlProgress.value = 1;
  }
  curlTargetPage = 0;
  curlMounted.value = true;
  curlOn.value = true;
  curlHop = { dir }; // 标记「跨章在途」：换章 watcher 不得撤掉覆盖层
  return true;
}

/**
 * 跨章卷曲「起手」：先把**旧章当前页**冻在覆盖层上（此刻新章还没取到）。
 * dir=1 时旧页当正面（进度 0 铺满）；dir=-1 时旧页当底板（进度 1 铺满）。
 */
function beginCurlHop(dir: -1 | 1): boolean {
  if (!canCurlAnim() || curlOn.value || curlHop) return false;
  const view = bodyEl()?.querySelector<HTMLElement>('.se-paged-view');
  if (!view) return false;
  const st = curlStyleOf(view);
  if (!st) return false;
  const rect = view.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  if (w < 40 || h < 40) return false;
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const geo = { w, h, dpr };
  const cur = curlTextureOf(curPage.value, geo, st.style, curlSig(st.sig, geo));
  if (!cur) return false;

  curlWidth.value = w;
  curlHeight.value = h;
  curlDpr.value = dpr;
  curlDir.value = dir;
  curlProgress.value = dir === 1 ? 0 : 1;
  if (dir === 1) {
    curlFront.value = cur;
    curlBack.value = paintBackOf(cur, { background: st.style.background });
    curlNext.value = null;
  } else {
    curlFront.value = null;
    curlBack.value = null;
    curlNext.value = cur;
  }
  curlTargetPage = 0;
  curlMounted.value = true;
  curlOn.value = true;
  curlHop = { dir };
  return true;
}

/** 新章页表就绪后：补另一页纹理，再用**同一套**卷曲动画收尾（不是无动画直跳） */
function animateCurlHop(dir: -1 | 1, target: number): void {
  if (!curlHop) return;
  const view = bodyEl()?.querySelector<HTMLElement>('.se-paged-view');
  const st = view ? curlStyleOf(view) : null;
  if (!view || !st) { cancelCurlHop(); gotoPage(target); return; }
  const rect = view.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const geo = { w, h, dpr };
  const tex = curlTextureOf(target, geo, st.style, curlSig(st.sig, geo));
  if (!tex) { cancelCurlHop(); gotoPage(target); return; }
  curlWidth.value = w;
  curlHeight.value = h;
  curlDpr.value = dpr;
  if (dir === 1) {
    curlNext.value = tex;
  } else {
    curlFront.value = tex;
    curlBack.value = paintBackOf(tex, { background: st.style.background });
  }
  curlTargetPage = target;
  curlHop = null; // 进入动画阶段：换章 watcher 可以正常收尾
  // ★ 拖拽跨章时进度可能已过半：**从当前进度补完**，不再从 0/1 重头播（否则会「弹回去再翻」）
  const from = Math.min(1, Math.max(0, curlProgress.value));
  const to = dir === 1 ? 1 : 0;
  runCurlAnim(from, to, Math.max(140, CURL_MS * Math.abs(to - from)), (token) => finishPageCurl(token));
}

function cancelCurlHop(): void {
  curlHop = null;
  abortCurl();
}

function canCurlAnim(): boolean {
  return pagedActive.value && pageAnim.value === 2 && !reducedMotionNow();
}

// —— 「仿真」档手势拖拽：与点击共用正文区，所以先给死区、只认横向，并压掉拖后 click ——

/**
 * 用户 2026-11-10：**落点是否在可划选的正文文字上**（此时浏览器显示 I-beam）。
 *
 * 为什么需要它：仿真翻页的拖拽监听挂在整块正文上，`pointerdown` 一按就把选区 `removeAllRanges()`
 * 并接管指针 ⇒ 正文里的文字永远选不中。判据用 `caretRangeFromPoint`（Chromium/WebKit）：
 * 落点的插入符落在**文本节点**、且落点就在插入符旁边的**字符盒**里 ⇒ 这一下按在字上，
 * 应当交给浏览器做划选；页边、页底留白、行尾空白以外的区域 ⇒ 不是 I-beam，拖拽仍归卷曲。
 *
 * ⚠️ 只对鼠标生效：触屏没有 I-beam，手指拖拽本来就该翻页。
 *
 * ⚠️ `caretRangeFromPoint` 会把「页边留白 / 页底留白 / 行尾空白」**吸附到最近的文字节点**，
 * 只看 `nodeType === TEXT_NODE` 会把这些空白也判成 I-beam ⇒ 整页几乎无处可起卷（探针实测：
 * 页底留白、左右 16px 页边全被拦）。所以还必须校验落点是否真的在**插入符附近那个字符盒**里，
 * 垂直方向按行高补足上下 half-leading（I-beam 覆盖整条行盒）。
 */
function hitReaderText(x: number, y: number): boolean {
  const d = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const range = d.caretRangeFromPoint?.(x, y);
  const node = range?.startContainer;
  if (!range || !node || node.nodeType !== Node.TEXT_NODE) return false;
  const text = node.nodeValue ?? '';
  // 空文本节点（缩进/换行）不产生 I-beam，不能当成「按在字上」
  if (!/\S/.test(text)) return false;
  const el = node.parentElement;
  if (!el || !el.closest('.rd-content, .se-paged-view, .se-body')) return false;
  if (getComputedStyle(el).userSelect === 'none') return false;
  // 取插入符旁边那个字符的盒子（偏移在末尾时退一格）
  const off = range.startOffset;
  const idx = /\S/.test(text[off] ?? '') ? off : Math.max(0, off - 1);
  const charRange = document.createRange();
  charRange.setStart(node, Math.min(idx, Math.max(0, text.length - 1)));
  charRange.setEnd(node, Math.min(idx + 1, text.length));
  const rc = charRange.getBoundingClientRect();
  if (!rc.width && !rc.height) return false;
  const lh = parseFloat(getComputedStyle(el).lineHeight);
  // 行高 > 字高时，上下各补 half-leading；再留 2px 取整容差
  const padY = Math.max(3, (Number.isFinite(lh) ? (lh - rc.height) / 2 : 0) + 2);
  // 水平只留小半字宽：行尾空白再往右就交给拖拽翻页
  const padX = Math.max(4, rc.height * 0.35);
  return x >= rc.left - padX && x <= rc.right + padX && y >= rc.top - padY && y <= rc.bottom + padY;
}

function onCurlPointerDown(e: PointerEvent): void {
  if (!canCurlAnim() || curlOn.value || curlHop) return;
  if (!e.isPrimary) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const t = e.target as HTMLElement | null;
  // 链接/表单/媒体等交互元素上不抢手势
  if (t?.closest('a, button, input, textarea, select, [contenteditable="true"], .rd-media')) return;
  /**
   * ★ 用户 2026-11-10：「一压鼠标就没法选字」。按在正文文字上（I-beam）且**当前没有选区**时
   * 直接放行，让浏览器原生划选接管（不预置 curl、不抢指针、不清选区）。
   * 已经有选区时再拖 = 用户划完了想继续翻页（用户明确要求「划选结束后再拖仍然能翻页」）⇒
   * 撤掉选区后照常起卷。
   */
  if (e.pointerType === 'mouse' && hitReaderText(e.clientX, e.clientY)) {
    const sel = window.getSelection();
    const hasSelection = !!sel && !sel.isCollapsed && sel.toString().trim().length > 0;
    if (!hasSelection) return;
    try { sel?.removeAllRanges(); } catch { /* 无选区 */ }
  }
  curlDrag = {
    pointerId: e.pointerId, startX: e.clientX, startY: e.clientY,
    dir: 1, started: false, edge: false, hop: false,
    lastX: e.clientX, lastAt: performance.now(), velocity: 0,
  };
}

function onCurlPointerMove(e: PointerEvent): void {
  const d = curlDrag;
  if (!d || d.pointerId !== e.pointerId) return;
  const dx = e.clientX - d.startX;
  const dy = e.clientY - d.startY;
  if (!d.started) {
    // 10px 死区：普通的点按（点击翻页）不受影响；纵向滑动也不当成翻页
    if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    d.dir = dx < 0 ? 1 : -1;
    d.started = true;
    const target = curPage.value + d.dir;
    // 章边界：页表里没有目标页。**预载了邻章首屏/末屏就直接起卷（跟手）**；
    // 没预载才退回旧行为（拖出去只记账，松手后再播完整动画）。
    if (target < 1 || target > pageCount.value) {
      if (!prepareCurlHopDrag(d.dir)) { d.edge = true; return; }
      d.hop = true;
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* 指针已释放 */ }
      try { window.getSelection()?.removeAllRanges(); } catch { /* 无选区 */ }
      return;
    }
    if (!prepareCurl(d.dir, target)) { d.edge = true; return; }
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* 指针已释放 */ }
    try { window.getSelection()?.removeAllRanges(); } catch { /* 无选区 */ }
  }
  if (d.edge) return;
  const w = Math.max(1, curlWidth.value);
  const p = Math.min(1, Math.max(0, Math.abs(dx) / w));
  curlProgress.value = d.dir === 1 ? p : 1 - p;
  const now = performance.now();
  const dt = now - d.lastAt;
  if (dt > 0) d.velocity = (e.clientX - d.lastX) / dt;
  d.lastX = e.clientX;
  d.lastAt = now;
  if (e.cancelable) e.preventDefault();
}

function onCurlPointerUp(e: PointerEvent): void {
  const d = curlDrag;
  if (!d || d.pointerId !== e.pointerId) return;
  curlDrag = null;
  if (!d.started) return;
  curlDragEndAt = performance.now();
  if (d.edge) {
    const dx = e.clientX - d.startX;
    if (Math.abs(dx) >= 40) {
      if (d.dir === 1) void nextChapterPastEnd();
      else void prevChapterToEnd();
    }
    return;
  }
  const p = curlProgress.value;
  // 已翻过的比例（两个方向同一口径）；再叠一个「甩」的判据，短促快拖也能翻过去
  const pulled = d.dir === 1 ? p : 1 - p;
  const fling = d.dir === 1 ? -d.velocity : d.velocity;
  const done = pulled > 0.28 || (fling > 0.6 && pulled > 0.06);
  if (d.hop) {
    if (done) {
      // 覆盖层保持当前进度（不闪断）：切章 + 重新排版完成后由 `animateCurlHop` 从这里补完
      if (d.dir === 1) void nextChapterPastEnd(true);
      else void prevChapterToEnd(true);
    } else {
      // 没拖到位：弹回本页（邻章纹理丢弃，页码不动）
      runCurlAnim(p, d.dir === 1 ? 0 : 1, Math.max(120, CURL_MS * pulled), () => {
        curlHop = null;
        curlOn.value = false;
      });
    }
    return;
  }
  if (done) {
    runCurlAnim(p, d.dir === 1 ? 1 : 0, Math.max(140, CURL_MS * (1 - pulled)), (token) => finishPageCurl(token));
  } else {
    // 没拖到位：按原路弹回，页码不动
    runCurlAnim(p, d.dir === 1 ? 0 : 1, Math.max(120, CURL_MS * pulled), () => {
      curlOn.value = false;
    });
  }
}

// 换章 / 换源：**跨章卷曲自己引起的换章除外**（旧页 canvas 要盖着新章等页表就绪）
watch(
  () => [r.chapterIdx, r.sourceId],
  () => {
    curlCache.clear();
    dropCurlNeighbor();
    if (!curlOn.value || curlHop) return;
    abortCurl();
    scheduleCurlNeighborWarm(360);
  },
);

// 换档 / 退出分页：任何在途动画（含跨章）立刻作废，否则旧页 canvas 会盖住新章节
//
// ★ 注册在 `onMounted`（而不是 setup 顶部）：`pagedActive` 依赖 `ReaderOverlay.vue` 里
// 更晚声明的 `isHtmlChapter` 绑定，而 watch 注册时会**立刻求值**一次 source。
// 挂载时若已是分页档且章节已就绪（`pagedActive` 的短路条件全满足），求值就会踩
// `ReferenceError: Cannot access 'isHtmlChapter' before initialization`（TDZ）⇒ 整个阅读器挂载失败。
// 延到 mounted 注册对行为无影响：此回调只清理「在途卷曲」，而挂载前不可能有在途卷曲。
onMounted(() => {
  watch(
    () => [pageAnim.value, pagedActive.value],
    () => {
      curlDrag = null;
      dropCurlNeighbor();
      if (curlOn.value) { curlHop = null; abortCurl(); }
      scheduleCurlNeighborWarm(360);
    },
  );
});

// 落到章首/章末页 ⇒ 预热相邻章首屏/末屏纹理（拖拽跨章要「起卷就有画面」）
watch(
  () => [curPage.value, pageCount.value],
  () => scheduleCurlNeighborWarm(),
);

  /**
   * `turnPage` 的卷曲总闸（原组件内联 `tryCurl`，判定顺序逐字未改）：
   * 上一次没翻完 ⇒ 只排队一次并返回 true；起手成功 ⇒ true；拿不到容器 ⇒ false（走近似动画）。
   */
  function tryCurl(dir: -1 | 1, target: number): boolean {
    if (pageAnim.value !== 2 || reducedMotionNow()) return false;
    if (curlOn.value) {
      // 上一次还没翻完：只排队一次（连点不丢最后一下，也不会叠加纹理）
      curlPendingDir = dir;
      return true;
    }
    // 容器/页表还拿不到 ⇒ 返回 false，调用方退回原来的近似动画（不改变既有行为）
    return startPageCurl(dir, target);
  }

  return {
    curlOn,
    curlMounted,
    curlProgress,
    curlDir,
    curlWidth,
    curlHeight,
    curlDpr,
    curlFront,
    curlBack,
    curlNext,
    curlGrid,
    tryCurl,
    startPageCurl,
    finishPageCurl,
    abortCurl,
    scheduleCurlWarm,
    scheduleCurlNeighborWarm,
    warmCurlNeighbors,
    warmCurlNeighbor,
    curlNeighborOf,
    prepareCurlHopDrag,
    beginCurlHop,
    animateCurlHop,
    cancelCurlHop,
    canCurlAnim,
    onCurlPointerDown,
    onCurlPointerMove,
    onCurlPointerUp,
    /** 跨章卷曲在途（组件里 `nextChapterPastEnd` / `prevChapterToEnd` 的防重入判据） */
    hasCurlHop: (): boolean => curlHop !== null,
    /** 最近一次拖拽结束时刻（组件里 `.se-body` 点击用它抑制「拖后 click」） */
    dragEndAt: (): number => curlDragEndAt,
  };
}
