<script setup lang="ts">
/**
 * Web 端「小窗阅读（常规 / 条形）」与「歌词窗」—— **同一套外壳，只换内容源**。
 *
 * ## 承载：只走 Document PiP
 * PiP 可脱离标签页、用户可拖边框缩放、位置由 UA 记忆。做不到（平台限制，如实）：
 * 窗口透明、去掉浏览器标题栏、点击穿透。
 * **页内浮窗/页内浮条已退役**：PiP 不可用时给一句可操作提示（toast）并关掉入口，
 * 不静默降级成页内浮窗。
 *
 * ## 形态
 * `read` 常规窗（自绘正文、竖直滚动）、`bar` 条形窗（三行整行推进）、
 * `lyrics` 同一外壳的第二种内容源（跟随朗读）。两态可在工具条里互相切换，
 * 切换时保留阅读位置（章不变 + 滚动比例/行锚点）。
 *
 * ## 复用
 * 按钮表、热区、速度、字号、字色、空态、按宽切行全部在 `reader-float-shared.ts`；
 * 本文件只负责：开窗、喂内容、恢复位置、把那套 DOM 装进 PiP。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useReaderStore } from '../stores/reader';
import { useReadAloudStore } from '../stores/read-aloud';
import type { DesktopSmallTier } from '../desktop';
import { toast } from '../toast';
import {
  BAR_H,
  DEFAULT_FONT_PX,
  FLOAT_CSS,
  FLOAT_EMPTY,
  FLOAT_MIN_H,
  FLOAT_MIN_W,
  FLOAT_PIP_TIPS,
  FLOAT_TOOLS,
  FONT_COLORS,
  FONT_SIZES,
  LYRICS_H,
  READER_COLUMN_FALLBACK,
  REGULAR_H,
  REGULAR_W,
  SPEED_LABEL,
  SPEED_MS,
  loadFontColor,
  loadFontPx,
  loadLyricsNeighbors,
  loadSpeed,
  presentTool,
  saveFontColor,
  saveFontPx,
  saveLyricsNeighbors,
  saveSpeed,
  shouldRevealDock,
  splitParagraphs,
  type FloatLine,
  type FloatMode,
  type FloatTier,
  type FloatToolId,
  type FloatToolState,
} from './reader-float-shared';

const props = defineProps<{ tier: DesktopSmallTier; mode?: 'read' | 'lyrics' }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'tier', tier: FloatTier): void }>();
const r = useReaderStore();
const al = useReadAloudStore();

const isLyrics = computed(() => props.mode === 'lyrics');
/** 只有两态：常规 / 条形（`mini` 已取消，旧状态一律按常规） */
const tier = computed<FloatTier>(() => (props.tier === 'bar' ? 'bar' : 'regular'));
const mode = computed<FloatMode>(() => (isLyrics.value ? 'lyrics' : tier.value === 'bar' ? 'bar' : 'read'));

/* ------------------------------------------------------------------ *
 * 偏好（两态 + 歌词共用这一份）
 * ------------------------------------------------------------------ */
const fontPx = ref<number>(loadFontPx());
const fontColor = ref<string>(loadFontColor());
const speed = ref<number>(loadSpeed());
const neighbors = ref<boolean>(loadLyricsNeighbors());

const paragraphs = computed<string[]>(() => (r.displayParagraphs ?? r.chapter?.paragraphs ?? []) as string[]);
const chapterLabel = computed(() => {
  const title = r.detail?.title || '阅读';
  const ch = r.chapter?.title || '';
  return ch ? `${title} · ${ch}` : title;
});

/* ------------------------------------------------------------------ *
 * 位置（切换两态 / 字号变化时保留）
 * ------------------------------------------------------------------ */
/** 常规窗滚动比例 0..1（由 scroll 监听维护） */
let readRatio = 0;
/** 条形档当前位置：字符锚点（重切后按它重新定位，不会跳段） */
let barAnchor = 0;
let barIndex = 0;
let barLines: FloatLine[] = [];

