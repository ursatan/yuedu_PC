<script setup lang="ts">
/**
 * Web 端「小窗阅读 / 浮条 / 歌词窗」—— **同一套外壳，三种形态只传 mode 与内容源**。
 *
 * ## 承载（`surface`）
 * · `pip`  Document PiP：能脱离标签页、用户可拖边框改大小、位置由 UA 记忆；
 *   做不到（如实）：窗口透明、去掉浏览器画的标题栏、点击穿透。
 * · `page` 页内浮窗：不支持/被拒时自动降级（toast + 左上角「页内浮窗」小标），
 *   **只有页内条形档能点击穿透**。
 *
 * ## 形态（`mode`）
 * `read` 正文（常规 420×320 / 迷你 240×180）、`bar` 条形、`lyrics` 歌词。
 * 条形与歌词**共用同一个三行视口**（当前行居中放大、前后行缩小、换行自动上移），
 * 推进节奏只由内容源与速度决定 —— 换行导致的行数变化不影响「一行一行」的节奏。
 *
 * ## 复用（唯一实现）
 * 外壳 CSS / 工具栏按钮表 / 浮现判定 / 滚动条让位 / 字号字色偏好都在
 * `reader-float-shared.ts`；两种承载都由 `buildShell()` 生成同一份 DOM（`yf-*`）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useReaderStore } from '../stores/reader';
import { useReadAloudStore } from '../stores/read-aloud';
import type { DesktopSmallTier } from '../desktop';
import { toast } from '../toast';
import {
  DEFAULT_FONT_PX,
  FLOAT_CSS,
  FLOAT_KEYS,
  FONT_COLORS,
  FONT_SIZES,
  FLOAT_TOOLS,
  LYRICS_H,
  SPEED_LABEL,
  SPEED_MS,
  ensureFloatCss,
  loadFontColor,
  loadFontPx,
  presentTool,
  saveFontColor,
  saveFontPx,
  shouldRevealDock,
  toolsForSurface,
  type FloatMode,
  type FloatSurface,
  type FloatToolId,
  type FloatToolState,
} from './reader-float-shared';

const props = defineProps<{ tier: DesktopSmallTier; mode?: 'read' | 'lyrics' }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'tier', tier: DesktopSmallTier): void }>();
const r = useReaderStore();
const al = useReadAloudStore();

const isLyrics = computed(() => props.mode === 'lyrics');
const isBar = computed(() => !isLyrics.value && props.tier === 'bar');
/** 当前内容形态：条形与歌词走同一个三行视口 */
const mode = computed<FloatMode>(() => (isLyrics.value ? 'lyrics' : isBar.value ? 'bar' : 'read'));

const FLOAT_MIN_W = 180;
const FLOAT_MIN_H = 120;
const BAR_H = 140;
const MARGIN = 8;

/* ------------------------------------------------------------------ *
 * 位置 / 尺寸（页内浮窗；PiP 的尺寸由 UA 记）
 * ------------------------------------------------------------------ */
interface FloatGeom { x: number; y: number; w: number; h: number; vw: number; vh: number }
function loadGeom(): Record<string, FloatGeom> {
  try {
    const raw = localStorage.getItem(FLOAT_KEYS.geom);
    const o = raw ? JSON.parse(raw) : null;
    return o && typeof o === 'object' ? o as Record<string, FloatGeom> : {};
  } catch { return {}; }
}
const allGeom = ref<Record<string, FloatGeom>>(loadGeom());
const box = reactive<FloatGeom>({ x: 0, y: 0, w: 420, h: 320, vw: 1280, vh: 800 });
function geomKey(): string { return isLyrics.value ? 'lyrics' : props.tier; }

/* ------------------------------------------------------------------ *
 * 字号 / 字色（两种承载、四种形态共用这一份偏好）
 * ------------------------------------------------------------------ */
