<script setup lang="ts">
/**
 * AudioPlayer —— **音乐播放器浮层**（所有音乐源共用，`#893m` 重做版）。
 *
 * ## 谁在用
 *  · **Legado 音频类书源**（`bookSourceType=1`）：阅读浮层点目录 → `audio.playBook(...)`；
 *  · **TVBox 音乐源**（如「🎵┃库库┃音乐」）：影视详情浮层点歌曲 → `audio.playBook({resolve:'play'})`。
 *
 * ## 三态
 *  · **标准态**：9:16 竖版播放页。浅色磨砂（封面高斯模糊 + 米白薄纱），
 *    波浪形动态进度（播放头右侧推进、竖条持续伸长缩短）、按钮下方有机底衬图形、
 *    底部 iconfont 风格 dock（音量点开才浮现调节）；
 *  · **小窗态**：旧版 Legado 展开卡（封面 + 进度 + 控件 + 选项 + 列表），可拖动/贴边；
 *  · **条形态**：旧版 Legado 迷你胶囊（封面 + 曲名 + 播放 + 展开 + 置顶 + 关闭）。
 *
 * ## 边界
 * 媒体元素、播放列表、进度、定时、系统媒体键仍在 `stores/audio.ts`（全应用唯一实例）——
 * 本组件只是它的遥控器，所以「收成小窗/切路由」都不会打断播放。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useAudioStore, type AudioRepeatMode } from '../stores/audio';
import { useReaderStore } from '../stores/reader';
import { imgSrc } from '../utils/img';
import { pushEscLayer } from '../utils/esc-layer';
import AudioIcon from './AudioIcon.vue';
import AudioPlaylistPanel from './AudioPlaylistPanel.vue';

const a = useAudioStore();
const reader = useReaderStore();

/* ---------------- 封面 / 背景 ---------------- */

/**
 * 马卡龙系纯色（封面加载失败时的兜底）。
 * 取「低饱和 + 高明度」的一组，保证深色文字都读得清。
 */
const MACARON = [
  '#f7c8d0', '#c9e4de', '#f9e2ae', '#c6def1', '#dbcdf0',
  '#f2c6de', '#d0f4de', '#f6eac2', '#b9e4c9', '#f5d6c6',
] as const;

/** 稳定哈希：同一张专辑/同一首歌每次打开颜色一致（真随机每次闪色反而像 bug） */
function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const coverBroken = ref(false);
watch(() => a.book?.cover, () => {
  coverBroken.value = false;
});

