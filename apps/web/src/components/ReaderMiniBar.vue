<script setup lang="ts">
/**
 * Web 端「小窗阅读」浮窗（无边框、无标题栏；桌面端走 Electron 原生小窗，不用本组件）。
 *
 * ## 三档（与桌面端 `small-regular / small-mini / small-bar` 同口径）
 * · `regular` 420×320、`mini` 240×180：**阅读正文**（可滚、不朗读），可拖拽改尺寸并落盘；
 * · `bar`：宽度贴阅读正文宽度（上限 920）、高度约 3 行；当前行大字、前后行小字、向上滚动；
 *   速度可切并落盘；可拖动位置；点击穿透可开关（穿透时只留右上角控制区可点）。
 *
 * ## 两种内容源（同一扇浮条，不新增第二个入口）
 * · `mode='read'`：章节正文流（上面三档）；
 * · `mode='lyrics'`：朗读当前句（`prev/当前/next`，三行固定高度），由用户主动开关，默认关。
 *
 * ## Web 能力边界（如实标注）
 * · 浏览器做不到 OS 级置顶；Document PiP 的窗口尺寸由 UA 决定，也无法拖拽/改尺寸/分档持久化，
 *   因此本组件用**页内浮窗**（等同于桌面端浮条的降级形态）：位置按 `x/y + 记录时视口` 存，
 *   视口缩放后按相对位置还原并钳制在可视区内。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useReaderStore } from '../stores/reader';
import { useReadAloudStore } from '../stores/read-aloud';
import type { DesktopSmallTier } from '../desktop';

const props = defineProps<{ tier: DesktopSmallTier; mode?: 'read' | 'lyrics' }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'tier', tier: DesktopSmallTier): void }>();
const r = useReaderStore();
const al = useReadAloudStore();

const isLyrics = computed(() => props.mode === 'lyrics');
const isBar = computed(() => !isLyrics.value && props.tier === 'bar');
const isMini = computed(() => !isLyrics.value && props.tier === 'mini');

/* ------------------------------------------------------------------ *
 * 位置 / 尺寸（三档分别落盘；视口缩放后按相对位置还原 + 边界钳制）
 * ------------------------------------------------------------------ */
interface FloatGeom { x: number; y: number; w: number; h: number; vw: number; vh: number }
const GEOM_KEY = 'yuedu.reader.float.geom.v2';
const SPEED_KEY = 'yuedu.reader.float.barSpeed';
const CLICK_KEY = 'yuedu.reader.float.barClickThrough';
const MARGIN = 8;

function loadGeom(): Record<string, FloatGeom> {
  try {
    const raw = localStorage.getItem(GEOM_KEY);
    const o = raw ? JSON.parse(raw) : null;
    return o && typeof o === 'object' ? o as Record<string, FloatGeom> : {};
  } catch { return {}; }
}
const allGeom = ref<Record<string, FloatGeom>>(loadGeom());
const box = reactive<FloatGeom>({ x: 0, y: 0, w: 420, h: 320, vw: 1280, vh: 800 });

/** 几何键：歌词形态单独存，阅读按档位分开存 */
function geomKey(): string { return isLyrics.value ? 'lyrics' : props.tier; }
/**
 * 条形档宽度 = **阅读界面正文栏宽**（与 `.se-body` 内 `.rd-content` 的实际宽度一致）。
 * 拿不到（未渲染/非正文态）时退回 920（`.se-panel` 的上限，也是桌面端条形档的宽度）。
 */