function currentRatio(): number {
  if (mode.value === 'bar') return barLines.length ? barIndex / (barLines.length - 1) : 0;
  return readRatio;
}

/* ------------------------------------------------------------------ *
 * Document PiP
 * ------------------------------------------------------------------ */
type PipApi = { requestWindow?: (opts?: { width?: number; height?: number }) => Promise<Window> };
function pipApi(): PipApi | undefined {
  return (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
}

interface ShellEls {
  wrap: HTMLElement;
  readview: HTMLElement;
  chap: HTMLElement;
  text: HTMLElement;
  linesView: HTMLElement;
  track: HTMLElement;
  rows: HTMLElement[];
  toc: HTMLElement;
  dock: HTMLElement;
  speedLabel: HTMLElement;
  tools: Array<{ id: FloatToolId; el: HTMLButtonElement }>;
}

let pipWin: Window | null = null;
let shell: ShellEls | null = null;
let dockOn = false;
let tocOn = false;
let pipNoticeShown = false;
let barWidth = 700;
let timer: ReturnType<typeof setTimeout> | null = null;
let animToken = 0;
let animTimer: ReturnType<typeof setTimeout> | null = null;
/** 当前三行内容（推进动画要从「旧内容」推到「新内容」） */
let lineState: LineState = { prev: '', cur: '', next: '', readChars: 0, showNeighbors: true };
interface LineState { prev: string; cur: string; next: string; readChars: number; showNeighbors: boolean }

function readingColumnWidth(): number {
  const el = document.querySelector('.se-body .rd-content') as HTMLElement | null;
  const w = el ? Math.round(el.getBoundingClientRect().width) : 0;
  return w >= 200 ? w : READER_COLUMN_FALLBACK;
}
function tierSize(): { w: number; h: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (isLyrics.value) return { w: Math.min(720, Math.max(320, vw - 48)), h: LYRICS_H };
  if (tier.value === 'bar') return { w: Math.min(readingColumnWidth(), Math.max(320, vw - 48)), h: BAR_H };
  return {
    w: Math.min(REGULAR_W, Math.max(FLOAT_MIN_W, vw - 16)),
    h: Math.min(REGULAR_H, Math.max(FLOAT_MIN_H, vh - 16)),
  };
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, cls = ''): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

function buildShell(doc: Document): ShellEls {
  const wrap = el(doc, 'div', `yf-wrap yf-${mode.value}`);
  const readview = el(doc, 'div', 'yf-view yf-readview');
  const body = el(doc, 'div', 'yf-body');
  const chap = el(doc, 'div', 'yf-chap');
  const text = el(doc, 'div', 'yf-text');
  body.append(chap, text);
  readview.appendChild(body);

  const linesView = el(doc, 'div', 'yf-view yf-linesview');
  const track = el(doc, 'div', 'yf-lines');
  const rows = [
    el(doc, 'p', 'yf-line-prev'),
    el(doc, 'p', 'yf-line-cur'),
    el(doc, 'p', 'yf-line-next'),
  ];
  track.append(...rows);
  linesView.appendChild(track);

  const toc = el(doc, 'div', 'yf-toc');

  const dock = el(doc, 'div', 'yf-dock');
  const speedLabel = el(doc, 'span', 'yf-speed');
  dock.appendChild(speedLabel);
  dock.appendChild(el(doc, 'span', 'yf-spacer'));
  const tools: ShellEls['tools'] = [];
  for (const t of FLOAT_TOOLS) {
    const b = el(doc, 'button');
    b.type = 'button';
    b.setAttribute('data-yf-tool', t.id);
    b.addEventListener('click', (e) => { e.preventDefault(); toolAction(t.id); });
    dock.appendChild(b);
    tools.push({ id: t.id, el: b });
  }

  wrap.append(readview, linesView, toc, dock);
  return { wrap, readview, chap, text, linesView, track, rows, toc, dock, speedLabel, tools };
}

function pipBuild(win: Window, restoreRatio: number): void {
  const doc = win.document;
  doc.head.innerHTML = '';
  const style = doc.createElement('style');
  style.textContent = FLOAT_CSS;
  doc.head.appendChild(style);
  doc.title = isLyrics.value ? '歌词' : '小窗阅读';

  // 主题内联样式从主文档搬过来（PiP 里没有应用的 scoped CSS）
  const inline = document.documentElement.getAttribute('style');
  if (inline) doc.documentElement.setAttribute('style', inline);
  doc.documentElement.style.height = '100%';
  doc.documentElement.style.margin = '0';
  doc.body.innerHTML = '';
  doc.body.style.margin = '0';
  doc.body.style.height = '100%';
  doc.body.style.overflow = 'hidden';
  // PiP 表面本身不透明（平台限制）：直接铺主题底色
  doc.body.style.background = 'var(--bg-1, #16161a)';
  doc.body.style.color = 'var(--text-0, #eaeaea)';

  dockOn = false;
  tocOn = false;
  lineState = { prev: '', cur: '', next: '', readChars: 0, showNeighbors: true };
  shell = buildShell(doc);
  doc.body.appendChild(shell.wrap);

  const s = shell;
  s.wrap.addEventListener('pointermove', (e) => {
    if (tocOn) return;
    if (mode.value === 'lyrics') { setDock(true); return; } // 歌词窗：整窗悬停（唯一例外）
    setDock(shouldRevealDock(e.clientY));
  });
  s.wrap.addEventListener('pointerleave', () => setDock(false));
  s.readview.addEventListener('scroll', () => {
    const max = s.readview.scrollHeight - s.readview.clientHeight;
    readRatio = max > 0 ? s.readview.scrollTop / max : 0;
  });
  win.addEventListener('resize', onPipResize);

  barWidth = measureBarWidth();
  applyView();
  applyContent(restoreRatio);
}

/**
 * 切行宽度 = **轨道内容盒实测宽度**（不是窗口宽度猜的）：
 * `innerWidth - 32` 在 padding 变化/出现滚动条槽时会比真实可用宽度窄，
 * 于是每行都短一截。这里直接量 `.yf-lines` 的 clientWidth 减去左右 padding。
 */
function measureBarWidth(): number {
  const s = shell;
  if (s) {
    const cs = getComputedStyle(s.track);
    const padL = parseFloat(cs.paddingLeft || '0') || 0;
    const padR = parseFloat(cs.paddingRight || '0') || 0;
    const w = s.track.clientWidth - padL - padR;
    if (w >= 120) return w;
  }
  return Math.max(200, (pipWin?.innerWidth ?? window.innerWidth) - 32);
}

let resizeRaf = 0;
function onPipResize(): void {
  if (!pipWin) return;
  if (resizeRaf) cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    const w = measureBarWidth();
    if (w !== barWidth) {
      barWidth = w;
      if (mode.value === 'bar') rebuildBar();
    }
  });
}