const coverSrc = computed(() => {
  const b = a.book;
  if (!b?.cover) return '';
  return imgSrc(b.cover, { sourceId: b.sourceId, cover: true });
});
/** 封面失败/缺失时的纯色（按专辑 + 当前曲目取，换歌会换色） */
const fallbackColor = computed(() => MACARON[hashStr(`${a.book?.key ?? ''}|${a.cur?.title ?? ''}`) % MACARON.length]!);
const useSolidBg = computed(() => !a.book?.cover || coverBroken.value);
/** 标准态背景：封面铺满 + CSS 高斯模糊；失败时纯色 */
const bgStyle = computed<Record<string, string>>(() => {
  const style: Record<string, string> = {};
  if (useSolidBg.value) {
    style.background = fallbackColor.value;
  } else {
    const src = coverSrc.value.replace(/["\\]/g, '\\$&');
    style.backgroundImage = `url("${src}")`;
  }
  return style;
});

/* ---------------- 文案 ---------------- */

const artist = computed(() => a.book?.author || '未知歌手');
const songTitle = computed(() => a.cur?.title || a.book?.title || '未选择曲目');

const REPEAT_META: Record<AudioRepeatMode, { icon: string; label: string }> = {
  random: { icon: 'shuffle', label: '随机播放' },
  loop: { icon: 'loop', label: '列表循环' },
  one: { icon: 'repeat-one', label: '单曲循环' },
  order: { icon: 'order', label: '顺序播放（播完停止）' },
};
const repeatMeta = computed(() => REPEAT_META[a.repeatMode]);

const prevDisabled = computed(() => !a.hasPrev && a.repeatMode !== 'loop' && a.repeatMode !== 'random');
const nextDisabled = computed(() => !a.hasNext && a.repeatMode !== 'loop' && a.repeatMode !== 'random');

/* ---------------- 进度 + 动态波形 ---------------- */

const dragPos = ref<number | null>(null);
const shownPos = computed(() => (dragPos.value ?? a.position));
const shownPct = computed(() =>
  a.duration > 0 ? Math.min(100, Math.max(0, (shownPos.value / a.duration) * 100)) : 0,
);
/** 已播放部分用 clip-path 裁切波形层（比按索引染色更平滑） */
const playedClip = computed(() => `inset(0 ${(100 - shownPct.value).toFixed(2)}% 0 0)`);

/**
 * 波形竖条：高度来自「稳定伪随机 × 中间高两端低的包络」，
 * 每根再套一段不同时长/相位的缩放动画 ⇒ 播放时持续伸长缩短。
 * 同一首歌每次打开形态一致（种子取书 + 曲名），换歌才换一种波形。
 */
const WAVE_BARS = 56;
interface WaveBar {
  height: string;
  duration: string;
  delay: string;
}
const waveBars = computed<WaveBar[]>(() => {
  const seed = hashStr(`${a.book?.key ?? ''}|${a.cur?.title ?? ''}`);
  return Array.from({ length: WAVE_BARS }, (_, i) => {
    const t = WAVE_BARS > 1 ? i / (WAVE_BARS - 1) : 0;
    const env = 0.55 + 0.45 * Math.sin(Math.PI * t);
    const rnd = (((seed + i * 131) * 9301 + 49297) % 233280) / 233280;
    const h = Math.max(0.16, Math.min(1, (0.24 + rnd * 0.76) * env));
    return {
      height: `${Math.round(h * 100)}%`,
      duration: `${(1.5 + rnd * 2.4).toFixed(2)}s`,
      delay: `${(-rnd * 3).toFixed(2)}s`,
    };
  });
});

function fmt(t: number): string {
  if (!Number.isFinite(t) || t < 0) return '00:00';
  const s = Math.floor(t % 60);
  const m = Math.floor(t / 60) % 60;
  const h = Math.floor(t / 3600);
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
function onSeekInput(e: Event): void {
  dragPos.value = Number((e.target as HTMLInputElement).value);
}
function onSeekCommit(e: Event): void {
  const v = Number((e.target as HTMLInputElement).value);
  dragPos.value = null;
  a.seek(v);
}
watch(() => a.index, () => {
  dragPos.value = null;
});

/* ---------------- 倍速 / 定时 ---------------- */

const RATES = [0.75, 1, 1.25, 1.5, 2];
function cycleRate(): void {
  const i = RATES.indexOf(a.rate);
  a.setRate(RATES[(i + 1) % RATES.length] ?? 1);
}
function onRate(e: Event): void {
  a.setRate(Number((e.target as HTMLSelectElement).value));
}

const sleepOpen = ref(false);
const SLEEP_MINUTES = [15, 30, 60, 90];
const SLEEP_TRACKS = [3, 5, 10];
const SLEEP_OPTS = [
  { v: 0, t: '不定时' },
  { v: 15, t: '15 分钟' },
  { v: 30, t: '30 分钟' },
  { v: 60, t: '60 分钟' },
  { v: 90, t: '90 分钟' },
];
const sleepLabel = computed(() => {
  if (a.sleepEndAt) {
    const l = a.sleepLeft;
    return l >= 60 ? `${Math.floor(l / 60)} 分 ${l % 60} 秒后暂停` : `${l} 秒后暂停`;
  }
  if (a.sleepTracks > 0) return `再播 ${a.sleepTracks} 首后暂停`;
  return '';
});
function pickSleepMinutes(m: number): void {
  a.setSleep(m);
  sleepOpen.value = false;
}
function pickSleepTracks(n: number): void {
  a.setSleepTracks(n);
  sleepOpen.value = false;
}
function clearSleep(): void {
  a.setSleep(0);
  sleepOpen.value = false;
}
function onSleep(e: Event): void {
  const v = Number((e.target as HTMLSelectElement).value);
  if (v >= 0) a.setSleep(v);
}

/* ---------------- 音量（点开才浮现） ---------------- */

const volOpen = ref(false);
const volWrap = ref<HTMLElement | null>(null);
const volPct = computed(() => Math.round(a.volume * 100));
const volIcon = computed(() => (a.volume <= 0 ? 'volume-0' : a.volume < 0.5 ? 'volume-1' : 'volume-2'));
function onDocPointerDown(e: PointerEvent): void {
  if (!volOpen.value) return;
  const t = e.target as Node | null;
  if (volWrap.value && t && volWrap.value.contains(t)) return;
  volOpen.value = false;
}

/* ---------------- 收藏 / 形态切换 ---------------- */

const inShelf = computed(() => !!a.book && reader.hasInShelf(a.book.key));
function toggleFav(): void {
  const b = a.book;
  if (!b) return;
  reader.toggleShelfItem(b.sourceId, {
    title: b.title,
    ...(b.author ? { author: b.author } : {}),
    ...(b.cover ? { cover: b.cover } : {}),
    payload: b.payload ?? {},
    kind: b.kind ?? 'audio',
  });
}

/** 顶部只有一个图标按钮：标准 → 小窗 → 条 → 标准 */
const shapeNext = computed(() => (a.viewMode === 'standard' ? '小窗' : a.viewMode === 'mini' ? '条形态' : '完整播放页'));
function cycleShape(): void {
  a.setViewMode(a.viewMode === 'standard' ? 'mini' : a.viewMode === 'mini' ? 'bar' : 'standard');
}

/* ---------------- 小窗 / 条：拖动、贴边、位置记忆 ---------------- */

const EDGE_SNAP = 24;
const floatEl = ref<HTMLElement | null>(null);
const live = ref<{ x: number; y: number } | null>(null);
const dragging = ref(false);
let startX = 0;
let startY = 0;
let originX = 0;
let originY = 0;

const posStyle = computed<Record<string, string> | null>(() => {
  const p = live.value ?? (a.viewMode === 'bar' ? a.barPos : a.floatPos);
  if (!p) return null;
  return { left: `${p.x}px`, top: `${p.y}px`, right: 'auto', bottom: 'auto' };
});
/** 置顶开关：`false` 时降到阅读浮层（z-index 1000）之下 */
const layerStyle = computed(() => ({ zIndex: a.onTop ? 1200 : 500 }));

function rememberPos(p: { x: number; y: number } | null): void {
  if (a.viewMode === 'bar') a.setBarPos(p);
  else a.setFloatPos(p);
}
function dragStart(e: PointerEvent): void {
  const t = e.target as HTMLElement | null;
  // 按钮/输入控件/播放列表上按下时不拖动（否则点按钮会变成拖拽）
  if (t?.closest('button, input, select, a, .apl')) return;
  const el = floatEl.value;
  if (!el) return;
  const r = el.getBoundingClientRect();
  dragging.value = true;
  a.setEdgeDock(null); // 一旦开始拖就退出贴边态，否则会「拖着半隐的窗」
  startX = e.clientX;
  startY = e.clientY;
  originX = r.left;
  originY = r.top;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  e.preventDefault();
}
function dragMove(e: PointerEvent): void {
  if (!dragging.value) return;
  const el = floatEl.value;
  if (!el) return;
  // 边界收敛：整个浮窗必须留在视窗内（否则拖出屏幕就再也抓不回来）
  const maxX = Math.max(0, window.innerWidth - el.offsetWidth);
  const maxY = Math.max(0, window.innerHeight - el.offsetHeight);
  live.value = {
    x: Math.min(Math.max(0, originX + e.clientX - startX), maxX),
    y: Math.min(Math.max(0, originY + e.clientY - startY), maxY),
  };
}
function dragEnd(): void {
  if (!dragging.value) return;
  dragging.value = false;
  const el = floatEl.value;
  const p = live.value;
  live.value = null;
  if (!el || !p) return;
  const w = el.offsetWidth;
  const rightGap = window.innerWidth - (p.x + w);
  if (p.x <= EDGE_SNAP) {
    rememberPos({ x: 0, y: p.y });
    a.setEdgeDock('left');
  } else if (rightGap <= EDGE_SNAP) {
    rememberPos({ x: Math.max(0, window.innerWidth - w), y: p.y });
    a.setEdgeDock('right');
  } else {
    rememberPos(p);
  }
}
/** 视窗尺寸变化：把记忆位置重新收敛回可见区域 */
function clampToViewport(): void {
  const p = a.viewMode === 'bar' ? a.barPos : a.floatPos;
  const el = floatEl.value;
  if (!p || !el) return;
  const maxX = Math.max(0, window.innerWidth - el.offsetWidth);
  const maxY = Math.max(0, window.innerHeight - el.offsetHeight);
  const nx = Math.min(p.x, maxX);
  const ny = Math.min(p.y, maxY);
  if (nx !== p.x || ny !== p.y) rememberPos({ x: nx, y: ny });
}

onMounted(() => {
  window.addEventListener('resize', clampToViewport);
  window.addEventListener('pointerdown', onDocPointerDown);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', clampToViewport);
  window.removeEventListener('pointerdown', onDocPointerDown);
  popEsc?.();
  popEsc = null;
});
// 浮窗重新出现 / 切形态时收敛一次位置
watch(
  () => [a.visible, a.viewMode] as const,
  ([v, mode]) => {
    if (v && mode !== 'standard') requestAnimationFrame(clampToViewport);
  },
);

/* ---------------- Esc：标准态按 Esc 收成条形态（不停播） ---------------- */

let popEsc: (() => void) | null = null;
watch(
  () => [a.visible, a.viewMode] as const,
  ([vis, mode]) => {
    if (vis && mode === 'standard') {
      if (!popEsc) {
        popEsc = pushEscLayer(() => {
          if (a.listOpen) {
            a.listOpen = false;
            return;
          }
          // 关闭语义是「退出播放页」，但音乐应继续播 ⇒ 收到条形态（用户可再展开/关闭）
          a.setViewMode('bar');
        });
      }
    } else if (popEsc) {
      popEsc();
      popEsc = null;
    }
  },
  { immediate: true },
);
// 拖动态 / 切形态时清理临时浮层与各弹层
watch(() => a.viewMode, () => {
  live.value = null;
  sleepOpen.value = false;
  volOpen.value = false;
});
</script>

<template>
  <div v-if="a.visible" class="mp-root">
    <!-- ============ 标准态：9:16 播放页 ============ -->
    <div v-if="a.viewMode === 'standard'" class="mp-mask">
      <div class="mp-panel">
        <div class="mp-bg" :class="{ solid: useSolidBg }" :style="bgStyle"></div>
        <div class="mp-veil"></div>

        <div class="mp-content">
          <header class="mp-head">
            <div class="mp-album" :title="a.book?.title">{{ a.book?.title }}</div>
            <span class="mp-head-spacer"></span>
            <button class="mp-hbtn" :title="`切换为${shapeNext}`" @click="cycleShape()">
              <AudioIcon name="shape" :size="16" />
            </button>
            <button class="mp-hbtn" title="关闭（停止播放）" @click="a.close()">
              <AudioIcon name="close" :size="16" />
            </button>
          </header>

          <div class="mp-stage">
            <div class="mp-cover-wrap">
              <img
                v-if="coverSrc && !coverBroken" class="mp-cover" :src="coverSrc" alt=""
                @error="coverBroken = true"
              />
              <div v-else class="mp-cover mp-cover-ph" :style="{ background: fallbackColor }">♪</div>
            </div>

            <div class="mp-meta">
              <div class="mp-artist" :title="artist">{{ artist }}</div>
              <div class="mp-title" :title="songTitle">{{ songTitle }}</div>
            </div>
          </div>

          <div class="mp-progress">
            <div class="mp-wave" :class="{ paused: !a.playing }">
              <div class="mp-wave-layer">
                <span
                  v-for="(b, i) in waveBars" :key="`b${i}`" class="wbar" :style="{ height: b.height }"
                ><i class="wbar-i" :style="{ animationDuration: b.duration, animationDelay: b.delay }"></i></span>
              </div>
              <div class="mp-wave-layer played" :style="{ clipPath: playedClip }">
                <span
                  v-for="(b, i) in waveBars" :key="`p${i}`" class="wbar" :style="{ height: b.height }"
                ><i class="wbar-i" :style="{ animationDuration: b.duration, animationDelay: b.delay }"></i></span>
              </div>
              <input
                class="mp-wave-input" type="range" min="0" :max="a.duration || 0" step="0.5"
                :value="shownPos" aria-label="播放进度"
                @input="onSeekInput" @change="onSeekCommit"
              />
            </div>
            <div class="mp-times">
              <span>{{ fmt(shownPos) }}</span>
              <span>{{ fmt(a.duration) }}</span>
            </div>
            <div v-if="sleepLabel" class="mp-sleep-note">
              <AudioIcon name="clock" :size="12" /> {{ sleepLabel }}
            </div>
          </div>

          <div v-if="a.err" class="mp-note err">{{ a.err }}</div>
          <div v-else-if="a.loading" class="mp-note loading">解析媒体地址中…</div>

          <!-- 上一曲 / 播放暂停 / 下一曲：按钮下方是有机底衬图形 -->
          <div class="mp-deck">
            <svg class="mp-deck-art" viewBox="0 0 360 150" preserveAspectRatio="none" aria-hidden="true">
              <ellipse class="art-glow" cx="180" cy="80" rx="48" ry="16" />
              <path class="art-shelf" d="M0 116c26-14 52-17 78-10 34 9 52 12 78 3s42-14 68-8 42 15 66 9 38-14 70-6v46H0Z" />
              <path class="art-cloud" d="M25 113c-1-10 7-18 16-17 4-9 17-10 22-2 9-3 18 4 15 13-2 7-11 10-19 10-10 0-33 4-34-4Z" />
              <path class="art-cloud" d="M266 115c-3-9 4-18 13-18 3-9 16-11 21-4 9-2 17 5 14 14-2 7-10 10-18 10-9 0-27 5-30-2Z" />
            </svg>
            <div class="mp-transport">
              <button class="mp-tbtn" :disabled="prevDisabled" title="上一首" @click="a.prev()">
                <AudioIcon name="prev" :size="22" />
              </button>
              <button class="mp-tbtn play" :title="a.playing ? '暂停' : '播放'" @click="a.toggle()">
                <AudioIcon :name="a.playing ? 'pause' : 'play'" :size="32" />
              </button>
              <button class="mp-tbtn" :disabled="nextDisabled" title="下一首" @click="a.next()">
                <AudioIcon name="next" :size="22" />
              </button>
            </div>
          </div>

          <!-- 底部 dock：播放模式 / 收藏 / 列表 / 倍速 / 定时 / 音量 -->
          <div class="mp-dock">
            <button
              class="mp-tool" :title="`播放模式：${repeatMeta.label}（点击切换）`" @click="a.cycleRepeat()"
            >
              <AudioIcon :name="repeatMeta.icon" :size="20" />
            </button>
            <button
              class="mp-tool mp-heart" :class="{ on: inShelf }"
              :title="inShelf ? '取消收藏' : '收藏到书架'" @click="toggleFav()"
            >
              <AudioIcon name="heart" :size="20" />
            </button>
            <button
              class="mp-tool" :class="{ on: a.listOpen }"
              :title="a.listOpen ? '收起播放列表' : '播放列表'" @click="a.listOpen = !a.listOpen"
            >
              <AudioIcon name="list" :size="20" />
            </button>
            <button class="mp-tool mp-speed" :title="`倍速 ${a.rate}×（点击切换）`" @click="cycleRate()">
              <AudioIcon name="speed" :size="18" />
              <span class="mp-rate">{{ a.rate }}×</span>
            </button>
            <button
              class="mp-tool" :class="{ on: !!(a.sleepEndAt || a.sleepTracks) }"
              title="定时关闭" @click="sleepOpen = !sleepOpen"
            >
              <AudioIcon name="clock" :size="20" />
            </button>
            <div ref="volWrap" class="mp-tool-slot">
              <button
                class="mp-tool" :class="{ on: volOpen }"
                :title="`音量 ${volPct}%（点击调节）`" @click="volOpen = !volOpen"
              >
                <AudioIcon :name="volIcon" :size="20" />
              </button>
              <transition name="mp-fade">
                <div v-if="volOpen" class="mp-vol-pop">
                  <div class="mp-vol-val">{{ volPct }}</div>
                  <div class="mp-vol-slot">
                    <input
                      class="mp-vol-range" type="range" min="0" max="1" step="0.02" :value="a.volume"
                      aria-label="音量"
                      @input="a.setVolume(Number(($event.target as HTMLInputElement).value))"
                    />
                  </div>
                </div>
              </transition>
            </div>
          </div>
        </div>

        <!-- 定时关闭菜单 -->
        <transition name="mp-fade">
          <div v-if="sleepOpen" class="mp-sleep-pop">
            <div class="hd">按时长</div>
            <div class="opts">
              <button v-for="m in SLEEP_MINUTES" :key="m" class="mp-opt" @click="pickSleepMinutes(m)">
                {{ m }} 分钟
              </button>
            </div>
            <div class="hd">按首数</div>
            <div class="opts">
              <button v-for="n in SLEEP_TRACKS" :key="n" class="mp-opt" @click="pickSleepTracks(n)">
                {{ n }} 首后停
              </button>
            </div>
            <button class="mp-opt wide" @click="clearSleep()">取消定时</button>
          </div>
        </transition>

        <AudioPlaylistPanel v-if="a.listOpen" />
      </div>
    </div>

    <!-- ============ 小窗态 / 条形态：复用旧版 Legado 音乐浮窗 ============ -->
    <div
      v-else
      ref="floatEl"
      class="mp-float"
      :class="[a.viewMode, { dragging, 'dock-left': a.edgeDock === 'left', 'dock-right': a.edgeDock === 'right' }]"
      :style="{ ...posStyle, ...layerStyle }"
      @pointerdown="dragStart"
      @pointermove="dragMove"
      @pointerup="dragEnd"
      @pointercancel="dragEnd"
    >
      <!-- 条形态：迷你胶囊 -->
      <div v-if="a.viewMode === 'bar'" class="mp-bar">
        <span class="mp-grip" title="按住拖动">⠿</span>
        <img
          v-if="coverSrc && !coverBroken" class="mp-bar-cover" :src="coverSrc" alt=""
          @error="coverBroken = true"
        />
        <div v-else class="mp-bar-cover ph" :style="{ background: fallbackColor }">♪</div>
        <div class="mp-bar-txt" :title="songTitle">{{ songTitle }}</div>
        <button class="mp-ibtn" :title="a.playing ? '暂停' : '播放'" @click="a.toggle()">
          <AudioIcon :name="a.playing ? 'pause' : 'play'" :size="16" />
        </button>
        <button class="mp-ibtn" title="切到小窗" @click="a.setViewMode('mini')">
          <AudioIcon name="card" :size="16" />
        </button>
        <button class="mp-ibtn" title="展开播放页" @click="a.setViewMode('standard')">
          <AudioIcon name="expand" :size="16" />
        </button>
        <button
          class="mp-ibtn" :class="{ on: a.onTop }"
          :title="a.onTop ? '取消置顶' : '置顶显示'" @click="a.setOnTop(!a.onTop)"
        >
          <AudioIcon name="pin" :size="16" />
        </button>
        <button class="mp-ibtn" title="关闭（停止播放）" @click="a.close()">
          <AudioIcon name="close" :size="16" />
        </button>
      </div>

      <!-- 小窗态：旧版 Legado 展开卡 -->
      <div v-else class="mp-card">
        <div class="mp-card-head">
          <span class="mp-grip" title="按住拖动">⠿</span>
          <div class="mp-card-title" :title="a.book?.title">{{ a.book?.title }}</div>
          <button class="mp-ibtn" title="收成条形态" @click="a.setViewMode('bar')">
            <AudioIcon name="bar" :size="16" />
          </button>
          <button
            class="mp-ibtn" :class="{ on: a.onTop }"
            :title="a.onTop ? '取消置顶' : '置顶显示'" @click="a.setOnTop(!a.onTop)"
          >
            <AudioIcon name="pin" :size="16" />
          </button>
          <button class="mp-ibtn" title="展开播放页" @click="a.setViewMode('standard')">
            <AudioIcon name="expand" :size="16" />
          </button>
          <button class="mp-ibtn" title="关闭（停止播放）" @click="a.close()">
            <AudioIcon name="close" :size="16" />
          </button>
        </div>

        <div class="mp-card-main">
          <img
            v-if="coverSrc && !coverBroken" class="mp-card-cover" :src="coverSrc" alt=""
            @error="coverBroken = true"
          />
          <div v-else class="mp-card-cover ph" :style="{ background: fallbackColor }">♪</div>
          <div class="mp-card-info">
            <div class="cur-t" :title="songTitle">{{ songTitle }}</div>
            <div class="cur-s" :title="artist">{{ artist }}</div>
            <input
              class="mp-card-range" type="range" min="0" :max="a.duration || 0" step="0.5"
              :value="shownPos" aria-label="播放进度"
              @input="onSeekInput" @change="onSeekCommit"
            />
            <div class="mp-card-time">
              <span>{{ fmt(shownPos) }}</span>
              <span>{{ fmt(a.duration) }}</span>
            </div>
          </div>
        </div>

        <div v-if="a.err" class="mp-card-err">{{ a.err }}</div>
        <div v-else-if="a.loading" class="mp-card-hint">解析媒体地址中…</div>

        <div class="mp-card-ctrl">
          <button class="mp-ibtn" :disabled="prevDisabled" title="上一首" @click="a.prev()">
            <AudioIcon name="prev" :size="17" />
          </button>
          <button class="mp-ibtn big" :title="a.playing ? '暂停' : '播放'" @click="a.toggle()">
            <AudioIcon :name="a.playing ? 'pause' : 'play'" :size="19" />
          </button>
          <button class="mp-ibtn" :disabled="nextDisabled" title="下一首" @click="a.next()">
            <AudioIcon name="next" :size="17" />
          </button>
          <span class="mp-card-pos">{{ a.index + 1 }} / {{ a.tracks.length }}</span>
          <button
            class="mp-ibtn" :class="{ on: a.listOpen }"
            :title="a.listOpen ? '收起播放列表' : '播放列表'" @click="a.listOpen = !a.listOpen"
          >
            <AudioIcon name="list" :size="17" />
          </button>
        </div>

        <div class="mp-card-opt">
          <label class="mp-card-lab">音量
            <input
              class="mp-card-vol" type="range" min="0" max="1" step="0.05" :value="a.volume"
              aria-label="音量"
              @input="a.setVolume(Number(($event.target as HTMLInputElement).value))"
            />
          </label>
          <label class="mp-card-lab">倍速
            <select class="mp-card-sel" :value="a.rate" @change="onRate">
              <option v-for="r in RATES" :key="r" :value="r">{{ r }}×</option>
            </select>
          </label>
          <label class="mp-card-lab">定时
            <select class="mp-card-sel" :value="a.sleepEndAt ? -1 : 0" @change="onSleep">
              <option v-for="o in SLEEP_OPTS" :key="o.v" :value="o.v">{{ o.t }}</option>
              <option v-if="a.sleepEndAt" :value="-1" disabled>{{ sleepLabel }}</option>
            </select>
          </label>
        </div>
        <div v-if="sleepLabel" class="mp-card-sleep">
          <AudioIcon name="clock" :size="12" /> {{ sleepLabel }}
        </div>

        <AudioPlaylistPanel v-if="a.listOpen" inline />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ============================================================
   标准态：浅色磨砂播放页
   ============================================================ */
.mp-mask {
  position: fixed; inset: 0; z-index: 1010;
  /* 与视频播放浮层同一套遮罩：50% 压暗 + 高斯模糊 */
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  display: flex; align-items: flex-start; justify-content: center;
  padding: 4vh 16px;
}
/**
 * 高度与视频播放浮层一致（92vh），宽度收窄为 9:16。
 * 面板内部是「浅色磨砂」：封面高斯模糊 + 米白薄纱，文字统一深墨色。
 */
.mp-panel {
  --ink: #241f1a;
  --ink-2: rgba(36, 31, 26, 0.62);
  --ink-3: rgba(36, 31, 26, 0.4);
  --line: rgba(36, 31, 26, 0.12);
  --accent: #a8553a;
  --accent-deep: #8d4630;
  --accent-soft: rgba(168, 85, 58, 0.14);
  --cream: #fdf8ef;

  /* 播放列表组件读取的主题变量（浅色播放页口径） */
  --mp-fg: var(--ink);
  --mp-fg-soft: var(--ink-2);
  --mp-line: var(--line);
  --mp-panel-solid: #f6f1e8;
  --mp-accent: var(--accent);
  --mp-accent-soft: var(--accent-soft);

  position: relative;
  height: 92vh;
  aspect-ratio: 9 / 16;
  max-width: calc(100vw - 32px);
  border-radius: 20px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.5);
  box-shadow: 0 28px 70px rgba(0, 0, 0, 0.55);
  background: #efe9df;
  animation: mp-fadein 0.18s ease;
}
@keyframes mp-fadein {
  from { opacity: 0; transform: scale(0.985); }
  to { opacity: 1; transform: none; }
}
.mp-bg {
  position: absolute; inset: -36px;
  background-size: cover; background-position: center;
  filter: blur(46px) saturate(1.15) brightness(1.08);
  transform: scale(1.1);
}
.mp-bg.solid { filter: none; transform: none; }
/* 米白薄纱：把任意封面的底色都收拢成同一种「浅色磨砂」 */
.mp-veil {
  position: absolute; inset: 0;
  background:
    radial-gradient(120% 62% at 50% 0%, rgba(255, 255, 255, 0.68), rgba(255, 255, 255, 0.18) 62%, rgba(255, 255, 255, 0.34) 100%),
    linear-gradient(180deg, rgba(250, 246, 239, 0.5) 0%, rgba(250, 246, 239, 0.22) 42%, rgba(250, 246, 239, 0.62) 100%);
  box-shadow: inset 0 0 90px rgba(120, 92, 66, 0.16);
  pointer-events: none;
}
.mp-content {
  position: relative; z-index: 1;
  height: 100%;
  border-radius: inherit;
  overflow: hidden;
  display: flex; flex-direction: column;
  color: var(--ink);
}

/* ---- 顶栏 ---- */
.mp-head {
  display: flex; align-items: center; gap: 2px;
  padding: 14px 12px 2px;
  flex: none;
}
.mp-album {
  min-width: 0; max-width: 62%;
  font-size: 12px; letter-spacing: 0.02em; color: var(--ink-3);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mp-head-spacer { flex: 1; }
.mp-hbtn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; border-radius: 50%;
  background: transparent; border: none; color: var(--ink-2);
  cursor: pointer; transition: background 0.16s ease, color 0.16s ease, transform 0.16s ease;
}
.mp-hbtn:hover { background: rgba(255, 255, 255, 0.6); color: var(--ink); transform: scale(1.06); }

/* ---- 封面 + 曲目信息 ---- */
.mp-stage {
  flex: 1; min-height: 0;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 20px;
  padding: 8px 16px 0;
}
.mp-cover-wrap {
  width: min(72%, 300px); aspect-ratio: 1 / 1;
  border-radius: 22px; overflow: hidden; flex: none;
  box-shadow: 0 24px 48px rgba(82, 56, 36, 0.3), 0 0 0 1px rgba(255, 255, 255, 0.35) inset;
}
.mp-cover { width: 100%; height: 100%; object-fit: cover; display: block; }
.mp-cover-ph {
  display: flex; align-items: center; justify-content: center;
  font-size: 60px; color: rgba(0, 0, 0, 0.28);
}
.mp-meta { width: 100%; text-align: center; }
.mp-artist {
  font-size: 12.5px; color: var(--ink-2); letter-spacing: 0.03em;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mp-title {
  margin-top: 6px; font-size: 22px; font-weight: 800; line-height: 1.3; letter-spacing: -0.01em;
  color: var(--ink); word-break: break-word;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}

/* ---- 动态波浪进度 ---- */
.mp-progress { flex: none; padding: 0 22px; }
.mp-wave { position: relative; height: 58px; margin-top: 10px; }
.mp-wave-layer {
  position: absolute; inset: 0;
  display: flex; align-items: center; gap: 2px;
}
.mp-wave-layer.played { will-change: clip-path; }
.wbar {
  flex: 1 1 0; min-width: 2px;
  display: flex; align-items: center; justify-content: center;
  transition: height 0.45s ease;
}
.wbar-i {
  display: block; width: 100%; height: 100%;
  border-radius: 2px;
  background: rgba(36, 31, 26, 0.17);
  transform-origin: center;
  animation: mp-wave-breathe 2.2s ease-in-out infinite;
}
.mp-wave-layer.played .wbar-i { background: var(--ink); }
.mp-wave.paused .wbar-i { animation-play-state: paused; }
@keyframes mp-wave-breathe {
  0%, 100% { transform: scaleY(0.58); }
  50% { transform: scaleY(1); }
}
/* 透明原生 range 盖在波形上：拖动/键盘都走浏览器原生行为 */
.mp-wave-input {
  position: absolute; inset: -8px 0; z-index: 2;
  width: 100%; height: calc(100% + 16px);
  margin: 0; opacity: 0; cursor: pointer; accent-color: var(--accent);
}
.mp-wave:focus-within {
  outline: 2px solid rgba(168, 85, 58, 0.55);
  outline-offset: 6px; border-radius: 8px;
}
.mp-times {
  display: flex; justify-content: space-between; align-items: center;
  margin-top: 4px;
  font-size: 11.5px; color: var(--ink-2); font-family: var(--mono);
}
.mp-sleep-note {
  display: flex; align-items: center; justify-content: center; gap: 4px;
  margin-top: 6px; font-size: 11px; color: var(--accent);
}

.mp-note { flex: none; margin: 6px 22px 0; text-align: center; font-size: 11.5px; line-height: 1.5; }
.mp-note.err { color: #b3402f; }
.mp-note.loading { color: var(--ink-2); }

/* ---- 上一曲 / 播放暂停 / 下一曲 + 有机底衬 ---- */
.mp-deck { position: relative; flex: none; margin-top: auto; padding: 10px 18px 0; }
.mp-deck-art {
  position: absolute; left: 0; right: 0; bottom: -8px;
  width: 100%; height: 136px;
  pointer-events: none; overflow: visible;
}
.art-shelf { fill: rgba(255, 252, 246, 0.72); }
.art-cloud { fill: rgba(255, 253, 248, 0.92); }
.art-glow { fill: rgba(168, 85, 58, 0.2); filter: blur(10px); }
.mp-transport {
  position: relative; z-index: 1;
  display: flex; align-items: center; justify-content: center;
  gap: clamp(26px, 7vw, 42px);
}
.mp-tbtn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 50px; height: 50px; border-radius: 50%;
  background: transparent; border: none; color: var(--ink);
  cursor: pointer;
  transition: transform 0.18s ease, background 0.18s ease, box-shadow 0.18s ease;
}
.mp-tbtn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.62);
  transform: translateY(-2px) scale(1.07);
  box-shadow: 0 10px 20px rgba(90, 65, 45, 0.14);
}
.mp-tbtn:disabled { opacity: 0.26; cursor: default; }
.mp-tbtn.play {
  width: 76px; height: 76px;
  background: var(--accent); color: var(--cream);
  box-shadow: 0 16px 34px rgba(140, 65, 35, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.32);
}
.mp-tbtn.play:hover { background: var(--accent-deep); transform: translateY(-3px) scale(1.05); }

/* ---- 底部 dock ---- */
.mp-dock {
  position: relative; flex: none;
  display: flex; align-items: center; gap: 2px;
  margin: 8px 14px 16px; padding: 7px;
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.46);
  border: 1px solid rgba(255, 255, 255, 0.68);
  box-shadow: 0 14px 28px rgba(92, 66, 44, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.7);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}