function readingColumnWidth(): number {
  const el = document.querySelector('.se-body .rd-content') as HTMLElement | null;
  const w = el ? Math.round(el.getBoundingClientRect().width) : 0;
  return w >= 200 ? w : 920;
}
/** 条形档宽度 = 阅读正文宽度；歌词/条形高度由内容决定 */
function tierSize(): { w: number; h: number } {
  const vw = window.innerWidth;
  if (isLyrics.value) return { w: Math.min(720, Math.max(320, vw - 48)), h: 96 };
  if (props.tier === 'bar') return { w: Math.min(readingColumnWidth(), Math.max(320, vw - 48)), h: 140 };
  if (props.tier === 'mini') return { w: Math.min(240, Math.max(180, vw - 16)), h: Math.min(180, Math.max(140, window.innerHeight - 16)) };
  return { w: Math.min(420, Math.max(260, vw - 16)), h: Math.min(320, Math.max(220, window.innerHeight - 16)) };
}
function clampBox(b: FloatGeom): FloatGeom {
  const maxX = Math.max(MARGIN, window.innerWidth - b.w - MARGIN);
  const maxY = Math.max(MARGIN, window.innerHeight - b.h - MARGIN);
  return { ...b, x: Math.min(maxX, Math.max(MARGIN, Math.round(b.x))), y: Math.min(maxY, Math.max(MARGIN, Math.round(b.y))) };
}
/**
 * @param resetSize 切档时回到该档的默认尺寸（常规 420×320 / 迷你 240×180）；
 *   窗口缩放走 false ⇒ 保留用户自己拖出来的尺寸，只按相对位置重新落点并钳制。
 */
function applyLayout(resetSize = false): void {
  const def = tierSize();
  const saved = allGeom.value[geomKey()];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const fixedSize = isLyrics.value || props.tier === 'bar';
  const w = fixedSize ? def.w : Math.min(Math.max(resetSize ? def.w : (saved?.w ?? def.w), 180), vw - 16);
  const h = fixedSize ? def.h : Math.min(Math.max(resetSize ? def.h : (saved?.h ?? def.h), 120), vh - 16);
  let x: number;
  let y: number;
  if (saved && saved.vw > 0 && saved.vh > 0) {
    // 相对位置还原：旧视口里的像素 → 可移动范围内的比例 → 新视口的像素
    const rx = saved.x / Math.max(1, saved.vw - w);
    const ry = saved.y / Math.max(1, saved.vh - h);
    x = Math.round(rx * Math.max(0, vw - w));
    y = Math.round(ry * Math.max(0, vh - h));
  } else {
    // 首次：右下角；条形/歌词让开底部朗读控制条的默认位置
    x = vw - w - 18;
    y = vh - h - (isBar.value || isLyrics.value ? 96 : 24);
  }
  Object.assign(box, clampBox({ x, y, w, h, vw, vh }));
}
function persist(): void {
  allGeom.value[geomKey()] = { ...box, vw: window.innerWidth, vh: window.innerHeight };
  try { localStorage.setItem(GEOM_KEY, JSON.stringify(allGeom.value)); } catch { /* 存不下只影响下次默认 */ }
}

/* ---- 拖动 ---- */
let dragState: { pointerId: number; ox: number; oy: number; sx: number; sy: number; moved: boolean } | null = null;
function startDrag(e: PointerEvent): void {
  if (isBar.value && clickThrough.value) return;
  if (e.button !== 0) return;
  dragState = { pointerId: e.pointerId, ox: box.x, oy: box.y, sx: e.clientX, sy: e.clientY, moved: false };
  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
}

function onPointerMove(e: PointerEvent): void {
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
    const w = Math.min(Math.max(resizeState.sw + (e.clientX - resizeState.sx), 180), window.innerWidth - 16);
    const h = Math.min(Math.max(resizeState.sh + (e.clientY - resizeState.sy), 120), window.innerHeight - 16);
    box.w = Math.round(w); box.h = Math.round(h);
    const b = clampBox({ ...box });
    box.x = b.x; box.y = b.y;
    return;
  }
  // 鼠标移到右上角 ⇒ 控制区浮现（无标题栏，关闭按钮只在需要时出现）
  const rect = rootEl.value?.getBoundingClientRect();
  if (rect) dockOpen.value = e.clientY - rect.top <= 44 && e.clientX >= rect.right - 140;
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

/* ---- 改尺寸（仅常规/迷你档；条形档高度由三行文字决定，歌词档高度由字号决定） ---- */
let resizeState: { pointerId: number; sx: number; sy: number; sw: number; sh: number } | null = null;
function startResize(e: PointerEvent): void {
  if (e.button !== 0) return;
  resizeState = { pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, sw: box.w, sh: box.h };
  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
}