let pipPending = false;
async function openPip(restoreRatio: number): Promise<void> {
  const api = pipApi();
  if (!api?.requestWindow) {
    if (!pipNoticeShown) { pipNoticeShown = true; toast(FLOAT_PIP_TIPS.missing, 'warn', 9000); }
    emit('close');
    return;
  }
  if (pipPending) return;
  pipPending = true;
  const prev = pipWin;
  pipWin = null;
  if (prev) { try { prev.close(); } catch { /* ignore */ } }
  const size = tierSize();
  try {
    const req = api.requestWindow({ width: size.w, height: size.h });
    const win = await Promise.race<Window | null>([
      req,
      new Promise<null>((res) => { setTimeout(() => res(null), 4000); }),
    ]);
    if (!win) {
      void req.then((w) => { if (pipWin !== w) { try { w.close(); } catch { /* ignore */ } } }).catch(() => { /* ignore */ });
      if (!pipNoticeShown) { pipNoticeShown = true; toast(FLOAT_PIP_TIPS.timeout, 'warn', 9000); }
      emit('close');
      return;
    }
    pipWin = win;
    pipNoticeShown = false;
    bindPipLifecycle(win);
    pipBuild(win, restoreRatio);
  } catch (e) {
    const err = e as Error;
    const tip = err?.name === 'NotAllowedError' ? FLOAT_PIP_TIPS.blocked : FLOAT_PIP_TIPS.missing;
    if (!pipNoticeShown) { pipNoticeShown = true; toast(tip, 'warn', 9000); }
    emit('close');
  } finally {
    pipPending = false;
  }
}