const fontPx = ref<number>(loadFontPx());
const fontColor = ref<string>(loadFontColor());
function cycleFont(delta: number): void {
  const i = FONT_SIZES.indexOf(fontPx.value as 13);
  const next = FONT_SIZES[Math.min(FONT_SIZES.length - 1, Math.max(0, (i < 0 ? 1 : i) + delta))] ?? DEFAULT_FONT_PX;
  fontPx.value = next;
  saveFontPx(next);
}
function cycleFontColor(): void {
  const i = FONT_COLORS.findIndex((c) => c.v === fontColor.value);
  const next = FONT_COLORS[(i + 1) % FONT_COLORS.length] ?? FONT_COLORS[0]!;
  fontColor.value = next.v;
  saveFontColor(next.v);
}

/* ------------------------------------------------------------------ *
 * 条形档承载形态（PiP / 页内；页内才能点击穿透）
 * ------------------------------------------------------------------ */
function loadBarSurface(): FloatSurface {
  return localStorage.getItem(FLOAT_KEYS.barSurface) === 'page' ? 'page' : 'pip';
}
const barSurface = ref<FloatSurface>(loadBarSurface());
function setBarSurface(s: FloatSurface): void {
  if (barSurface.value === s) return;
  barSurface.value = s;
  try { localStorage.setItem(FLOAT_KEYS.barSurface, s); } catch { /* ignore */ }
}
/** 该档是否走 PiP（歌词/常规/迷你固定走；条形按用户选择） */
const usePip = computed(() => (isBar.value ? barSurface.value === 'pip' : true));

/** 条形档宽度 = 阅读界面正文栏宽（拿不到退回 920） */
function readingColumnWidth(): number {
  const el = document.querySelector('.se-body .rd-content') as HTMLElement | null;
  const w = el ? Math.round(el.getBoundingClientRect().width) : 0;
  return w >= 200 ? w : 920;
}
function tierSize(): { w: number; h: number } {
  const vw = window.innerWidth;
  if (isLyrics.value) return { w: Math.min(720, Math.max(320, vw - 48)), h: LYRICS_H };
  if (props.tier === 'bar') return { w: Math.min(readingColumnWidth(), Math.max(320, vw - 48)), h: BAR_H };
  if (props.tier === 'mini') return { w: Math.min(240, Math.max(180, vw - 16)), h: Math.min(180, Math.max(140, window.innerHeight - 16)) };
  return { w: Math.min(420, Math.max(260, vw - 16)), h: Math.min(320, Math.max(220, window.innerHeight - 16)) };
}
function clampBox(b: FloatGeom): FloatGeom {
  const maxX = Math.max(MARGIN, window.innerWidth - b.w - MARGIN);
  const maxY = Math.max(MARGIN, window.innerHeight - b.h - MARGIN);
  return { ...b, x: Math.min(maxX, Math.max(MARGIN, Math.round(b.x))), y: Math.min(maxY, Math.max(MARGIN, Math.round(b.y))) };
}
function applyLayout(resetSize = false): void {
  const def = tierSize();
  const saved = allGeom.value[geomKey()];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const fixedSize = isLyrics.value || props.tier === 'bar';
  const w = fixedSize ? def.w : Math.min(Math.max(resetSize ? def.w : (saved?.w ?? def.w), FLOAT_MIN_W), vw - 16);
  const h = fixedSize ? def.h : Math.min(Math.max(resetSize ? def.h : (saved?.h ?? def.h), FLOAT_MIN_H), vh - 16);
  let x: number;
  let y: number;
  if (saved && saved.vw > 0 && saved.vh > 0) {
    const rx = saved.x / Math.max(1, saved.vw - w);
    const ry = saved.y / Math.max(1, saved.vh - h);
    x = Math.round(rx * Math.max(0, vw - w));
    y = Math.round(ry * Math.max(0, vh - h));
  } else {
    x = vw - w - 18;
    y = vh - h - (isBar.value || isLyrics.value ? 96 : 24);
  }
  Object.assign(box, clampBox({ x, y, w, h, vw, vh }));
  refreshBarWidth();
}
function persist(): void {
  allGeom.value[geomKey()] = { ...box, vw: window.innerWidth, vh: window.innerHeight };
  try { localStorage.setItem(FLOAT_KEYS.geom, JSON.stringify(allGeom.value)); } catch { /* ignore */ }
}

/* ------------------------------------------------------------------ *
 * 拖动 / 改尺寸（仅页内浮窗；PiP 由浏览器窗口负责）
 * ------------------------------------------------------------------ */
