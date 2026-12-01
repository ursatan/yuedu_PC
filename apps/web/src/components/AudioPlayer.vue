<script setup lang="ts">
/**
 * AudioPlayer —— **音乐播放器浮层**（所有音乐源共用，`#893m`）。
 *
 * ## 谁在用
 *  · **Legado 音频类书源**（`bookSourceType=1`）：阅读浮层点目录 → `audio.playBook(...)`；
 *  · **TVBox 音乐源**（如「🎵┃库库┃音乐」）：影视详情浮层点歌曲 → `audio.playBook({resolve:'play'})`。
 *
 * ## 三态（用户 2026-12-01 要求）
 *  · **标准态**：居中的大浮层，高度与视频播放浮层一致（92vh），宽高比 **9:16**；
 *    主体背景 = 封面 + 高斯模糊，封面加载失败用马卡龙系纯色；
 *  · **小窗态** / **条形态**：浮动在页面上，可拖动、拖到左右边缘自动贴边隐藏
 *    （与旧版音频浮窗一致）。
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

const a = useAudioStore();
const reader = useReaderStore();

/* ---------------- 封面 / 背景 ---------------- */

/**
 * 马卡龙系纯色（封面加载失败时的兜底）。
 * 取「低饱和 + 高明度」的一组，保证白字/深色控件都读得清。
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
  random: { icon: '🔀', label: '随机播放' },
  loop: { icon: '🔁', label: '列表循环' },
  one: { icon: '🔂', label: '单曲循环' },
  order: { icon: '➡', label: '顺序播放（播完停止）' },
};
const repeatMeta = computed(() => REPEAT_META[a.repeatMode]);

const prevDisabled = computed(() => !a.hasPrev && a.repeatMode !== 'loop' && a.repeatMode !== 'random');
const nextDisabled = computed(() => !a.hasNext && a.repeatMode !== 'loop' && a.repeatMode !== 'random');

/* ---------------- 进度 ---------------- */

const dragPos = ref<number | null>(null);
const shownPos = computed(() => (dragPos.value ?? a.position));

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

const sleepOpen = ref(false);
const SLEEP_MINUTES = [15, 30, 60, 90];
const SLEEP_TRACKS = [3, 5, 10];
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

/* ---------------- 收藏 / 播放列表 ---------------- */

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

/** 离线缓存只对 Legado 音频源（`content` 解析）有意义，TVBox 音乐源不显示这些入口 */
const offlineEnabled = computed(() => a.book?.resolveMode !== 'play');
const dlActive = computed(
  () => Object.values(a.downloadJobs).filter((j) => j.status === 'queued' || j.status === 'running').length,
);
const dlDone = computed(() => a.tracks.filter((t) => a.isCachedTrack(t)).length);
const dlPending = computed(() => a.tracks.length - dlDone.value);
const rows = computed(() =>
  a.tracks.map((t, i) => {
    const job = a.jobOf(t);
    const cached = a.isCachedTrack(t);
    const active = a.isActiveJob(job);
    const pct = a.downloadPct(job);
    let label = '';
    let tone = '';
    let title = '';
    if (offlineEnabled.value) {
      if (cached) {
        label = '已缓存';
        tone = 'ok';
        title = '已在本机（重新下载会跳过）';
      } else if (job) {
        if (job.status === 'queued') {
          label = '排队中';
          tone = 'run';
        } else if (job.status === 'running') {
          label = pct >= 0 ? `${pct}%` : '下载中';
          tone = 'run';
          title = job.totalBytes > 0 ? `${fmtBytes(job.bytes)} / ${fmtBytes(job.totalBytes)}` : '源未提供文件大小';
        } else if (job.status === 'done') {
          label = '已缓存';
          tone = 'ok';
        } else if (job.status === 'unsupported') {
          label = '流式不支持';
          tone = 'warn';
          title = '流式源不支持离线（m3u8 需要后续 HLS 打包）';
        } else if (job.status === 'error') {
          label = '失败';
          tone = 'bad';
          title = a.explainJobError(job);
        } else {
          label = '已取消';
          tone = 'warn';
        }
      }
    }
    return { t, i, job, cached, active, label, tone, title };
  }),
);
function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
// 打开播放列表时补拉一次服务端任务（关掉界面再打开，也能看到「还在下/已下完/失败原因」）
watch(
  () => a.listOpen,
  (v) => {
    if (v && offlineEnabled.value) void a.refreshDownloadJobs();
  },
);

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
  if (t?.closest('button, input, select, a, .mp-list')) return;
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