.mp-tool {
  flex: 1 1 0; min-width: 0; height: 48px;
  display: inline-flex; align-items: center; justify-content: center;
  background: transparent; border: none; border-radius: 13px;
  color: var(--ink-2); cursor: pointer;
  font-family: var(--font);
  transition: transform 0.18s ease, background 0.18s ease, color 0.18s ease, box-shadow 0.18s ease;
}
.mp-tool:hover {
  background: rgba(255, 255, 255, 0.9);
  color: var(--ink);
  transform: translateY(-4px) scale(1.1);
  box-shadow: 0 9px 18px rgba(92, 66, 44, 0.16);
}
.mp-tool:active { transform: translateY(-1px) scale(1.02); }
.mp-tool.on { color: var(--accent); background: var(--accent-soft); }
.mp-heart.on svg { fill: currentColor; }
.mp-speed { gap: 4px; }
.mp-rate { font-family: var(--mono); font-size: 11.5px; font-weight: 700; letter-spacing: -0.02em; }
.mp-tool-slot { position: relative; flex: 1 1 0; min-width: 0; display: flex; }
.mp-tool-slot .mp-tool { flex: 1; }

.mp-vol-pop {
  position: absolute; right: -2px; bottom: calc(100% + 12px); z-index: 9;
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  padding: 12px 9px 10px;
  border-radius: 15px;
  background: rgba(252, 249, 243, 0.98);
  border: 1px solid rgba(255, 255, 255, 0.8);
  box-shadow: 0 18px 38px rgba(60, 40, 25, 0.24);
}
.mp-vol-val { font-family: var(--mono); font-size: 11px; color: var(--ink-2); }
.mp-vol-slot { position: relative; width: 34px; height: 112px; }
.mp-vol-range {
  position: absolute; left: 50%; top: 50%;
  width: 112px; height: 26px; margin: 0;
  transform: translate(-50%, -50%) rotate(-90deg);
  accent-color: var(--accent); cursor: pointer;
}