function bindPipLifecycle(win: Window): void {
  win.addEventListener('pagehide', () => {
    if (pipWin !== win) return;
    pipWin = null;
    shell = null;
    clearTimer();
    emit('close');
  });
}

function closePip(): void {
  const w = pipWin;
  pipWin = null;
  shell = null;
  clearTimer();
  clearAnim();
  try { w?.close(); } catch { /* ignore */ }
}

/* ------------------------------------------------------------------ *
 * 外观 / 工具条
 * ------------------------------------------------------------------ */
function setDock(on: boolean): void {
  if (dockOn === on) return;
  dockOn = on;
  shell?.wrap.classList.toggle('yf-dock-on', on);
}

function applyView(): void {
  const s = shell;
  if (!s) return;
  const m = mode.value;
  s.wrap.className = `yf-wrap yf-${m}${dockOn ? ' yf-dock-on' : ''}`;
  s.wrap.style.setProperty('--yf-fs', `${fontPx.value}px`);
  if (fontColor.value) s.wrap.style.setProperty('--yf-fg', fontColor.value);
  else s.wrap.style.removeProperty('--yf-fg');
  const st: FloatToolState = { mode: m, tier: tier.value, playing: al.isPlaying, neighbors: neighbors.value };
  for (const { id, el: btn } of s.tools) {
    const def = FLOAT_TOOLS.find((t) => t.id === id)!;
    btn.hidden = !def.modes.includes(m);
    const p = presentTool(def, st);
    btn.textContent = p.icon;
    btn.title = p.title;
  }
  s.speedLabel.textContent = `速度 ${SPEED_LABEL[speed.value] ?? SPEED_LABEL[2]}`;
}

function toolAction(id: FloatToolId): void {
  switch (id) {
    case 'toc': toggleToc(); break;
    case 'chapterPrev': void r.chOffset(-1); break;
    case 'chapterNext': void r.chOffset(1); break;
    case 'fontDown': cycleFont(-1); break;
    case 'fontUp': cycleFont(1); break;
    case 'color': cycleFontColor(); break;
    case 'tier': emit('tier', tier.value === 'bar' ? 'regular' : 'bar'); break;
    case 'speed': cycleSpeed(); break;
    case 'neighbors': toggleNeighbors(); break;
    case 'playPause':
      if (al.isPlaying) al.pause();
      else if (al.isPaused) al.resume();
      else al.play();
      break;
    case 'sentencePrev': al.prevParagraph(); break;
    case 'sentenceNext': al.nextParagraph(); break;
    default: break;
  }
}

function cycleFont(delta: number): void {
  const i = FONT_SIZES.indexOf(fontPx.value as 13);
  const next = FONT_SIZES[Math.min(FONT_SIZES.length - 1, Math.max(0, (i < 0 ? 1 : i) + delta))] ?? DEFAULT_FONT_PX;
  const ratio = currentRatio();
  fontPx.value = next;
  saveFontPx(next);
  applyView();
  if (mode.value === 'read') applyRead(ratio);
  else if (mode.value === 'bar') rebuildBar();
  else applyLyrics(false);
}