/* ---- 滚动速度 / 点击穿透（持久化） ---- */
const SPEED_MS: Record<number, number> = { 1: 4200, 2: 2600, 3: 1600 };
const SPEED_LABEL: Record<number, string> = { 1: '慢', 2: '中', 3: '快' };
const speed = ref<number>(loadSpeed());
const clickThrough = ref<boolean>(loadClickThrough());
function loadSpeed(): number {
  const n = Number(localStorage.getItem(SPEED_KEY));
  return n === 1 || n === 3 ? n : 2;
}
function loadClickThrough(): boolean {
  try { return localStorage.getItem(CLICK_KEY) !== '0'; } catch { return true; }
}
function cycleSpeed(): void {
  speed.value = speed.value >= 3 ? 1 : speed.value + 1;
  try { localStorage.setItem(SPEED_KEY, String(speed.value)); } catch { /* ignore */ }
  schedule();
}
function toggleClickThrough(): void {
  clickThrough.value = !clickThrough.value;
  try { localStorage.setItem(CLICK_KEY, clickThrough.value ? '1' : '0'); } catch { /* ignore */ }
}

/* ---- 条形档正文行 ---- */
const BAR_LINE_CHARS = 46;
const lines = computed<string[]>(() => {
  const paras = (r.displayParagraphs ?? r.chapter?.paragraphs ?? []) as string[];
  const out: string[] = [];
  for (const raw of paras) {
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    for (let i = 0; i < text.length; i += BAR_LINE_CHARS) out.push(text.slice(i, i + BAR_LINE_CHARS));
    if (out.length >= 400) break;
  }
  return out.slice(0, 400);
});
const index = ref(0);
const sliding = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;
let animTimer: ReturnType<typeof setTimeout> | null = null;
const rows = computed(() => [-1, 0, 1, 2].map((off) => {
  const i = index.value + off;
  return { text: lines.value[i] || (i === index.value && !lines.value.length ? '（正文加载中…）' : ''), cur: off === 0 };
}));
function clearTimer(): void {
  if (timer) { clearTimeout(timer); timer = null; }
  if (animTimer) { clearTimeout(animTimer); animTimer = null; }
}
function schedule(): void {
  clearTimer();
  if (!isBar.value || index.value >= lines.value.length - 1 || !lines.value.length) return;
  timer = setTimeout(tick, SPEED_MS[speed.value] || SPEED_MS[2]);
}
function tick(): void {
  timer = null;
  if (!isBar.value || !lines.value.length || index.value >= lines.value.length - 1) return;
  const speedMs = SPEED_MS[speed.value] || SPEED_MS[2];
  const animMs = Math.min(700, Math.max(220, Math.round(speedMs * 0.5)));
  sliding.value = true;
  animTimer = setTimeout(() => {
    animTimer = null;
    sliding.value = false;
    index.value = Math.min(lines.value.length - 1, index.value + 1);
    if (index.value < lines.value.length - 1) timer = setTimeout(tick, Math.max(120, speedMs - animMs));
  }, animMs);
}
watch(lines, () => { index.value = 0; schedule(); }, { immediate: true });
watch(() => [props.tier, props.mode], () => { clearTimer(); index.value = 0; applyLayout(true); schedule(); });

/* ---- 阅读正文 / 歌词 ---- */
const paragraphs = computed<string[]>(() => (r.displayParagraphs ?? r.chapter?.paragraphs ?? []) as string[]);
const chapterLabel = computed(() => {
  const title = r.detail?.title || '阅读';
  const ch = r.chapter?.title || '';
  return ch ? `${title} · ${ch}` : title;
});
const prevText = computed(() => (al.index > 0 ? al.sentences[al.index - 1]?.text ?? '' : ''));
const nextText = computed(() => al.sentences[al.index + 1]?.text ?? '');