/* ---- 定时菜单 ---- */
.mp-sleep-pop {
  position: absolute; left: 14px; right: 14px; bottom: 84px; z-index: 9;
  background: rgba(250, 246, 239, 0.98);
  border: 1px solid var(--line);
  border-radius: 14px; padding: 12px;
  box-shadow: 0 18px 40px rgba(60, 40, 25, 0.22);
  color: var(--ink);
}
.mp-sleep-pop .hd { font-size: 11px; color: var(--ink-2); margin: 2px 0 6px; }
.mp-sleep-pop .opts { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.mp-opt {
  background: rgba(255, 255, 255, 0.72); border: 1px solid var(--line);
  color: var(--ink); border-radius: 9px; cursor: pointer; font-size: 12px;
  padding: 5px 10px; font-family: var(--font);
}
.mp-opt:hover { border-color: var(--accent); color: var(--accent); }
.mp-opt.wide { width: 100%; margin-top: 2px; }

.mp-fade-enter-active, .mp-fade-leave-active { transition: opacity 0.14s ease, transform 0.14s ease; }
.mp-fade-enter-from, .mp-fade-leave-to { opacity: 0; transform: translateY(4px); }

/* ============================================================
   小窗 / 条：旧版 Legado 音乐浮窗（暗色气泡，随界面主题变量）
   ============================================================ */
.mp-float {
  position: fixed; right: 18px; bottom: 18px;
  transition: transform 0.18s ease;
  touch-action: none;
}
.mp-float.dragging { cursor: grabbing; user-select: none; }
.mp-float.dragging .mp-ibtn { cursor: grabbing; }
/* 贴边隐藏：只留 16px 在视窗内，鼠标移上去自动滑出 */
.mp-float.dock-left { transform: translateX(calc(-100% + 16px)); }
.mp-float.dock-right { transform: translateX(calc(100% - 16px)); }
.mp-float.dock-left:hover,
.mp-float.dock-right:hover { transform: translateX(0); }

.mp-bar {
  display: flex; align-items: center; gap: 7px;
  background: var(--bg-1); border: 1px solid var(--border-strong);
  border-radius: 999px; padding: 5px 9px 5px 7px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
  max-width: min(78vw, 470px);
}
.mp-grip { color: var(--faint); font-size: 13px; cursor: grab; flex: none; padding: 0 1px; user-select: none; }
.mp-bar-cover { width: 27px; height: 27px; border-radius: 50%; object-fit: cover; flex: none; background: var(--bg-3); }
.mp-bar-cover.ph { display: flex; align-items: center; justify-content: center; font-size: 13px; color: rgba(0, 0, 0, 0.35); }
.mp-bar-txt {
  min-width: 0; flex: 1; font-size: 12px; color: var(--text-0);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

.mp-card {
  width: 340px; max-width: calc(100vw - 36px);
  background: var(--bg-1); border: 1px solid var(--border-strong);
  border-radius: 14px; box-shadow: 0 14px 40px rgba(0, 0, 0, 0.5);
  padding: 10px 12px 12px;
  color: var(--text-0);
}
.mp-card-head { display: flex; align-items: center; gap: 3px; margin-bottom: 9px; }
.mp-card-title {
  flex: 1; min-width: 0; font-size: 12.5px; font-weight: 600; color: var(--text-0);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mp-card-main { display: flex; gap: 10px; }
.mp-card-cover { width: 66px; height: 66px; border-radius: 9px; object-fit: cover; flex: none; background: var(--bg-3); }
.mp-card-cover.ph { display: flex; align-items: center; justify-content: center; font-size: 26px; color: var(--muted); }
.mp-card-info { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; }
.mp-card-info .cur-t {
  font-size: 13px; color: var(--text-0);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mp-card-info .cur-s {
  font-size: 11px; color: var(--muted); margin-bottom: 4px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mp-card-range { width: 100%; margin: 0; accent-color: var(--brand); cursor: pointer; }
.mp-card-time { display: flex; justify-content: space-between; font-size: 10.5px; color: var(--faint); font-family: var(--mono); }
.mp-card-ctrl { display: flex; align-items: center; gap: 4px; margin-top: 9px; }
.mp-card-pos { font-size: 11px; color: var(--faint); margin-left: auto; font-family: var(--mono); }
.mp-card-opt { display: flex; gap: 10px; align-items: center; margin-top: 8px; flex-wrap: wrap; }
.mp-card-lab { font-size: 11px; color: var(--muted); display: flex; align-items: center; gap: 4px; }
.mp-card-vol { width: 68px; accent-color: var(--brand); }
.mp-card-sel {
  background: var(--bg-2); color: var(--text-1); border: 1px solid var(--border);
  border-radius: 6px; font-size: 11px; padding: 2px 4px; font-family: var(--font);
}
.mp-card-sleep {
  display: flex; align-items: center; gap: 4px;
  font-size: 11px; color: var(--warning, #e6a23c); margin-top: 6px;
}
.mp-card-err { font-size: 11.5px; color: var(--red, #ff5470); margin-top: 8px; line-height: 1.5; }
.mp-card-hint { font-size: 11.5px; color: var(--muted); margin-top: 8px; }

.mp-ibtn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; flex: none;
  background: transparent; border: 1px solid transparent; border-radius: 8px;
  color: var(--text-1); cursor: pointer; padding: 0;
  font-family: var(--font); line-height: 1;
}
.mp-ibtn:hover:not(:disabled) { background: var(--bg-3); color: var(--text-0); }
.mp-ibtn:disabled { opacity: 0.35; cursor: default; }
.mp-ibtn.on { background: var(--brand-soft); color: #fff; }
.mp-ibtn.big {
  width: 38px; height: 38px; border-radius: 50%;
  background: var(--brand-soft); border-color: var(--brand); color: #fff;
}

/* ---- 矮屏收敛（播放页内容不放不下时优先缩封面与控件） ---- */
@media (max-height: 820px) {
  .mp-cover-wrap { width: min(62%, 232px); }
  .mp-wave { height: 50px; }
  .mp-title { font-size: 20px; }
  .mp-tbtn.play { width: 68px; height: 68px; }
  .mp-tool { height: 44px; }
  .mp-stage { gap: 16px; }
}
@media (max-height: 700px) {
  .mp-cover-wrap { width: min(50%, 172px); }
  .mp-wave { height: 40px; }
  .mp-deck { padding-top: 6px; }
  .mp-tbtn.play { width: 60px; height: 60px; }
  .mp-tbtn { width: 44px; height: 44px; }
  .mp-dock { margin-bottom: 12px; }
}
@media (max-width: 520px) {
  .mp-mask { padding: 2vh 8px; }
  .mp-panel { height: 96vh; max-width: calc(100vw - 16px); }
}
</style>