function cycleFontColor(): void {
  const i = FONT_COLORS.findIndex((c) => c.v === fontColor.value);
  const next = FONT_COLORS[(i + 1) % FONT_COLORS.length] ?? FONT_COLORS[0]!;
  fontColor.value = next.v;
  saveFontColor(next.v);
  applyView();
}

function cycleSpeed(): void {
  speed.value = speed.value >= 3 ? 1 : speed.value + 1;
  saveSpeed(speed.value);
  applyView();
  schedule();
}

function toggleNeighbors(): void {
  neighbors.value = !neighbors.value;
  saveLyricsNeighbors(neighbors.value);
  applyView();
  applyLyrics(false);
}

/* ------------------------------------------------------------------ *
 * 内容
 * ------------------------------------------------------------------ */
function applyContent(restoreRatio?: number): void {
  if (mode.value === 'read') applyRead(restoreRatio);
  else if (mode.value === 'bar') rebuildBar(restoreRatio);
  else applyLyrics(false);
}

function applyRead(ratio?: number): void {
  const s = shell;
  if (!s) return;
  s.chap.textContent = chapterLabel.value;
  s.text.textContent = '';
  const ps = paragraphs.value;
  if (!ps.length) {
    const p = el(s.text.ownerDocument, 'p', 'yf-empty');
    p.textContent = FLOAT_EMPTY.read;
    s.text.appendChild(p);
  } else {
    for (const t of ps) {
      const p = el(s.text.ownerDocument, 'p');
      p.textContent = t;
      s.text.appendChild(p);
    }
  }
  if (ratio !== undefined) {
    requestAnimationFrame(() => {
      const v = s.readview;
      const max = v.scrollHeight - v.clientHeight;
      v.scrollTop = max > 0 ? Math.round(ratio * max) : 0;
      readRatio = ratio;
    });
  }
}

function locateByAnchor(): void {
  if (!barLines.length) { barIndex = 0; return; }
  let i = 0;
  for (let k = 0; k < barLines.length; k += 1) {
    if (barLines[k]!.start <= barAnchor) i = k;
    else break;
  }
  barIndex = Math.min(Math.max(0, i), barLines.length - 1);
  barAnchor = barLines[barIndex]!.start;
}

function rebuildBar(restoreRatio?: number): void {
  barLines = splitParagraphs(paragraphs.value, barWidth, fontPx.value + 7);
  if (restoreRatio !== undefined) {
    barIndex = barLines.length ? Math.min(barLines.length - 1, Math.round(restoreRatio * (barLines.length - 1))) : 0;
    if (barLines.length) barAnchor = barLines[barIndex]!.start;
  } else {
    locateByAnchor();
  }
  paintBar();
  schedule();
}

function barState(): LineState {
  const cur = barLines[barIndex];
  return {
    prev: barLines[barIndex - 1]?.text ?? '',
    cur: cur?.text ?? FLOAT_EMPTY.bar,
    next: barLines[barIndex + 1]?.text ?? '',
    readChars: 0,
    showNeighbors: true,
  };
}

function paintBar(): void {
  setLines(barState(), false);
}

function schedule(): void {
  clearTimer();
  if (!pipWin || mode.value !== 'bar' || !barLines.length || barIndex >= barLines.length - 1) return;
  timer = setTimeout(tick, SPEED_MS[speed.value] || SPEED_MS[2]);
}
function clearTimer(): void {
  if (timer) { clearTimeout(timer); timer = null; }
}
function tick(): void {
  timer = null;
  if (!pipWin || mode.value !== 'bar' || !barLines.length || barIndex >= barLines.length - 1) return;
  barIndex += 1;
  barAnchor = barLines[barIndex]!.start;
  setLines(barState(), true);
  if (barIndex < barLines.length - 1) timer = setTimeout(tick, SPEED_MS[speed.value] || SPEED_MS[2]);
}