/* ---- 控制区 ---- */
const rootEl = ref<HTMLElement | null>(null);
const dockOpen = ref(false);
const tierIcon = computed(() => (props.tier === 'mini' ? '▤' : props.tier === 'bar' ? '↩' : '⤢'));
const tierTitle = computed(() => (props.tier === 'mini' ? '切到条形档' : props.tier === 'bar' ? '切回常规 420×320' : '切到迷你 240×180'));
function cycleTier(): void {
  emit('tier', props.tier === 'mini' ? 'bar' : props.tier === 'bar' ? 'regular' : 'mini');
}

function onWindowResize(): void { applyLayout(); }
onMounted(() => {
  applyLayout();
  window.addEventListener('resize', onWindowResize);
});
onBeforeUnmount(() => {
  clearTimer();
  window.removeEventListener('resize', onWindowResize);
});
</script>

<template>
  <div
    ref="rootEl"
    class="rd-float"
    :class="{
      'rd-float-mini': isMini,
      'rd-float-bar': isBar,
      'rd-float-lyrics': isLyrics,
      'rd-float-through': isBar && clickThrough,
      'rd-float-dock-on': dockOpen,
    }"
    :style="{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }"
    :data-float-tier="isLyrics ? 'lyrics' : tier"
    :data-float-mode="isLyrics ? 'lyrics' : 'read'"
    @pointermove="onPointerMove"
    @pointerup="endPointer"
    @pointercancel="endPointer"
    @pointerleave="dockOpen = false"
  >
    <!-- 无标题栏：顶部 22px 是拖动热区（条形档整块可拖，除非开了点击穿透） -->
    <div v-if="!isBar && !isLyrics" class="rd-float-drag" @pointerdown="startDrag"></div>

    <!-- ① 常规 / ② 迷你：阅读正文（可滚、不朗读） -->
    <div v-if="!isBar && !isLyrics" class="rd-float-body" :class="{ 'is-mini': isMini }">
      <div class="rd-float-chapter">{{ chapterLabel }}</div>
      <p v-for="(p, i) in paragraphs" :key="i" class="rd-float-p">{{ p }}</p>
      <p v-if="!paragraphs.length" class="rd-float-empty">正文加载中…</p>
    </div>

    <!-- ③ 条形档：三行正文，当前行大字号，向上滚动 -->
    <div v-if="isBar" class="rd-float-barview" @pointerdown="startDrag">
      <div class="rd-float-bartrack" :class="{ slide: sliding }">
        <div
          v-for="(row, i) in rows" :key="i"
          class="rd-float-barrow" :class="{ cur: row.cur }"
        >{{ row.text }}</div>
      </div>
    </div>

    <!-- 歌词形态：朗读当前句（同一扇浮条的另一内容源） -->
    <div v-if="isLyrics" class="rd-float-lyrics" @pointerdown="startDrag">
      <p class="ly-prev">{{ prevText }}</p>
      <p class="ly-cur">{{ al.currentText || '等待朗读…' }}</p>
      <p class="ly-next">{{ nextText }}</p>
    </div>

    <!-- 右下角改尺寸把手（仅常规/迷你；条形/歌词尺寸由内容决定） -->
    <div v-if="!isBar && !isLyrics" class="rd-float-grip" title="拖动调整窗口大小" @pointerdown.stop="startResize"></div>

    <!-- 控制区：默认隐藏，鼠标移到右上角才浮现（含右上角关闭 ✕） -->
    <div class="rd-float-dock" :class="{ on: dockOpen }" @pointerdown.stop @pointerenter="dockOpen = true" @pointerleave="dockOpen = false">
      <template v-if="isBar">
        <span class="rd-float-speed">速度 {{ SPEED_LABEL[speed] }}</span>
        <button type="button" data-float-speed title="切换滚动速度（慢 / 中 / 快）" @click="cycleSpeed">⏱</button>
        <button type="button" data-float-click-through :title="clickThrough ? '点击穿透：开（正文点击直达背后的阅读页）' : '点击穿透：关'" @click="toggleClickThrough">{{ clickThrough ? '🔒' : '🔓' }}</button>
      </template>
      <button v-if="!isLyrics" type="button" data-float-tier :title="tierTitle" @click="cycleTier">{{ tierIcon }}</button>
      <button type="button" data-float-close title="关闭小窗阅读" @click="emit('close')">✕</button>
    </div>
  </div>