onMounted(() => window.addEventListener('resize', clampToViewport));
onBeforeUnmount(() => {
  window.removeEventListener('resize', clampToViewport);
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
// 拖动态 / 切形态时清理临时浮层与拖动位置
watch(() => a.viewMode, () => {
  live.value = null;
  sleepOpen.value = false;
});
</script>

<template>
  <div v-if="a.visible" class="mp-root">
    <!-- ============ 标准态：9:16 大浮层 ============ -->
    <div v-if="a.viewMode === 'standard'" class="mp-mask">
      <div class="mp-panel">
        <div class="mp-bg" :class="{ solid: useSolidBg }" :style="bgStyle"></div>
        <div class="mp-tint"></div>

        <div class="mp-content">
          <header class="mp-head">
            <div class="mp-album" :title="a.book?.title">{{ a.book?.title }}</div>
            <span style="flex: 1"></span>
            <button class="mp-hbtn" title="切换为小窗" @click="a.setViewMode('mini')">小窗</button>
            <button class="mp-hbtn" title="切换为条形态" @click="a.setViewMode('bar')">条</button>
            <button class="mp-hbtn close" title="关闭（停止播放）" @click="a.close()">✕</button>
          </header>

          <div class="mp-body">
            <div class="mp-cover-wrap">
              <img
                v-if="coverSrc && !coverBroken" class="mp-cover" :src="coverSrc" alt=""
                @error="coverBroken = true"
              />
              <div v-else class="mp-cover mp-cover-ph" :style="{ background: fallbackColor }">♪</div>
            </div>

            <div class="mp-artist" :title="artist">{{ artist }}</div>
            <div class="mp-title" :title="songTitle">{{ songTitle }}</div>

            <input
              class="mp-range" type="range" min="0" :max="a.duration || 0" step="0.5"
              :value="shownPos" aria-label="播放进度"
              @input="onSeekInput" @change="onSeekCommit"
            />
            <div class="mp-times">
              <span>{{ fmt(shownPos) }}</span>
              <span>{{ fmt(a.duration) }}</span>
            </div>

            <div v-if="a.err" class="mp-err">{{ a.err }}</div>
            <div v-else-if="a.loading" class="mp-hint">解析媒体地址中…</div>

            <div class="mp-ctrl">
              <button class="mp-btn" :disabled="prevDisabled" title="上一首" @click="a.prev()">⏮</button>
              <button class="mp-btn mp-play" :title="a.playing ? '暂停' : '播放'" @click="a.toggle()">
                {{ a.playing ? '⏸' : '▶' }}
              </button>
              <button class="mp-btn" :disabled="nextDisabled" title="下一首" @click="a.next()">⏭</button>
            </div>

            <div class="mp-vol">
              <span class="mp-vol-ico">🔊</span>
              <input
                type="range" min="0" max="1" step="0.05" :value="a.volume" aria-label="音量"
                @input="a.setVolume(Number(($event.target as HTMLInputElement).value))"
              />
            </div>

            <div class="mp-tools">
              <button class="mp-tool" :title="`播放模式：${repeatMeta.label}（点击切换）`" @click="a.cycleRepeat()">
                {{ repeatMeta.icon }}
              </button>
              <button
                class="mp-tool" :class="{ on: inShelf }"
                :title="inShelf ? '取消收藏' : '收藏到书架'" @click="toggleFav()"
              >{{ inShelf ? '♥' : '♡' }}</button>
              <button
                class="mp-tool" :class="{ on: a.listOpen }"
                :title="a.listOpen ? '收起播放列表' : '播放列表'" @click="a.listOpen = !a.listOpen"
              >☰</button>
              <button class="mp-tool rate" :title="`倍速 ${a.rate}×（点击切换）`" @click="cycleRate()">
                {{ a.rate }}×
              </button>
              <button
                class="mp-tool" :class="{ on: !!(a.sleepEndAt || a.sleepTracks) }"
                title="定时关闭" @click="sleepOpen = !sleepOpen"
              >⏰</button>
            </div>
            <div v-if="sleepLabel" class="mp-sleep">⏰ {{ sleepLabel }}</div>

            <!-- 定时关闭菜单 -->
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
          </div>

          <!-- 播放列表（盖在面板内，不挤压主界面） -->
          <transition name="mp-slide">
            <div v-if="a.listOpen" class="mp-list">
              <div class="mp-list-head">
                <span>播放列表（{{ a.index + 1 }}/{{ a.tracks.length }}）</span>
                <span style="flex: 1"></span>
                <button class="mp-hbtn" title="关闭列表" @click="a.listOpen = false">✕</button>
              </div>
              <div v-if="offlineEnabled" class="mp-list-bar">
                <span class="bar-t">
                  离线到本机
                  <template v-if="dlDone">· 已缓存 {{ dlDone }}/{{ a.tracks.length }}</template>
                </span>
                <span v-if="dlActive" class="bar-s">下载中 {{ dlActive }}</span>
                <button
                  v-if="a.batchRunning || dlActive" class="mp-li-btn wide"
                  title="取消排队中/下载中的离线任务" @click.stop="a.cancelAllDownloads()"
                >{{ a.batchRunning ? '取消整本' : '全部取消' }}</button>
                <button
                  v-else class="mp-li-btn wide" :disabled="dlPending <= 0"
                  :title="dlPending <= 0 ? '本节目录已全部缓存' : '把未缓存的章节加入离线队列（跳过已缓存）'"
                  @click.stop="a.downloadAll()"
                >⬇ 整本未缓存</button>
              </div>
              <div class="mp-list-body">
                <div
                  v-for="r in rows" :key="r.i" class="mp-li" :class="{ on: r.i === a.index }"
                  :data-tip="r.t.title" @click="a.playAt(r.i)"
                >
                  <span class="li-i">{{ r.i + 1 }}</span>
                  <span class="li-t">{{ r.t.title }}</span>
                  <span class="li-r">
                    <span v-if="r.label" class="li-tag" :class="r.tone" :title="r.title">{{ r.label }}</span>
                    <button
                      v-if="r.active" class="mp-li-btn" title="取消这一章的离线"
                      @click.stop="a.cancelDownload(r.t)"
                    >✕</button>
                    <button
                      v-else-if="offlineEnabled && !r.cached && (!r.job || r.job.status === 'error' || r.job.status === 'cancelled')"
                      class="mp-li-btn" :title="r.job ? `重试离线（${r.title || '上次失败'}）` : '离线到本机'"
                      @click.stop="a.downloadTrack(r.i)"
                    >⬇</button>
                  </span>
                </div>
              </div>
            </div>
          </transition>
        </div>
      </div>
    </div>

    <!-- ============ 小窗态 / 条形态：可拖动、贴边隐藏 ============ -->
    <div
      v-else
      ref="floatEl"
      class="mp-float"
      :class="[a.viewMode, { dragging, 'dock-left': a.edgeDock === 'left', 'dock-right': a.edgeDock === 'right' }]"
      :style="{ ...posStyle, ...layerStyle }"
      title="拖动可移动位置；拖到左右边缘会自动贴边隐藏"
      @pointerdown="dragStart"
      @pointermove="dragMove"
      @pointerup="dragEnd"
      @pointercancel="dragEnd"
    >
      <!-- 条形态 -->
      <div v-if="a.viewMode === 'bar'" class="mp-bar">
        <span class="mp-grip" title="按住拖动">⠿</span>
        <img
          v-if="coverSrc && !coverBroken" class="mp-bar-cover" :src="coverSrc" alt=""
          @error="coverBroken = true"
        />
        <div v-else class="mp-bar-cover ph" :style="{ background: fallbackColor }">♪</div>
        <div class="mp-bar-txt" :title="songTitle">{{ songTitle }}</div>
        <button class="mp-ibtn" :title="a.playing ? '暂停' : '播放'" @click="a.toggle()">
          {{ a.playing ? '⏸' : '▶' }}
        </button>
        <button class="mp-ibtn" title="切到小窗" @click="a.setViewMode('mini')">▢</button>
        <button class="mp-ibtn" title="展开标准态" @click="a.setViewMode('standard')">⤢</button>
        <button class="mp-ibtn" :class="{ on: a.onTop }" :title="a.onTop ? '取消置顶' : '置顶显示'" @click="a.setOnTop(!a.onTop)">📌</button>
        <button class="mp-ibtn" title="关闭（停止播放）" @click="a.close()">✕</button>
      </div>

      <!-- 小窗态 -->
      <div v-else class="mp-mini">
        <img
          v-if="coverSrc && !coverBroken" class="mp-mini-cover" :src="coverSrc" alt=""
          @error="coverBroken = true"
        />
        <div v-else class="mp-mini-cover ph" :style="{ background: fallbackColor }">♪</div>
        <div class="mp-mini-txt">
          <div class="t" :title="songTitle">{{ songTitle }}</div>
          <div class="s" :title="artist">{{ artist }}</div>
        </div>
        <button class="mp-ibtn" :title="a.playing ? '暂停' : '播放'" @click="a.toggle()">
          {{ a.playing ? '⏸' : '▶' }}
        </button>
        <button class="mp-ibtn" title="切到条形态" @click="a.setViewMode('bar')">▬</button>
        <button class="mp-ibtn" title="展开标准态" @click="a.setViewMode('standard')">⤢</button>
        <button class="mp-ibtn" :class="{ on: a.onTop }" :title="a.onTop ? '取消置顶' : '置顶显示'" @click="a.setOnTop(!a.onTop)">📌</button>
        <button class="mp-ibtn" title="关闭（停止播放）" @click="a.close()">✕</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ================= 标准态 ================= */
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
 * 用户要求：**高度与视频播放浮层一致（92vh），宽度收窄为 9:16**。
 * 宽度由高度推导（92vh * 9/16），窄屏时用 max-width 收敛，面板仍保持竖向比例。
 */
.mp-panel {
  position: relative;
  height: 92vh;
  aspect-ratio: 9 / 16;
  max-width: calc(100vw - 32px);
  border-radius: 16px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.6);
  background: #14161d;
  animation: fadein 0.18s ease;
}
/* 背景：封面铺满 + 高斯模糊；失败时是马卡龙纯色 */
.mp-bg {
  position: absolute; inset: -28px;
  background-size: cover; background-position: center;
  filter: blur(42px) saturate(1.15);
  transform: scale(1.08);
}
.mp-bg.solid { filter: none; transform: none; }
.mp-tint {
  position: absolute; inset: 0;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.35) 0%, rgba(0, 0, 0, 0.18) 38%, rgba(0, 0, 0, 0.72) 100%);
}
.mp-content {
  position: relative; z-index: 1;
  height: 100%;
  display: flex; flex-direction: column;
  color: #fff;
}
.mp-head {
  display: flex; align-items: center; gap: 6px;
  padding: 10px 12px 6px;
  min-height: 42px;
}
.mp-album {
  min-width: 0; max-width: 55%;
  font-size: 12px; font-weight: 600; color: rgba(255, 255, 255, 0.78);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mp-hbtn {
  flex: none; background: rgba(255, 255, 255, 0.12); border: 1px solid rgba(255, 255, 255, 0.18);
  color: #fff; border-radius: 7px; cursor: pointer; font-size: 11.5px;
  padding: 3px 8px; font-family: var(--font); line-height: 1.4;
}
.mp-hbtn:hover { background: rgba(255, 255, 255, 0.22); }
.mp-hbtn.close { font-size: 13px; padding: 3px 7px; }

.mp-body {
  position: relative;
  flex: 1; min-height: 0;
  display: flex; flex-direction: column; align-items: stretch;
  padding: 4px 18px 14px;
  overflow: auto;
}
.mp-cover-wrap {
  width: 74%; max-width: 320px; aspect-ratio: 1 / 1;
  margin: 6px auto 14px;
  border-radius: 14px; overflow: hidden;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
  flex: none;
}
.mp-cover { width: 100%; height: 100%; object-fit: cover; display: block; }
.mp-cover-ph {
  display: flex; align-items: center; justify-content: center;
  font-size: 56px; color: rgba(0, 0, 0, 0.32);
}
.mp-artist {
  font-size: 13px; color: rgba(255, 255, 255, 0.72);
  text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mp-title {
  margin-top: 4px; font-size: 19px; font-weight: 700; line-height: 1.35;
  text-align: center; word-break: break-word;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.mp-range {
  width: 100%; margin: 16px 0 0; accent-color: #fff; cursor: pointer;
}
.mp-times {
  display: flex; justify-content: space-between; align-items: center;
  margin-top: 2px; font-size: 11px; color: rgba(255, 255, 255, 0.62);
  font-family: var(--mono);
}
.mp-err { font-size: 11.5px; color: #ffb4c0; line-height: 1.5; margin: 8px 0 0; text-align: center; }
.mp-hint { font-size: 11.5px; color: rgba(255, 255, 255, 0.7); margin: 8px 0 0; text-align: center; }

.mp-ctrl {
  display: flex; align-items: center; justify-content: center; gap: 26px;
  margin-top: 14px;
}
.mp-btn {
  background: transparent; border: 1px solid transparent; color: #fff;
  border-radius: 50%; cursor: pointer; font-size: 22px; line-height: 1;
  width: 46px; height: 46px; display: inline-flex; align-items: center; justify-content: center;
  font-family: var(--font);
}
.mp-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.14); }
.mp-btn:disabled { opacity: 0.35; cursor: default; }
.mp-btn.mp-play {
  width: 62px; height: 62px; font-size: 26px;
  background: #fff; color: #111;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
}
.mp-btn.mp-play:hover { background: #f2f2f2; }

.mp-vol { display: flex; align-items: center; gap: 8px; margin-top: 12px; padding: 0 6px; }
.mp-vol-ico { font-size: 12px; opacity: 0.7; }
.mp-vol input { flex: 1; accent-color: #fff; cursor: pointer; }

.mp-tools {
  display: flex; align-items: center; justify-content: space-between;
  margin-top: 12px; padding: 0 2px;
}
.mp-tool {
  background: transparent; border: 1px solid transparent; color: rgba(255, 255, 255, 0.86);
  border-radius: 8px; cursor: pointer; font-size: 16px; line-height: 1;
  min-width: 36px; height: 32px; padding: 0 6px;
  font-family: var(--font); display: inline-flex; align-items: center; justify-content: center;
}
.mp-tool:hover { background: rgba(255, 255, 255, 0.14); }
.mp-tool.on { color: #fff; background: rgba(255, 255, 255, 0.2); }
.mp-tool.rate { font-size: 12.5px; font-weight: 700; font-family: var(--mono); }
.mp-sleep { margin-top: 6px; text-align: center; font-size: 11px; color: rgba(255, 255, 255, 0.72); }

.mp-sleep-pop {
  position: absolute; left: 12px; right: 12px; bottom: 10px; z-index: 6;
  background: rgba(22, 24, 32, 0.98);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 12px; padding: 10px 12px 12px;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
}
.mp-sleep-pop .hd { font-size: 11px; color: rgba(255, 255, 255, 0.62); margin: 2px 0 6px; }
.mp-sleep-pop .opts { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.mp-opt {
  background: rgba(255, 255, 255, 0.1); border: 1px solid rgba(255, 255, 255, 0.16);
  color: #fff; border-radius: 8px; cursor: pointer; font-size: 12px;
  padding: 5px 10px; font-family: var(--font);
}
.mp-opt:hover { background: rgba(255, 255, 255, 0.2); }
.mp-opt.wide { width: 100%; margin-top: 2px; }

/* ================= 播放列表 ================= */
.mp-list {
  position: absolute; inset: 0; z-index: 5;
  display: flex; flex-direction: column;
  background: rgba(17, 19, 26, 0.97);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}
.mp-list-head {
  display: flex; align-items: center; gap: 8px;
  padding: 12px 12px 8px; border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  font-size: 12.5px; font-weight: 700; color: #fff;
}
.mp-list-bar {
  display: flex; align-items: center; gap: 8px;
  padding: 8px 12px; border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.mp-list-bar .bar-t { font-size: 11px; color: rgba(255, 255, 255, 0.66); }
.mp-list-bar .bar-s { font-size: 11px; color: #8ab4ff; }
.mp-list-body { position: relative; flex: 1; min-height: 0; overflow: auto; padding: 8px 8px 14px; }
.mp-li {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 8px; border-radius: 7px; cursor: pointer;
  font-size: 12px; color: rgba(255, 255, 255, 0.82);
}
.mp-li:hover { background: rgba(255, 255, 255, 0.1); color: #fff; }
.mp-li.on { background: rgba(79, 140, 255, 0.28); color: #fff; }
.li-i { min-width: 22px; font-family: var(--mono); font-size: 11px; color: rgba(255, 255, 255, 0.5); }
.li-t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.li-r { margin-left: auto; display: flex; align-items: center; gap: 4px; flex: none; }
.li-tag { font-size: 10.5px; font-family: var(--mono); white-space: nowrap; color: rgba(255, 255, 255, 0.55); }
.li-tag.ok { color: #6fd6a8; }
.li-tag.run { color: #8ab4ff; }
.li-tag.warn { color: #f1b14a; }
.li-tag.bad { color: #ff8f9d; cursor: help; }
.mp-li-btn {
  background: transparent; border: 1px solid rgba(255, 255, 255, 0.2);
  color: rgba(255, 255, 255, 0.82); border-radius: 6px; cursor: pointer;
  font-size: 11px; padding: 2px 6px; font-family: var(--font); line-height: 1.35; flex: none;
}
.mp-li-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.14); color: #fff; }
.mp-li-btn:disabled { opacity: 0.4; cursor: default; }
.mp-li-btn.wide { margin-left: auto; }
.mp-slide-enter-active, .mp-slide-leave-active { transition: transform 0.16s ease, opacity 0.16s ease; }
.mp-slide-enter-from, .mp-slide-leave-to { transform: translateY(12px); opacity: 0.4; }

/* ================= 小窗 / 条 ================= */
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
  max-width: min(78vw, 460px);
}
.mp-grip { color: var(--faint); font-size: 13px; cursor: grab; flex: none; padding: 0 1px; user-select: none; }
.mp-bar-cover { width: 26px; height: 26px; border-radius: 50%; object-fit: cover; flex: none; background: var(--bg-3); }
.mp-bar-cover.ph { display: flex; align-items: center; justify-content: center; font-size: 13px; color: rgba(0, 0, 0, 0.35); }
.mp-bar-txt {
  min-width: 0; flex: 1; font-size: 12px; color: var(--text-0);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

.mp-mini {
  display: flex; align-items: center; gap: 8px;
  background: var(--bg-1); border: 1px solid var(--border-strong);
  border-radius: 12px; padding: 8px 10px;
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.5);
  width: min(86vw, 360px);
}
.mp-mini-cover { width: 42px; height: 42px; border-radius: 8px; object-fit: cover; flex: none; background: var(--bg-3); }
.mp-mini-cover.ph { display: flex; align-items: center; justify-content: center; font-size: 18px; color: rgba(0, 0, 0, 0.35); }
.mp-mini-txt { flex: 1; min-width: 0; }
.mp-mini-txt .t { font-size: 12.5px; color: var(--text-0); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mp-mini-txt .s { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.mp-ibtn {
  background: transparent; border: 1px solid transparent; color: var(--text-1);
  border-radius: 7px; cursor: pointer; font-size: 13px; padding: 4px 6px;
  font-family: var(--font); line-height: 1; flex: none;
}
.mp-ibtn:hover { background: var(--bg-3); color: var(--text-0); }
.mp-ibtn.on { background: var(--brand-soft); color: #fff; }

@media (max-width: 520px) {
  .mp-mask { padding: 2vh 8px; }
  .mp-panel { height: 96vh; max-width: calc(100vw - 16px); }
  .mp-cover-wrap { width: 80%; }
  .mp-title { font-size: 17px; }
}
</style>