let dragState: { pointerId: number; ox: number; oy: number; sx: number; sy: number; moved: boolean } | null = null;
function startDrag(e: PointerEvent): void {
  if (isBar.value && clickThrough.value) return;
  if (e.button !== 0) return;
  dragState = { pointerId: e.pointerId, ox: box.x, oy: box.y, sx: e.clientX, sy: e.clientY, moved: false };
  (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
}
let resizeState: { pointerId: number; sx: number; sy: number; sw: number; sh: number } | null = null;
function startResize(e: PointerEvent): void {
  if (e.button !== 0) return;
  resizeState = { pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, sw: box.w, sh: box.h };
  (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
}
function onPageMove(e: PointerEvent): void {
  if (dragState && e.pointerId === dragState.pointerId) {
    const nx = dragState.sx - e.clientX;
    const ny = dragState.sy - e.clientY;
    if (Math.abs(nx) + Math.abs(ny) > 2 && !dragState.moved) dragState.moved = true;
    if (dragState.moved) {
      const b = clampBox({ ...box, x: dragState.ox - nx, y: dragState.oy - ny });
      box.x = b.x; box.y = b.y;
    }
    return;
  }
  if (resizeState && e.pointerId === resizeState.pointerId) {
    const w = Math.min(Math.max(resizeState.sw + (e.clientX - resizeState.sx), FLOAT_MIN_W), window.innerWidth - 16);
    const h = Math.min(Math.max(resizeState.sh + (e.clientY - resizeState.sy), FLOAT_MIN_H), window.innerHeight - 16);
    box.w = Math.round(w); box.h = Math.round(h);
    const b = clampBox({ ...box });
    box.x = b.x; box.y = b.y;
    return;
  }
  const rect = rootEl.value?.getBoundingClientRect();
  if (rect) setDock(shouldRevealDock(e.clientY - rect.top));
}
function endPointer(e: PointerEvent): void {
  if (dragState && e.pointerId === dragState.pointerId) {
    if (dragState.moved) persist();
    dragState = null;
  }
  if (resizeState && e.pointerId === resizeState.pointerId) {
    persist();
    resizeState = null;
  }
}
/** 页内浮窗的按下路由：把手 → 改尺寸；正文顶部 22px / 条与歌词整块 → 拖动 */
function onPageDown(e: PointerEvent): void {
  const t = e.target as HTMLElement | null;
  if (!t || t.closest('.yf-dock, .yf-toc')) return;
  if (t.closest('.yf-grip')) { startResize(e); return; }
  const rect = rootEl.value?.getBoundingClientRect();
  const localY = rect ? e.clientY - rect.top : 0;
  if (mode.value === 'read') {
    if (localY <= 22) startDrag(e);
    return;
  }
  startDrag(e);
}

/* ------------------------------------------------------------------ *
 * 滚动速度 / 点击穿透（持久化；穿透只对页内条形档生效）
 * ------------------------------------------------------------------ */
const speed = ref<number>(loadSpeed());
const clickThrough = ref<boolean>(loadClickThrough());
function loadSpeed(): number {
  const n = Number(localStorage.getItem(FLOAT_KEYS.speed));
  return n === 1 || n === 3 ? n : 2;
}
function loadClickThrough(): boolean {
  try { return localStorage.getItem(FLOAT_KEYS.clickThrough) !== '0'; } catch { return true; }
}
function cycleSpeed(): void {
  speed.value = speed.value >= 3 ? 1 : speed.value + 1;
  try { localStorage.setItem(FLOAT_KEYS.speed, String(speed.value)); } catch { /* ignore */ }
  schedule();
  applyView();
}
function toggleClickThrough(): void {
  clickThrough.value = !clickThrough.value;
  try { localStorage.setItem(FLOAT_KEYS.clickThrough, clickThrough.value ? '1' : '0'); } catch { /* ignore */ }
  applyView();
}

/* ------------------------------------------------------------------ *
 * 内容：正文 / 条形行 / 歌词三行
 * ------------------------------------------------------------------ */
const paragraphs = computed<string[]>(() => (r.displayParagraphs ?? r.chapter?.paragraphs ?? []) as string[]);
const chapterLabel = computed(() => {
  const title = r.detail?.title || '阅读';
  const ch = r.chapter?.title || '';
  return ch ? `${title} · ${ch}` : title;
});
const prevText = computed(() => (al.index > 0 ? al.sentences[al.index - 1]?.text ?? '' : ''));
const nextText = computed(() => al.sentences[al.index + 1]?.text ?? '');

/* ---- 条形行：按**容器宽度**切（不再按固定 46 字切；CSS 仍允许换行，绝不裁字） ---- */
let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(s: string, px: number): number {
  if (!measureCtx) {
    const c = document.createElement('canvas');
    measureCtx = c.getContext('2d');
  }
  if (!measureCtx) return s.length * px;
  measureCtx.font = `650 ${px}px -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif`;
  return measureCtx.measureText(s).width;
}
/** 条形档可用宽度：宽度 − 左右内边距（12 + 5）− 常驻滚动条槽（15）− 页内浮窗边框（2） */
const barInnerWidth = ref(700);
function refreshBarWidth(): void {
  barInnerWidth.value = Math.max(200, pipOn.value && pipWin ? pipWin.innerWidth - 32 : box.w - 34);
}
/** 从 `from` 起切出「装得进 maxW」的一段；返回片段与消费的字符数（至少 1 个字） */
function takeByWidth(text: string, from: number, maxW: number, px: number): { chunk: string; len: number } {
  let w = 0;
  let i = from;
  let lastBreak = -1;
  for (; i < text.length; i += 1) {
    const cw = textWidth(text[i]!, px);
    if (w + cw > maxW && i > from) break;
    w += cw;
    if (/[ ,.!?;:，。、；：！？]/.test(text[i]!)) lastBreak = i;
  }
  let end = i;
  // 英文整词更耐看：断点处如果还是个词中，尽量退回最近的分隔符（至少保留 1/3 段）
  if (end < text.length && lastBreak >= from && lastBreak - from > (end - from) / 3) end = lastBreak + 1;
  return { chunk: text.slice(from, end), len: end - from };
}
const barLines = computed<Array<{ text: string; start: number }>>(() => {
  const out: Array<{ text: string; start: number }> = [];
  const px = fontPx.value + 7; // 当前行字号（与 CSS 的 ffs+7 一致）
  const maxW = Math.max(120, barInnerWidth.value - 2);
  let pos = 0;
  for (const raw of paragraphs.value) {
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    let i = 0;
    while (i < text.length) {
      const { chunk, len } = takeByWidth(text, i, maxW, px);
      out.push({ text: chunk, start: pos + i });
      i += len;
      if (out.length >= 400) return out;
    }
    pos += text.length + 1;
  }
  return out;
});
/** 条形推进位置（用字符偏移做锚点 ⇒ 字号/宽度变化重切后不跳段） */
const index = ref(0);
let curStart = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const barCur = computed(() => barLines.value[index.value]?.text ?? '');
const barPrev = computed(() => barLines.value[index.value - 1]?.text ?? '');
const barNext = computed(() => barLines.value[index.value + 1]?.text ?? '');

function clearTimer(): void {
  if (timer) { clearTimeout(timer); timer = null; }
}
function schedule(): void {
  clearTimer();
  if (!isBar.value || !barLines.value.length || index.value >= barLines.value.length - 1) return;
  timer = setTimeout(tick, SPEED_MS[speed.value] || SPEED_MS[2]);
}
/** 整行推进：**立即**换行（与歌词同一套），没有「先滚再变字号」的中间态 */
function tick(): void {
  timer = null;
  const l = barLines.value;
  if (!isBar.value || !l.length || index.value >= l.length - 1) return;
  index.value += 1;
  curStart = l[index.value]?.start ?? curStart;
  applyLines(true);
  if (index.value < l.length - 1) timer = setTimeout(tick, SPEED_MS[speed.value] || SPEED_MS[2]);
}
// 重切（字号/宽度/章节）后按字符锚点重新定位
watch(chapterLabel, () => { curStart = 0; }, { flush: 'sync' });
watch(barLines, () => {
  const l = barLines.value;
  if (!l.length) index.value = 0;
  else {
    const i = l.findIndex((x) => curStart < x.start + x.text.length);
    index.value = i >= 0 ? i : l.length - 1;
    if (index.value < 0) index.value = 0;
  }
  schedule();
  applyLines();
});
watch(speed, () => { schedule(); });

/* ------------------------------------------------------------------ *
 * 外壳（两种承载共用一份 DOM 构建）
 * ------------------------------------------------------------------ */
interface ShellEls {
  wrap: HTMLElement;
  chap: HTMLElement;
  text: HTMLElement;
  lines: HTMLElement;
  linePrev: HTMLElement;
  lineCur: HTMLElement;
  lineNext: HTMLElement;
  toc: HTMLElement;
  dock: HTMLElement;
  speedLabel: HTMLElement;
  tools: Array<{ id: FloatToolId; el: HTMLButtonElement }>;
  fallback?: HTMLElement;
  grip?: HTMLElement;
}
let refs: ShellEls | null = null;
let currentSurface: FloatSurface | null = null;
const dockOn = ref(false);
const tocOn = ref(false);
const pipFallback = ref('');

function setDock(on: boolean): void {
  if (dockOn.value === on) return;
  dockOn.value = on;
  refs?.wrap.classList.toggle('yf-dock-on', on);
}

function toolAction(id: FloatToolId): void {
  switch (id) {
    case 'toc': toggleToc(); break;
    case 'chapterPrev': void r.chOffset(-1); break;
    case 'chapterNext': void r.chOffset(1); break;
    case 'fontDown': cycleFont(-1); break;
    case 'fontUp': cycleFont(1); break;
    case 'color': cycleFontColor(); break;
    case 'speed': cycleSpeed(); break;
    case 'lock': toggleClickThrough(); break;
    case 'surface': setBarSurface(barSurface.value === 'pip' ? 'page' : 'pip'); break;
    case 'tier': emit('tier', props.tier === 'mini' ? 'bar' : props.tier === 'bar' ? 'regular' : 'mini'); break;
    case 'playPause':
      if (al.isPlaying) al.pause();
      else if (al.isPaused) al.resume();
      else al.play();
      break;
    case 'sentencePrev': al.prevParagraph(); break;
    case 'sentenceNext': al.nextParagraph(); break;
    case 'close': emit('close'); break;
    default: break;
  }
}

/** 同一份外壳：两种承载只差「根节点是不是页内浮窗」 */
function buildShell(doc: Document, surface: FloatSurface): ShellEls {
  const wrap = doc.createElement('div');
  wrap.className = 'yf-wrap';

  const read = doc.createElement('div');
  read.className = 'yf-view yf-readview';
  const body = doc.createElement('div');
  body.className = 'yf-body';
  const chap = doc.createElement('div');
  chap.className = 'yf-chap';
  const text = doc.createElement('div');
  text.className = 'yf-text';
  body.append(chap, text);
  read.appendChild(body);

  // 条形与歌词共用：三行视口（当前行居中放大、前后行缩小、换行自动上移）
  const linesView = doc.createElement('div');
  linesView.className = 'yf-view yf-linesview';
  const lines = doc.createElement('div');
  lines.className = 'yf-lines';
  const linePrev = doc.createElement('p');
  linePrev.className = 'yf-line-prev';
  const lineCur = doc.createElement('p');
  lineCur.className = 'yf-line-cur';
  const lineNext = doc.createElement('p');
  lineNext.className = 'yf-line-next';
  lines.append(linePrev, lineCur, lineNext);
  linesView.appendChild(lines);

  const toc = doc.createElement('div');
  toc.className = 'yf-toc';

  const dock = doc.createElement('div');
  dock.className = 'yf-dock';
  const speedLabel = doc.createElement('span');
  speedLabel.className = 'yf-speed';
  dock.appendChild(speedLabel);

  const tools: Array<{ id: FloatToolId; el: HTMLButtonElement }> = [];
  for (const t of toolsForSurface(surface)) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = t.icon;
    b.title = t.title;
    b.setAttribute('data-yf-tool', t.id);
    b.addEventListener('click', (e) => { e.preventDefault(); toolAction(t.id); });
    dock.appendChild(b);
    tools.push({ id: t.id, el: b });
  }

  wrap.append(read, linesView, toc, dock);

  let fallback: HTMLElement | undefined;
  let grip: HTMLElement | undefined;
  if (surface === 'page') {
    fallback = doc.createElement('div');
    fallback.className = 'yf-fallback';
    const drag = doc.createElement('div');
    drag.className = 'yf-drag';
    grip = doc.createElement('div');
    grip.className = 'yf-grip';
    wrap.append(fallback, drag, grip);
  }
  return { wrap, chap, text, lines, linePrev, lineCur, lineNext, toc, dock, speedLabel, tools, fallback, grip };
}

const FLOAT_TOOL_BY_ID = new Map(FLOAT_TOOLS.map((t) => [t.id, t]));

function applyView(): void {
  const els = refs;
  if (!els) return;
  const m = mode.value;
  els.wrap.className = `yf-wrap yf-${m}${dockOn.value ? ' yf-dock-on' : ''}`;
  els.wrap.style.setProperty('--yf-fs', `${fontPx.value}px`);
  if (fontColor.value) els.wrap.style.setProperty('--yf-fg', fontColor.value);
  else els.wrap.style.removeProperty('--yf-fg');
  const st: FloatToolState = {
    mode: m, tier: props.tier, clickThrough: clickThrough.value,
    barSurface: barSurface.value, playing: al.isPlaying, paused: al.isPaused,
  };
  for (const { id, el } of els.tools) {
    const tool = FLOAT_TOOL_BY_ID.get(id);
    if (!tool) continue;
    el.style.display = tool.modes.includes(m) ? '' : 'none';
    const p = presentTool(tool, st);
    el.textContent = p.icon;
    el.title = p.title;
  }
  els.speedLabel.textContent = `速度 ${SPEED_LABEL[speed.value] ?? '中'}`;
  if (els.grip) els.grip.style.display = m === 'read' ? '' : 'none';
  if (els.fallback) {
    els.fallback.textContent = pipFallback.value ? '页内浮窗' : '';
    els.fallback.title = pipFallback.value;
    els.fallback.style.display = pipFallback.value ? '' : 'none';
  }
}

function applyRead(): void {
  const els = refs;
  if (!els) return;
  els.chap.textContent = chapterLabel.value;
  const ps = paragraphs.value;
  els.text.textContent = '';
  if (!ps.length) {
    const empty = document.createElement('p');
    empty.className = 'yf-empty';
    empty.textContent = '正文加载中…';
    els.text.appendChild(empty);
    return;
  }
  for (const p of ps) {
    const el = document.createElement('p');
    el.textContent = p;
    els.text.appendChild(el);
  }
}

/** 条形 / 歌词共用：换内容 + 同一套「整行上移」动画 */
function fillLines(els: ShellEls, prev: string, cur: string, next: string, animate: boolean): void {
  els.linePrev.textContent = prev;
  els.lineCur.textContent = cur;
  els.lineNext.textContent = next;
  els.lines.classList.remove('yf-line-swap');
  if (animate) {
    void els.lines.offsetWidth; // 重排一次让动画重放
    els.lines.classList.add('yf-line-swap');
  }
  // 换行后当前句可能超出视口（字号大 + 长句）⇒ 滚到可见，保证不出现半截字
  els.lineCur.scrollIntoView?.({ block: 'nearest' });
}

function applyLines(animate = false): void {
  const els = refs;
  if (!els) return;
  const m = mode.value;
  if (m === 'bar') {
    fillLines(els, barPrev.value, barCur.value || (barLines.value.length ? '' : '（正文加载中…）'), barNext.value, animate);
  } else if (m === 'lyrics') {
    fillLines(els, prevText.value, al.currentText || '（等待朗读…）', nextText.value, animate);
  }
}

function applyAll(): void {
  applyView();
  applyRead();
  applyLines(false);
  if (refs) {
    refs.toc.classList.toggle('on', tocOn.value);
    if (tocOn.value) fillToc();
  }
}

/* ---- 目录 ---- */
function fillToc(): void {
  const els = refs;
  if (!els) return;
  els.toc.textContent = '';
  const chapters = (r.detail?.chapters ?? []) as Array<{ title?: string; payload?: unknown }>;
  if (!chapters.length) {
    const empty = document.createElement('div');
    empty.className = 'yf-toc-empty';
    empty.textContent = '目录加载中…';
    els.toc.appendChild(empty);
    return;
  }
  chapters.forEach((ch, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = r.tocTitleAt(i) || ch.title || `第 ${i + 1} 章`;
    if (i === r.chapterIdx) b.classList.add('cur');
    b.addEventListener('click', () => {
      tocOn.value = false;
      els.toc.classList.remove('on');
      if (i !== r.chapterIdx) void r.openChapter({ title: ch.title ?? '', payload: ch.payload });
    });
    els.toc.appendChild(b);
  });
}
function toggleToc(): void {
  if (!refs) return;
  tocOn.value = !tocOn.value;
  refs.toc.classList.toggle('on', tocOn.value);
  if (tocOn.value) { fillToc(); setDock(false); }
}

/* ------------------------------------------------------------------ *
 * Document PiP
 * ------------------------------------------------------------------ */
type PipApi = { requestWindow?: (opts?: { width?: number; height?: number }) => Promise<Window> };
function pipApi(): PipApi | undefined {
  return (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
}
const pipOn = ref(false);
const pipPending = ref(false);
let pipWin: Window | null = null;

function pipTheme(win: Window): void {
  const inline = document.documentElement.getAttribute('style');
  if (inline) win.document.documentElement.setAttribute('style', inline);
}

function pipBuild(win: Window): void {
  const doc = win.document;
  doc.head.innerHTML = '';
  const st = doc.createElement('style');
  st.textContent = FLOAT_CSS;
  doc.head.appendChild(st);
  pipTheme(win);
  doc.title = '小窗阅读';
  // html 也要给高度：body{height:100%} 在 html auto 时不生效 ⇒ 内容不会垂直居中、底部留白
  doc.documentElement.style.height = '100%';
  doc.documentElement.style.margin = '0';
  doc.body.innerHTML = '';
  doc.body.style.margin = '0';
  doc.body.style.height = '100%';
  doc.body.style.overflow = 'hidden';
  // PiP 表面本身不透明（平台限制）：直接铺主题底色，别留白底
  doc.body.style.background = 'var(--bg-1, #16161a)';
  doc.body.style.color = 'var(--text-0, #eaeaea)';

  dockOn.value = false;
  currentSurface = 'pip';
  refs = buildShell(doc, 'pip');
  doc.body.appendChild(refs.wrap);

  refs.wrap.addEventListener('pointermove', (e) => {
    const t = e.target as HTMLElement | null;
    if (t && t.closest('.yf-toc')) { setDock(false); return; }
    setDock(shouldRevealDock(e.clientY));
  });
  refs.wrap.addEventListener('pointerleave', () => setDock(false));
  win.addEventListener('resize', () => { refreshBarWidth(); });
  refreshBarWidth();
  applyAll();
}

function pipBindLifecycle(win: Window): void {
  win.addEventListener('pagehide', () => {
    if (pipWin !== win) return;
    pipWin = null;
    pipOn.value = false;
    refs = null;
    emit('close');
  });
}

let pipNoticeShown = false;
function pipNotifyFallback(): void {
  if (pipNoticeShown) return;
  pipNoticeShown = true;
  toast(`已降级为页内浮窗：${pipFallback.value}`, 'warn');
}

async function pipRequest(): Promise<boolean> {
  const api = pipApi();
  if (!api?.requestWindow) {
    pipFallback.value = '当前浏览器没有 Document PiP';
    pipNotifyFallback();
    return false;
  }
  const def = tierSize();
  const prev = pipWin;
  pipWin = null;
  const req = api.requestWindow({ width: def.w, height: def.h });
  try {
    const win = await Promise.race<Window | null>([
      req,
      new Promise<null>((res) => { setTimeout(() => res(null), 4000); }),
    ]);
    if (!win) {
      void req.then((w) => { if (pipWin !== w) { try { w.close(); } catch { /* ignore */ } } }).catch(() => { /* ignore */ });
      pipFallback.value = '浏览器没有响应小窗请求';
      pipNotifyFallback();
      pipWin = prev;
      return false;
    }
    pipWin = win;
    pipOn.value = true;
    pipFallback.value = '';
    pipBindLifecycle(win);
    pipBuild(win);
    return true;
  } catch (e) {
    const err = e as Error;
    pipFallback.value = err?.name === 'NotAllowedError'
      ? '浏览器要求由页面内的点击发起小窗'
      : `浏览器拒绝了小窗请求（${err?.name || 'Error'}）`;
    pipNotifyFallback();
    pipWin = prev;
    return false;
  }
}

function pipClose(): void {
  const w = pipWin;
  pipWin = null;
  pipOn.value = false;
  refs = null;
  currentSurface = null;
  try { w?.close(); } catch { /* ignore */ }
}

/* ------------------------------------------------------------------ *
 * 页内浮窗外壳
 * ------------------------------------------------------------------ */
const rootEl = ref<HTMLElement | null>(null);
function mountPageShell(): void {
  const host = rootEl.value;
  if (!host) return;
  if (refs && currentSurface === 'page' && refs.wrap.parentElement === host) return;
  ensureFloatCss(document);
  host.textContent = '';
  currentSurface = 'page';
  refs = buildShell(document, 'page');
  host.appendChild(refs.wrap);
  host.addEventListener('pointermove', onPageMove);
  host.addEventListener('pointerup', endPointer);
  host.addEventListener('pointercancel', endPointer);
  host.addEventListener('pointerleave', () => setDock(false));
  host.addEventListener('pointerdown', onPageDown);
  refreshBarWidth();
  applyAll();
}

const rootStyle = computed(() => ({
  left: `${box.x}px`,
  top: `${box.y}px`,
  width: `${box.w}px`,
  height: `${box.h}px`,
}));

function onWindowResize(): void {
  if (pipOn.value) return;
  applyLayout();
}

/* ------------------------------------------------------------------ *
 * 启动 / 联动
 * ------------------------------------------------------------------ */
watch(paragraphs, applyRead);
watch(chapterLabel, () => {
  applyRead();
  if (tocOn.value) fillToc();
});
watch([() => props.tier, () => props.mode], async () => {
  clearTimer();
  curStart = 0;
  index.value = 0;
  applyLayout(true);
  tocOn.value = false;
  applyView();
  applyLines(false);
  schedule();
  if (!usePip.value) { pipClose(); await nextTick(); mountPageShell(); return; }
  if (pipOn.value) {
    const ok = await pipRequest();
    if (!ok) {
      applyView();
      applyRead();
      applyLines(false);
      toast('切档已生效（' + (props.tier === 'mini' ? '迷你' : props.tier === 'bar' ? '条形' : '常规') + '排版），但浏览器不允许在小窗内改尺寸——可直接拖小窗边框调整', 'warn');
    }
  } else {
    void pipRequest();
  }
});
watch(barSurface, () => {
  if (!isBar.value) return;
  clearTimer();
  curStart = 0;
  index.value = 0;
  applyLayout(true);
  schedule();
  if (!usePip.value) { pipClose(); void nextTick(mountPageShell); return; }
  void pipRequest();
});
watch([fontPx, fontColor], applyView);
watch(prevText, () => applyLines(true));
watch(nextText, () => applyLines(true));
watch(() => al.currentText, () => applyLines(true));
watch(() => [al.isPlaying, al.isPaused], applyView);
watch([pipOn, pipPending], async () => {
  await nextTick();
  if (!pipOn.value && !pipPending.value) mountPageShell();
});

onMounted(() => {
  applyLayout();
  window.addEventListener('resize', onWindowResize);
  if (usePip.value) {
    pipPending.value = true;
    void pipRequest().finally(() => { pipPending.value = false; });
  } else {
    void nextTick(mountPageShell);
  }
});
onBeforeUnmount(() => {
  clearTimer();
  window.removeEventListener('resize', onWindowResize);
  pipClose();
});
</script>

<template>
  <div
    v-if="!pipOn && !pipPending"
    ref="rootEl"
    class="yf-root"
    :class="{ 'yf-page-through': isBar && clickThrough }"
    :style="rootStyle"
    :data-float-tier="isLyrics ? 'lyrics' : tier"
    :data-float-mode="mode"
  />
</template>