function lyricsState(): LineState {
  const i = al.index;
  const showN = neighbors.value;
  const cur = al.currentText;
  return {
    prev: showN && i > 0 ? (al.sentences[i - 1]?.text ?? '') : '',
    cur: cur || FLOAT_EMPTY.lyrics,
    next: showN ? (al.sentences[i + 1]?.text ?? '') : '',
    // 空态占位（「等待朗读…」）不是朗读文本 ⇒ 不切已读段，否则占位文案会被画成半透明
    readChars: cur ? al.innerPos : 0,
    showNeighbors: showN,
  };
}

function applyLyrics(animate: boolean): void {
  setLines(lyricsState(), animate);
}

/* ------------------------------------------------------------------ *
 * 三行视口：4 行轨道推进（新行从下方推入，旧行向上移出；动画后 DOM 只留三行）
 * ------------------------------------------------------------------ */
function setCur(elCur: HTMLElement, text: string, readChars: number): void {
  elCur.textContent = '';
  if (!text) return;
  if (readChars > 0 && readChars < text.length) {
    const doc = elCur.ownerDocument;
    const a = el(doc, 'span', 'yf-read');
    a.textContent = text.slice(0, readChars);
    const b = el(doc, 'span');
    b.textContent = text.slice(readChars);
    elCur.append(a, b);
  } else {
    elCur.textContent = text;
  }
}

/** 以轨道里第 `rowIdx` 行为中心，算出 translateY（含「不裁字」钳制） */
function centerTarget(rowIdx: number): number {
  const s = shell;
  if (!s) return 0;
  const row = s.track.children[rowIdx] as HTMLElement | undefined;
  if (!row) return 0;
  const viewH = s.linesView.clientHeight;
  const trackH = s.track.offsetHeight;
  const off = row.offsetTop;
  const h = row.offsetHeight;
  let t = viewH / 2 - (off + h / 2);
  const lo = Math.min(0, viewH - trackH);
  const hi = Math.max(0, viewH - trackH);
  return Math.min(hi, Math.max(lo, t));
}

function trimTrack(): void {
  const s = shell;
  if (!s) return;
  while (s.track.children.length > 3) s.track.removeChild(s.track.lastElementChild!);
}

function paint3(st: LineState): void {
  const s = shell;
  if (!s) return;
  trimTrack();
  const [r0, r1, r2] = s.rows as [HTMLElement, HTMLElement, HTMLElement];
  r0.textContent = st.prev;
  r0.className = 'yf-line-prev';
  r0.style.display = st.showNeighbors ? '' : 'none';
  setCur(r1, st.cur, st.readChars);
  r1.className = 'yf-line-cur';
  r2.textContent = st.next;
  r2.className = 'yf-line-next';
  r2.style.display = st.showNeighbors ? '' : 'none';
  s.track.classList.remove('yf-line-anim');
  s.track.style.transform = `translateY(${centerTarget(1)}px)`;
}

function clearAnim(): void {
  animToken += 1;
  if (animTimer) { clearTimeout(animTimer); animTimer = null; }
}

/**
 * 推进：轨道临时变 4 行 → 整体上移一行 → 动画结束立刻压回 3 行（不累积 DOM）。
 * 行高按实测（允许换行），字号恒定 ⇒ 换行不会让字号跳。
 */