</template>

<style scoped>
/* 无边框、无标题栏；圆角常驻，关闭按钮只在上右 hover 时出现 */
.rd-float {
  position: fixed;
  z-index: 71;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 12px;
  border: 1px solid var(--border-strong, #3a3a3a);
  background: var(--bg-1, #16161a);
  color: var(--text-0, #eaeaea);
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.5);
}
/* 条形档开了点击穿透：正文不接收鼠标（点击直达背后的阅读页），只有右上角控制区可点 */
.rd-float-through { pointer-events: none; }

.rd-float-drag {
  position: absolute;
  left: 0; right: 0; top: 0;
  height: 22px;
  cursor: grab;
  z-index: 1;
}

.rd-float-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 22px 18px 16px;
  font-size: 15px;
  line-height: 1.9;
  overscroll-behavior: contain;
}
.rd-float-body.is-mini { padding: 18px 10px 8px; font-size: 13px; line-height: 1.7; }
.rd-float-chapter {
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--muted, #9a9aa2);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.rd-float-p { margin: 0 0 0.7em; text-align: justify; word-break: break-word; }
.rd-float-empty { color: var(--muted, #9a9aa2); }

/* ---- 条形档：视口 3 行，轨道 4 行，每次上移 25% ---- */
.rd-float-barview { position: absolute; inset: 0; padding: 6px 12px; overflow: hidden; }
.rd-float-bartrack {
  height: 133.3333%;
  display: flex;
  flex-direction: column;
  transform: translateY(0);
}
.rd-float-bartrack.slide {
  transform: translateY(-25%);
  transition: transform 620ms cubic-bezier(.33, .05, .24, 1);
}
.rd-float-barrow {
  flex: 0 0 25%;
  display: flex; align-items: center;
  font-size: 13px; line-height: 1.35;
  color: var(--muted, #9a9aa2);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.rd-float-barrow.cur { font-size: 20px; font-weight: 650; color: var(--accent, #6aa8ff); }

/* ---- 歌词形态：三行（前后句小字、当前句中号） ---- */
.rd-float-lyrics {
  flex: 1;
  display: flex; flex-direction: column; justify-content: center;
  padding: 10px 14px 8px;
  text-align: center;
  overflow: hidden;
}
.rd-float-lyrics p { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ly-prev, .ly-next { font-size: 13px; color: var(--muted, #9a9aa2); min-height: 18px; line-height: 1.35; }
.ly-cur { font-size: 22px; line-height: 1.35; color: var(--text-0, #eaeaea); }

/* ---- 改尺寸把手 ---- */
.rd-float-grip {
  position: absolute; right: 0; bottom: 0;
  width: 16px; height: 16px;
  cursor: nwse-resize;
  background: linear-gradient(135deg, transparent 50%, var(--border-strong, #3a3a3a) 50%);
  z-index: 2;
}

/* ---- 控制区（右上角） ---- */
.rd-float-dock {
  position: absolute; right: 6px; top: 6px;
  z-index: 3;
  display: flex; align-items: center; gap: 4px;
  padding: 3px;
  border-radius: 9px;
  background: rgba(10, 12, 16, 0.72);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  opacity: 0;
  /* 常驻 auto：控制区本身要能被 hover 命中（穿透态下正文已 pointer-events:none，这里是唯一热区） */
  pointer-events: auto;
  transition: opacity .18s ease;
}
.rd-float-dock.on,
.rd-float-dock:hover { opacity: 1; }
.rd-float-dock button {
  min-width: 26px; height: 26px;
  padding: 0 6px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: var(--bg-2, #222228);
  color: var(--text-0, #eaeaea);
  cursor: pointer;
}
.rd-float-speed { font-size: 11px; color: var(--muted, #9a9aa2); padding: 0 2px; }
</style>