function setLines(next: LineState, animate: boolean): void {
  const s = shell;
  if (!s) return;
  if (!animate || !lineState.cur || !next.cur || !next.showNeighbors) {
    clearAnim();
    paint3(next);
    lineState = next;
    return;
  }
  clearAnim();
  const token = animToken;
  const doc = s.track.ownerDocument;
  // 起始态：DOM 仍是旧三行；临时补第 4 行（新 next）在下方，动画结束就删掉
  const ghost = el(doc, 'p', 'yf-line-next');
  ghost.textContent = next.next;
  s.track.appendChild(ghost);
  // 起始位置（旧 cur 居中）已由上一次 paint3 设好；目标：旧 next 居中
  const target = centerTarget(2);
  s.track.classList.add('yf-line-anim');
  void s.track.offsetHeight;
  s.track.style.transform = `translateY(${target}px)`;

  const finish = (): void => {
    if (token !== animToken) return;
    animToken += 1;
    if (animTimer) { clearTimeout(animTimer); animTimer = null; }
    s.track.removeEventListener('transitionend', onEnd);
    paint3(next);
    lineState = next;
  };
  const onEnd = (e: TransitionEvent): void => { if (e.propertyName === 'transform') finish(); };
  s.track.addEventListener('transitionend', onEnd);
  animTimer = setTimeout(finish, 340);
}

/** 只更新当前句的已读分段（innerPos 推进，不动位置） */
function updateCurRead(): void {
  const s = shell;
  if (!s || mode.value !== 'lyrics') return;
  if (!lineState.cur) return;
  setCur(s.rows[1]!, lineState.cur, al.innerPos);
}

/* ------------------------------------------------------------------ *
 * 目录
 * ------------------------------------------------------------------ */
function fillToc(): void {
  const s = shell;
  if (!s) return;
  s.toc.textContent = '';
  const chapters = (r.detail?.chapters ?? []) as Array<{ title?: string; payload?: unknown }>;
  if (!chapters.length) {
    const p = el(s.toc.ownerDocument, 'p', 'yf-empty');
    p.textContent = FLOAT_EMPTY.toc;
    s.toc.appendChild(p);
    return;
  }
  chapters.forEach((ch, i) => {
    const p = el(s.toc.ownerDocument, 'p');
    p.textContent = r.tocTitleAt(i) || ch.title || `第 ${i + 1} 章`;
    if (i === r.chapterIdx) p.classList.add('cur');
    p.addEventListener('click', () => {
      tocOn = false;
      s.toc.classList.remove('on');
      setDock(false);
      if (i !== r.chapterIdx) void r.openChapter({ title: ch.title ?? '', payload: ch.payload });
    });
    s.toc.appendChild(p);
  });
}
function toggleToc(): void {
  const s = shell;
  if (!s) return;
  tocOn = !tocOn;
  s.toc.classList.toggle('on', tocOn);
  if (tocOn) { fillToc(); setDock(false); }
}

/* ------------------------------------------------------------------ *
 * 生命周期 / 联动
 * ------------------------------------------------------------------ */
onMounted(() => { void openPip(0); });
onBeforeUnmount(() => { closePip(); });

// 两态切换：同一扇 PiP 重新请求尺寸（UA 原子替换），位置按比例保留
watch(() => props.tier, (_nv, ov) => {
  const wasBar = ov === 'bar';
  const ratio = wasBar ? (barLines.length ? barIndex / (barLines.length - 1) : 0) : readRatio;
  if (!pipWin) return;
  void openPip(ratio);
});

watch(() => r.chapterIdx, () => {
  barAnchor = 0;
  barIndex = 0;
  readRatio = 0;
  if (pipWin) applyContent(0);
});

watch(paragraphs, () => { if (pipWin) applyContent(mode.value === 'read' ? readRatio : undefined); });

watch(speed, () => { schedule(); });

watch(() => [al.index, al.currentText] as const, () => {
  if (mode.value !== 'lyrics' || !shell) return;
  if (lyricsState().cur === lineState.cur) { updateCurRead(); return; }
  applyLyrics(true);
});

watch(() => al.innerPos, () => { updateCurRead(); });

watch(() => [al.isPlaying, al.isPaused] as const, () => { if (shell) applyView(); });
</script>

<!-- 本组件的 UI 全部画在 Document PiP 窗口里（命令式 DOM），页面侧不留任何东西；
     这个空模板只是让 SFC 有一个合法的渲染入口。 -->
<template>
  <span style="display: none" aria-hidden="true" />
</template>

