<script setup lang="ts">
/**
 * `#914` 直播 / IPTV（第一个切片）—— 左右两栏：
 *  · 左栏：直播源切换 + 频道分组/频道列表（可搜索）；
 *  · 右栏：播放区（m3u8/mp4 统一交给 MediaPlayer，失败自动升级代理）。
 *
 * 数据来自 TVBox 配置的 `lives` 段：导入时服务端落盘（`/api/live/sources`），
 * 页面再按源抓取并解析 m3u/txt 清单（`/api/live/playlist/:id`）。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
/**
 * R99（O3）：下拉选择组件**只在本页用**（全仓只有这一个文件），所以不再走 `main.ts` 的全局
 * 注册表 —— 改成这里本地导入，rollup 会把它们（含 scrollbar/popper 等依赖）留在本页的
 * 异步 chunk 里，首屏的 vendor-element 不必再背这份字节。
 * ⚠️ 样式也要跟着本地引：全局那两条 style/css 已从 `main.ts` 删除。
 */
import { ElOption, ElSelect } from 'element-plus/es/components/select/index.mjs';
import 'element-plus/es/components/select/style/css';
import 'element-plus/es/components/option/style/css';
import MediaPlayer from '../components/MediaPlayer.vue';
import { imgSrc } from '../utils/img';
import {
  copyLiveSource,
  deleteLiveSource,
  deleteLiveSourceLocal,
  getLiveEpg,
  getLivePlaylist,
  getLiveSources,
  importLiveSource,
  saveLiveSourceLocal,
  updateLiveSource,
  type LiveChannelItem,
  type LiveEpgProgram,
  type LiveEpgSlot,
  type LiveGroupItem,
  type LivePlaylistResult,
  type LiveSourceItem,
} from '../api';
import { buildCatchupUrlDetailed, catchupDayCount } from '../utils/live-catchup';
import { toast } from '../toast';
import {
  buildTimelineTicks,
  epgDayLabel,
  epgDurationText,
  epgProgramStatus,
  epgStatusText,
  findTimelineProgram,
  type EpgProgramStatus,
  type TimelineViewSnapshot,
} from '../utils/live-timeline';
import {
  loadLiveFavorites, clearLiveFavorites,
  loadLiveLastSourceId,
  loadLiveLines,
  loadLiveMergeChannels,
  loadLiveTimeoutSec,
  liveChannelKey,
  saveLiveFavorites,
  saveLiveLastSourceId,
  saveLiveLines,
} from '../utils/live-prefs';

const router = useRouter();

const sources = ref<LiveSourceItem[]>([]);
const sourceId = ref('');
const playlist = ref<LivePlaylistResult | null>(null);
const loading = ref(false);
const refreshing = ref(false);
const err = ref('');
/** 直播源恢复/回退提示（记忆的源被删或加载失败时） */
const sourceNotice = ref('');
const filter = ref('');
const current = ref<LiveChannelItem | null>(null);
/** 当前播放线路下标（多线路频道：优先记忆线路，失败按顺序自动换线） */
const lineIdx = ref(0);
/** 本次起播已尝试过的线路（自动换线不重复试同一条，避免死循环） */
const lineTried = ref<Set<number>>(new Set());
/** 当前源的线路记忆：频道身份键 → 上次播放的线路 URL（按源隔离持久化） */
const lineMemory = ref<Record<string, string>>({});
/** 线路切换状态回报（失败自动切换 / 手动换线 / 超时 / 停更 / 记忆线路回退） */
const lineNotice = ref('');
/** `#933` 提示类型：失败=红、超时=橙、停更=琥珀、手动/记忆=灰，三种原因一眼可分 */
type LineNoticeKind = '' | 'info' | 'warn' | 'error' | 'stale';
const lineNoticeKind = ref<LineNoticeKind>('');
function setLineNotice(text: string, kind: Exclude<LineNoticeKind, ''> = 'info'): void {
  lineNotice.value = text;
  lineNoticeKind.value = text ? kind : '';
}
/** `#923` 左栏 tab：频道列表 / 收藏（收藏按直播源独立） */
const tab = ref<'list' | 'favorites'>('list');
/** 当前源的收藏键集合（`liveChannelKey`）；换源/刷新时重新读取 */
const favorites = ref<Set<string>>(new Set());
/** `#923` 分组手风琴：只展开一个；空串 = 全部折叠；搜索时临时全部展开 */
const openGroup = ref('');
/** `#923` 回看：当前播放的节目地址（空 = 正常直播） */
const replayUrl = ref('');
const replayLabel = ref('');
const replayOpen = ref(false);
const replayDate = ref('');
const replayNotice = ref('');
/** `#926` 回看提示所需：起止时间、标题与日期标签（明显提示 + 时间轴点击回看） */
const replayStart = ref(0);
const replayStop = ref(0);
const replayTitle = ref('');
const replayDayText = ref('');
/** 频道 key → 当前/下一档；EPG 不可用时保持为空，界面不显示任何节目 */
const epg = ref<Record<string, LiveEpgSlot>>({});
/** 最近一次 EPG 的状态提示：准确区分「获取失败 / 未匹配 / 未配置」 */
const epgNotice = ref('');
const epgLoading = ref(false);
/** 换源/刷新时递增，丢弃迟到的旧 EPG 响应 */
let epgSeq = 0;
/** `#914` 当前频道的整日节目时间轴（按 start 升序）；空 = 不展示 */
const timeline = ref<LiveEpgProgram[]>([]);
/** `#923` 回看弹层打开时是否正在拉节目单 */
const timelineLoading = ref(false);
const timelineEl = ref<HTMLElement | null>(null);
/** `#926` 时间轴选中态 / 自动跟随 / 悬停浮层 */
const selectedKey = ref('');
const followNow = ref(true);
let suppressScrollUntil = 0;
interface TimelineHover {
  p: LiveEpgProgram;
  status: EpgProgramStatus;
  left: number;
  top: number;
  above: boolean;
}
const hover = ref<TimelineHover | null>(null);
/** 当前时刻：驱动「正在播」高亮与进度条，30s 前进一次 */
const nowTs = ref(Date.now());
/** 换台时递增，丢弃迟到的旧时间轴响应 */
let timelineSeq = 0;
let nowTimer: ReturnType<typeof setInterval> | undefined;

function chKey(c: LiveChannelItem): string {
  return `${c.name}\u0000${c.url}`;
}

/** 频道的可用线路：`urls[]` 优先，旧数据只有 `url` 时兜底成单元素 */
function channelUrls(c: LiveChannelItem): string[] {
  const list = (c.urls?.length ? c.urls : [c.url]).map((u) => u.trim()).filter(Boolean);
  return [...new Set(list)];
}

function epgOf(c: LiveChannelItem): LiveEpgSlot | undefined {
  return epg.value[chKey(c)];
}

function hhmm(ts?: number): string {
  if (!ts) return '--:--';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const currentEpg = computed(() => (current.value ? epgOf(current.value) : undefined));

/** 某一档是否正在播出（start ≤ now < stop） */
function isNowProgram(p: LiveEpgProgram): boolean {
  return nowTs.value >= p.start && nowTs.value < p.stop;
}
/** 当前档已播百分比（横向时间轴里正在播那块的底部进度） */
function nowProgressPct(p: LiveEpgProgram): number {
  const span = p.stop - p.start;
  if (span <= 0) return 0;
  return Math.max(0, Math.min(100, ((nowTs.value - p.start) / span) * 100));
}

/**
 * `#924` 横向时间轴：横轴按分钟线性铺开，节目块宽度 = 时长 × 像素/分钟。
 * 只取「当前自然日」与节目单的交集，避免跨天节目把横轴拉成无限长；
 * 当前时刻指示线、正在播高亮都基于同一套坐标，滚动后仍然对齐。
 */
const TL_PX_PER_MIN = 2.2;
const TL_DAY_MS = 24 * 60 * 60 * 1000;
const timelineDayStart = computed(() => {
  const d = new Date(nowTs.value);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
});
const timelineDayEnd = computed(() => timelineDayStart.value + TL_DAY_MS);
const timelinePrograms = computed(() =>
  timeline.value.filter((p) => p.stop > timelineDayStart.value && p.start < timelineDayEnd.value),
);
function tlX(ts: number): number {
  return ((ts - timelineDayStart.value) / 60000) * TL_PX_PER_MIN;
}
/** 一整天宽度 + 右侧留白（最后一个 24:00 刻度不被裁掉） */
const timelineWidth = computed(() => tlX(timelineDayEnd.value) + 48);
interface TimelineBlockView {
  key: string;
  p: LiveEpgProgram;
  left: number;
  width: number;
  isNow: boolean;
  isPast: boolean;
  showTime: boolean;
  progress: number;
  status: EpgProgramStatus;
  duration: string;
}
const timelineBlocks = computed<TimelineBlockView[]>(() =>
  timelinePrograms.value.map((p, i) => {
    const start = Math.max(p.start, timelineDayStart.value);
    const stop = Math.min(p.stop, timelineDayEnd.value);
    const left = tlX(start);
    const width = Math.max(18, tlX(stop) - left);
    return {
      key: `${p.start}-${i}`,
      p,
      left,
      width,
      isNow: isNowProgram(p),
      isPast: p.stop <= nowTs.value,
      showTime: width >= 58,
      progress: nowProgressPct(p),
      status: epgProgramStatus(p.start, p.stop, nowTs.value),
      duration: epgDurationText(p.start, p.stop),
    };
  }),
);
/** `#926` 30 分钟主刻度 + 10 分钟次刻度（整点额外强调） */
const timelineTicks = computed(() => buildTimelineTicks(TL_PX_PER_MIN));
const selectedBlock = computed<TimelineBlockView | null>(
  () => timelineBlocks.value.find((b) => b.key === selectedKey.value) ?? null,
);
const nowInDay = computed(
  () => nowTs.value >= timelineDayStart.value && nowTs.value < timelineDayEnd.value,
);
const nowX = computed(() => tlX(nowTs.value));

function statusTextOf(status: EpgProgramStatus): string {
  return epgStatusText(status);
}
function durationOf(p: LiveEpgProgram): string {
  return epgDurationText(p.start, p.stop);
}

/**
 * `#926` 平滑滚动：统一夹在可滚动范围内，并在接下来 700ms 内忽略 scroll 事件，
 * 避免程序化滚动被误判成「用户手动拖拽」而暂停跟随。
 */
function scrollTimelineTo(left: number, smooth = true): void {
  const box = timelineEl.value;
  if (!box) return;
  const max = Math.max(0, box.scrollWidth - box.clientWidth);
  const target = Math.max(0, Math.min(max, left));
  suppressScrollUntil = Date.now() + 700;
  box.scrollTo({ left: target, behavior: smooth ? 'smooth' : 'auto' });
}
function scrollBlockToCenter(b: TimelineBlockView): void {
  const box = timelineEl.value;
  if (!box) return;
  scrollTimelineTo(b.left + b.width / 2 - box.clientWidth / 2);
}
function nowVisibleInViewport(): boolean {
  const box = timelineEl.value;
  if (!box || !nowInDay.value) return true;
  const margin = 24;
  return nowX.value >= box.scrollLeft + margin && nowX.value <= box.scrollLeft + box.clientWidth - margin;
}
/** 自动跟随：只在「现在」红线离开视口时校正，不打断用户查看其他时段 */
function keepNowVisible(): void {
  if (!followNow.value || nowVisibleInViewport()) return;
  scrollTimelineToNow(true);
}
function pauseFollow(): void {
  followNow.value = false;
}
function onTimelineScroll(): void {
  if (Date.now() < suppressScrollUntil) return;
  followNow.value = false;
}
function backToNow(): void {
  followNow.value = true;
  selectedKey.value = '';
  hover.value = null;
  scrollTimelineToNow(true);
}

/**
 * `#929` 时间轴当前对应的频道身份（`chKey`）。
 * 换线只换线路、不换频道：若因刷新等原因重拉同一频道的 EPG，
 * 要沿用重拉前的滚动位置 / 跟随状态 / 选中节目，而不是跳回「现在」。
 */
let timelineChannelKey = '';

/** 重拉前先拍快照（没有时间轴或还没渲染时不保留，直接按换台处理） */
function captureTimelineView(): TimelineViewSnapshot | null {
  const box = timelineEl.value;
  if (!box || !timeline.value.length) return null;
  const selected = selectedBlock.value;
  return {
    scrollLeft: box.scrollLeft,
    follow: followNow.value,
    selectedStart: selected?.p.start ?? 0,
    selectedTitle: selected?.p.title ?? '',
  };
}

/** 重拉完成后恢复快照：面板冗余状态一起还原，不打断用户查看的时段 */
function restoreTimelineView(keep: TimelineViewSnapshot): void {
  followNow.value = keep.follow;
  hover.value = null;
  const programs = timelineBlocks.value.map((b) => b.p);
  const kept = findTimelineProgram(programs, keep);
  selectedKey.value = kept ? (timelineBlocks.value.find((b) => b.p === kept)?.key ?? '') : '';
  if (keep.follow) {
    scrollTimelineToNow();
    return;
  }
  scrollTimelineTo(keep.scrollLeft, false);
}

/** 悬停浮层：用鼠标/块位置计算 fixed 坐标，不会被横向滚动容器裁掉 */
function showHover(e: MouseEvent, b: TimelineBlockView): void {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const width = 260;
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left + rect.width / 2 - width / 2));
  const above = rect.top > 150;
  hover.value = {
    p: b.p,
    status: b.status,
    left,
    top: above ? rect.top - 10 : rect.bottom + 10,
    above,
  };
}
function hideHover(): void {
  hover.value = null;
}

/**
 * 点击节目块：选中 + 平滑居中；**已结束**节目在有 catchup 时直接进入回看。
 *
 * 用 `Date.now()` 现场判断而不是 `nowTs`（30s 才刷新一次）：节目刚结束就点也不会
 * 因为时钟滞后被当成「正在播」而打不开回看入口。
 */
function selectTimelineBlock(b: TimelineBlockView): void {
  selectedKey.value = b.key;
  followNow.value = false;
  hover.value = null;
  scrollBlockToCenter(b);
  if (b.p.stop <= Date.now() && current.value?.catchup) {
    beginReplay(b.p, epgDayLabel(b.p.start, Date.now()));
  }
}

const source = computed(() => sources.value.find((s) => s.id === sourceId.value) ?? null);

/**
 * `#914` 频道台标：m3u 的 `tvg-logo`（频道级）优先，其次 TVBox `lives[].logo`（源级）。
 * 两者都没有（txt 清单常见）时由模板退回频道名首字，不渲染 `<img>`。
 */
function logoUrlOf(c: LiveChannelItem): string {
  return (c.logo || source.value?.logo || '').trim();
}
/** 已经加载失败的台标地址：同一张坏图只记一次，之后直接文字占位（不出现破图） */
const failedLogos = ref<Set<string>>(new Set());
/** 台标最终 `<img src>`：统一走既有图片代理（跨域/Referer/缓存都由 `/api/proxy` 处理） */
function logoSrcOf(c: LiveChannelItem): string {
  const raw = logoUrlOf(c);
  return raw ? imgSrc(raw, { ua: source.value?.ua || undefined }) : '';
}
function logoUsable(c: LiveChannelItem): boolean {
  const src = logoSrcOf(c);
  return !!src && !failedLogos.value.has(src);
}
function noteLogoError(c: LiveChannelItem): void {
  const src = logoSrcOf(c);
  if (src) failedLogos.value.add(src);
}
/** 文字占位取频道名首个字（按 code point，生僻字/emoji 不会被截成半个） */
function logoLetterOf(c: LiveChannelItem): string {
  return Array.from(c.name.trim())[0] ?? '?';
}

/**
 * `#914` EPG 地址有两个来源：`lives[].epg`（配置显式）与 m3u 清单头 `x-tvg-url`。
 * 页面统一用这个 computed 判断「有没有配置 EPG」，避免明明清单头带了节目单却提示没有。
 */
const epgUrl = computed(() => source.value?.epg || playlist.value?.epg || '');
/**
 * `#921`/`#924` 没有节目信息时的说明。服务端只查用户自己的 EPG，**没有内置兜底**；
 * 不可用原因由服务端区分「未添加 / 已添加但未启用 / 已启用但抓取失败」，
 * 这里不再用同一句兜底文案覆盖它。
 */
const epgMissingText = computed(() => {
  if (epgLoading.value) return '正在获取节目单…';
  if (epgNotice.value) return epgNotice.value;
  return '暂无当前节目信息';
});
const currentUrls = computed(() => (current.value ? channelUrls(current.value) : []));
/** 当前线路地址：`src` 只喂这一条，换线由下面的 `switchLine` 显式驱动 */
const currentUrl = computed(() => currentUrls.value[lineIdx.value] ?? '');

/**
 * `#923` 单线路起播/无数据超时（毫秒），0 = 关闭；默认 15 秒（设置 → 播放可改）。
 * 多线路频道到点仍未出画面或长时间没有数据时，自动切下一条线路。
 */
const lineTimeoutMs = ref(loadLiveTimeoutSec() * 1000);
let lineTimer: ReturnType<typeof setTimeout> | undefined;

function clearLineTimer(): void {
  if (lineTimer) clearTimeout(lineTimer);
  lineTimer = undefined;
}

function armLineTimer(): void {
  clearLineTimer();
  if (replayUrl.value) return;
  if (lineTimeoutMs.value <= 0 || !current.value || !currentUrl.value) return;
  if (currentUrls.value.length <= 1) return;
  lineTimer = setTimeout(() => {
    lineTimer = undefined;
    // 切成功才继续计时；全部线路都试过就停，避免无限循环
    if (autoSwitchLine('timeout')) armLineTimer();
  }, lineTimeoutMs.value);
}

/** 本次起播标记：起点线路，以及起点是否来自记忆（决定首次失败的回落方向） */
let lineStartIdx = 0;
let lineStartFromMemory = false;

/** 读取当前源下某频道的记忆线路下标；没有记忆或线路地址已不存在 → -1 */
function rememberedLineIndex(c: LiveChannelItem): number {
  const url = lineMemory.value[chKey(c)];
  if (!url) return -1;
  return channelUrls(c).indexOf(url);
}

/** 把「当前频道 → 当前线路」写回本机记忆（按源隔离） */
function persistCurrentLine(): void {
  const c = current.value;
  const url = currentUrl.value;
  if (!c || !url) return;
  const key = chKey(c);
  if (lineMemory.value[key] === url) return;
  const next = { ...lineMemory.value, [key]: url };
  lineMemory.value = next;
  saveLiveLines(sourceId.value, next);
}

function resetLineTried(at: number): void {
  lineTried.value = new Set([at]);
}

function loadLineMemoryFor(id: string): void {
  lineMemory.value = loadLiveLines(id);
}

/**
 * 手动换线：`dir = -1` 上一条 / `1` 下一条。
 * 首尾**禁用而不循环**（按钮同步 `:disabled`），避免用户点了「上一条」却跳到末条。
 */
function switchLine(dir: -1 | 1): void {
  const total = currentUrls.value.length;
  if (!current.value || total <= 1) return;
  const next = lineIdx.value + dir;
  if (next < 0 || next >= total) {
    setLineNotice(
      next < 0 ? `已是第一条线路（1/${total}）` : `已是最后一条线路（${total}/${total}）`,
      'info',
    );
    return;
  }
  lineIdx.value = next;
  resetLineTried(next);
  lineStartFromMemory = false;
  persistCurrentLine();
  setLineNotice(`已切换到线路（${next + 1}/${total}）`, 'info');
}

/**
 * 自动换线：`error` 播放失败 / `timeout` 起播超时或无数据 / `stale` 清单停更。
 *
 * 起播线来自记忆且不是第一条时，**第一次失败先回退到第一条**（用户要求：
 * 记忆线路失效不要卡死）；之后按顺序找本次还没试过的线路，全部试完才报失败。
 * `#933` 三种原因用不同文案与颜色，用户能分清「线路挂了 / 网慢超时 / 清单没更新」。
 */
function autoSwitchLine(reason: 'error' | 'timeout' | 'stale'): boolean {
  const total = currentUrls.value.length;
  if (!current.value || total <= 1) return false;
  const from = lineIdx.value;
  let next = -1;
  if (lineStartFromMemory && from === lineStartIdx && from !== 0 && !lineTried.value.has(0)) {
    lineStartFromMemory = false;
    next = 0;
  }
  if (next < 0) {
    for (let step = 1; step < total; step += 1) {
      const idx = (from + step) % total;
      if (!lineTried.value.has(idx)) {
        next = idx;
        break;
      }
    }
  }
  if (next < 0) {
    if (reason === 'stale') {
      setLineNotice(`全部 ${total} 条线路清单均已停止更新，可能是失效直播`, 'stale');
    } else if (reason === 'timeout') {
      setLineNotice(`全部 ${total} 条线路均超时/无数据`, 'warn');
    } else {
      setLineNotice(`全部 ${total} 条线路均无法播放`, 'error');
    }
    return false;
  }
  const tried = new Set(lineTried.value);
  tried.add(next);
  lineTried.value = tried;
  lineIdx.value = next;
  persistCurrentLine();
  const timeoutSec = Math.max(1, Math.round(lineTimeoutMs.value / 1000));
  const label =
    reason === 'stale'
      ? '该线路清单已停止更新，可能是失效直播'
      : reason === 'timeout'
        ? `线路 ${timeoutSec}s 超时/无数据`
        : '线路播放失败';
  const kind: Exclude<LineNoticeKind, ''> = reason === 'stale' ? 'stale' : reason === 'timeout' ? 'warn' : 'error';
  setLineNotice(
    next === 0 && from !== 0
      ? `${label}，已回退到第一条线路（1/${total}）`
      : `${label}，已自动切换（${next + 1}/${total}）`,
    kind,
  );
  return true;
}

function onPlayerError(msg: string): void {
  clearLineTimer();
  // 回看地址是固定节目，不参与直播线路轮换
  if (replayUrl.value) {
    setLineNotice(msg, 'error');
    return;
  }
  // 多线路频道：统一由 autoSwitchLine 回报「已切换 / 全部失败」；单线路才直接显示播放器错误
  if (currentUrls.value.length > 1) {
    autoSwitchLine('error');
    return;
  }
  setLineNotice(msg, 'error');
}

/**
 * `#933` 清单停更：与「播放失败 / 超时」分开处理。
 * 多线路频道按既有机制切下一条；单线路只保留明确提示，不做无意义的循环。
 */
function onPlayerStale(msg: string): void {
  clearLineTimer();
  if (replayUrl.value) {
    setLineNotice(msg, 'stale');
    return;
  }
  if (currentUrls.value.length > 1) {
    autoSwitchLine('stale');
    return;
  }
  setLineNotice(msg, 'stale');
}

/** 真正开始出画面（MediaPlayer 的 started）后才停掉起播计时，并把可用线路记进记忆 */
function onPlayerStarted(): void {
  clearLineTimer();
  persistCurrentLine();
  armLineTimer();
}

/** 长时间无数据看门狗：每来一次进度就重新计时 */
function onPlayerProgress(): void {
  if (!replayUrl.value) armLineTimer();
}
/** 过滤后仍按原分组结构展示；搜索命中「分组名」时保留整组 */
const shownGroups = computed(() => {
  const groups = playlist.value?.groups ?? [];
  const kw = filter.value.trim().toLowerCase();
  if (!kw) return groups;
  const out: LiveGroupItem[] = [];
  for (const g of groups) {
    if (g.name.toLowerCase().includes(kw)) {
      out.push(g);
      continue;
    }
    const channels = g.channels.filter(
      (c) => c.name.toLowerCase().includes(kw) || c.url.toLowerCase().includes(kw),
    );
    if (channels.length) out.push({ name: g.name, channels });
  }
  return out;
});
/** 收藏 tab：按收藏顺序把键解析回当前清单里的频道（清单刷新后已消失的自动隐藏） */
/**
 * 收藏计数（用户 2026-12-06：计数只统计**该源当前清单里真实存在**的收藏）。
 * 旧实现用 `favorites.size` —— 源更新后频道 URL/名称变了，旧键匹配不上，
 * 于是出现「收藏 1 / 0 个收藏」的自相矛盾。
 */
const favoriteMatchedCount = computed(() => {
  const keys = new Set<string>();
  for (const g of playlist.value?.groups ?? []) for (const c of g.channels) keys.add(chKey(c));
  let n = 0;
  for (const k of favorites.value) if (keys.has(k)) n += 1;
  return n;
});

const favoriteChannels = computed(() => {
  const byKey = new Map<string, LiveChannelItem>();
  for (const g of playlist.value?.groups ?? []) {
    for (const c of g.channels) byKey.set(chKey(c), c);
  }
  const kw = filter.value.trim().toLowerCase();
  const out: LiveChannelItem[] = [];
  for (const key of favorites.value) {
    const c = byKey.get(key);
    if (!c) continue;
    if (kw && !c.name.toLowerCase().includes(kw) && !c.url.toLowerCase().includes(kw)) continue;
    out.push(c);
  }
  return out;
});
/** 左栏实际渲染的组：收藏 tab 固定一个「收藏」组；列表 tab 按分组手风琴 */
const visibleGroups = computed<LiveGroupItem[]>(() => {
  if (tab.value === 'favorites') {
    return favoriteChannels.value.length ? [{ name: '收藏', channels: favoriteChannels.value }] : [];
  }
  return shownGroups.value;
});
const shownCount = computed(() => visibleGroups.value.reduce((n, g) => n + g.channels.length, 0));
const groupCount = computed(() => playlist.value?.groups.length ?? 0);

/** 分组是否展开：收藏 tab 恒展开；搜索时全部展开，便于跨组看命中 */
function isGroupOpen(g: LiveGroupItem): boolean {
  if (tab.value === 'favorites') return true;
  if (filter.value.trim()) return true;
  return openGroup.value === g.name;
}
function toggleGroup(g: LiveGroupItem): void {
  if (tab.value === 'favorites' || filter.value.trim()) return;
  openGroup.value = openGroup.value === g.name ? '' : g.name;
}
/** 新清单/换源后默认展开第一个分组（当前展开的组不存在时也回落到第一个） */
function ensureOpenGroup(groups: readonly LiveGroupItem[]): void {
  if (!groups.length) {
    openGroup.value = '';
    return;
  }
  if (!groups.some((g) => g.name === openGroup.value)) openGroup.value = groups[0]!.name;
}

/** 收藏操作（按源独立持久化） */
function isFavorite(c: LiveChannelItem): boolean {
  return favorites.value.has(liveChannelKey(c));
}
function toggleFavorite(c: LiveChannelItem): void {
  const key = liveChannelKey(c);
  const next = new Set(favorites.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  favorites.value = next;
  saveLiveFavorites(sourceId.value, next);
}
function loadFavoritesFor(id: string): void {
  favorites.value = new Set(loadLiveFavorites(id));
}

/** `#923` 回看的日期与节目；只有清单带 catchup 时才有值 */
const currentCatchup = computed(() => current.value?.catchup);
const replayDayCount = computed(() => catchupDayCount(currentCatchup.value));
const replayDates = computed(() => {
  if (!currentCatchup.value) return [];
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  const out: Array<{ value: string; label: string }> = [];
  for (let i = 0; i < replayDayCount.value; i += 1) {
    const d = new Date(base);
    d.setDate(d.getDate() - i);
    out.push({
      value: ymdOf(d.getTime()),
      label: i === 0 ? '今天' : i === 1 ? '昨天' : `${d.getMonth() + 1}月${d.getDate()}日`,
    });
  }
  return out;
});
/** 选中日期的节目（按本地自然日过滤；没有节目就如实显示空，不伪造） */
const replayDayPrograms = computed(() => {
  if (!replayDate.value) return [];
  const [y, m, d] = replayDate.value.split('-').map(Number);
  if (!y || !m || !d) return [];
  const start = new Date(y, m - 1, d).getTime();
  const end = start + 24 * 60 * 60 * 1000;
  return timeline.value.filter((p) => p.start < end && p.stop > start);
});
const replayDateLabel = computed(
  () => replayDates.value.find((d) => d.value === replayDate.value)?.label ?? replayDate.value,
);
/** 播放器实际地址：回看优先，否则当前直播线路 */
const activeUrl = computed(() => replayUrl.value || currentUrl.value);
const playFormat = computed(() => {
  const u = activeUrl.value;
  return /\.mp4(\?|#|$)/i.test(u) ? 'mp4' : 'm3u8';
});
/** `#926` 回看明显提示：今天只显示时段，其他日期带上「昨天 / M月D日」 */
const replayBannerText = computed(() => {
  if (!replayUrl.value || !replayStart.value) return '';
  const range = `${hhmm(replayStart.value)}–${hhmm(replayStop.value)}`;
  const day = replayDayText.value && replayDayText.value !== '今天' ? `${replayDayText.value} ` : '';
  return `正在回看 ${day}${range}`;
});

async function loadSources(): Promise<void> {
  try {
    sources.value = await getLiveSources();
    if (!sources.value.length) {
      sourceId.value = '';
      playlist.value = null;
      current.value = null;
      lineIdx.value = 0;
      lineTried.value = new Set([0]);
      lineStartIdx = 0;
      lineStartFromMemory = false;
      lineMemory.value = {};
      setLineNotice('');
      favorites.value = new Set();
      tab.value = 'list';
      openGroup.value = '';
      replayUrl.value = '';
      replayLabel.value = '';
      replayOpen.value = false;
      epgSeq += 1;
      epg.value = {};
      epgNotice.value = '';
      epgLoading.value = false;
      sourceNotice.value = '';
      saveLiveLastSourceId('');
      return;
    }
    // 当前选择仍存在就保持（刷新源列表不该跳回默认）；否则优先恢复上次选择的源
    const keep = sources.value.some((s) => s.id === sourceId.value);
    let restoredFromSaved = false;
    if (!keep) {
      const savedId = loadLiveLastSourceId();
      const remembered = savedId ? sources.value.find((s) => s.id === savedId) : undefined;
      if (remembered) {
        sourceId.value = remembered.id;
        restoredFromSaved = true;
        sourceNotice.value = '';
      } else {
        const first = sources.value[0]!;
        sourceId.value = first.id;
        sourceNotice.value = savedId
          ? `上次选择的直播源已不存在，已回退到「${first.name}」`
          : '';
      }
    }
    saveLiveLastSourceId(sourceId.value);
    loadFavoritesFor(sourceId.value);
    loadLineMemoryFor(sourceId.value);
    await loadPlaylist(false);
    // 记忆恢复的源本身失效（清单抓不到）：回退第一个可用源并提示，避免停在一个打不开的源
    if (restoredFromSaved && !playlist.value && err.value && sources.value.length > 1) {
      const bad = sources.value.find((s) => s.id === sourceId.value);
      const first = sources.value[0]!;
      if (first.id !== sourceId.value) {
        sourceId.value = first.id;
        saveLiveLastSourceId(first.id);
        sourceNotice.value = `直播源「${bad?.name ?? '上次选择'}」加载失败，已回退到「${first.name}」：${err.value}`;
        loadFavoritesFor(first.id);
        loadLineMemoryFor(first.id);
        await loadPlaylist(false);
      }
    }
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e);
  }
}

/**
 * 拉当前/下一档节目。节目单是**附加信息**：抓取超时、解析失败都不影响播放。
 * 没有显式 EPG 时服务端使用设置页启用的自定义源；这里只记录提示文案，不写入 `err`。
 */
async function loadEpg(): Promise<void> {
  const p = playlist.value;
  const id = sourceId.value;
  const seq = (epgSeq += 1);
  epg.value = {};
  epgNotice.value = '';
  epgLoading.value = false;
  if (!p || !id) return;
  const channels = p.groups.flatMap((g) => g.channels);
  if (!channels.length) return;
  epgLoading.value = true;
  try {
    const r = await getLiveEpg(
      id,
      channels.map((c) => ({ name: c.name, ...(c.tvgId ? { tvgId: c.tvgId } : {}) })),
      epgUrl.value || undefined,
    );
    // 请求期间换源/刷新过：旧响应直接丢掉
    if (seq !== epgSeq) return;
    if (!r.available || !r.items) {
      epgNotice.value = `暂无当前节目信息（${r.reason || '节目单获取失败'}）`;
      return;
    }
    const next: Record<string, LiveEpgSlot> = {};
    r.items.forEach((slot, i) => {
      const c = channels[i];
      if (c && slot) next[chKey(c)] = slot;
    });
    epg.value = next;
    if (!Object.keys(next).length) {
      const where = r.mode === 'custom'
        ? '自定义节目单'
        : r.mode === 'configured'
          ? '直播源节目单'
          : '节目单';
      epgNotice.value = `暂无当前节目信息（${where}已加载，但未匹配到本清单的频道；请检查频道的 tvg-id 或名称）`;
    }
  } catch (e) {
    if (seq !== epgSeq) return;
    epgNotice.value = `暂无当前节目信息（节目单获取失败：${e instanceof Error ? e.message : String(e)}）`;
  } finally {
    if (seq === epgSeq) epgLoading.value = false;
  }
}

/**
 * `#914` 拉当前频道的整日节目时间轴。只请求这一个频道（带 `schedule`），
 * 服务端节目单已缓存，开销很小；失败**静默**——时间轴是附加信息，绝不影响播放。
 */
async function loadTimeline(c: LiveChannelItem | null): Promise<void> {
  const seq = (timelineSeq += 1);
  const id = sourceId.value;
  const nextKey = c ? chKey(c) : '';
  /** `#929` 同一频道重拉（换线/刷新清单）保留视图；换台才清空并回到「现在」 */
  const keep = nextKey && nextKey === timelineChannelKey ? captureTimelineView() : null;
  timeline.value = [];
  timelineLoading.value = false;
  if (!keep) {
    selectedKey.value = '';
    hover.value = null;
    followNow.value = true;
  }
  if (!c || !id) {
    timelineChannelKey = '';
    return;
  }
  timelineChannelKey = nextKey;
  timelineLoading.value = true;
  try {
    const r = await getLiveEpg(
      id,
      [{ name: c.name, ...(c.tvgId ? { tvgId: c.tvgId } : {}) }],
      epgUrl.value || undefined,
      { schedule: true },
    );
    if (seq !== timelineSeq) return;
    const programs = r.available && r.items ? r.items[0]?.programs : undefined;
    if (!programs?.length) return;
    timeline.value = programs;
    await nextTick();
    if (seq !== timelineSeq) return;
    if (keep) restoreTimelineView(keep);
    else scrollTimelineToNow();
  } catch {
    // 节目单缺失/上游异常：静默降级，面板仍显示当前/下一档
  } finally {
    if (seq === timelineSeq) timelineLoading.value = false;
  }
}

/** 本地自然日 `YYYY-MM-DD`（回看日期键） */
function ymdOf(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 打开回看弹层：默认选今天，并确保当前频道的时间轴已加载 */
function openReplay(): void {
  if (!current.value?.catchup) return;
  replayOpen.value = true;
  replayNotice.value = '';
  replayDate.value = replayDates.value[0]?.value ?? '';
  if (!timeline.value.length && !timelineLoading.value) void loadTimeline(current.value);
}

/**
 * `#923`/`#926` 生成回看地址并交给播放器。时间轴点击与回看弹层共用；
 * `dayLabel` 决定提示里是否带「昨天 / M月D日」。
 */
function beginReplay(p: LiveEpgProgram, dayLabel: string): void {
  const c = current.value;
  const info = c?.catchup;
  if (!c || !info) return;
  const built = buildCatchupUrlDetailed(currentUrl.value || c.url, info, p.start, p.stop);
  if (!built.url) {
    // 具体到哪一段模板解析不了；回看弹层开着就显示在弹层里，时间轴点击则显示在播放区下方
    replayNotice.value = built.error ?? '该清单的回看模板无法生成播放地址';
    return;
  }
  const url = built.url;
  replayNotice.value = '';
  clearLineTimer();
  setLineNotice('');
  replayUrl.value = url;
  replayLabel.value = `${dayLabel} ${hhmm(p.start)}-${hhmm(p.stop)} ${p.title}`;
  replayDayText.value = dayLabel;
  replayStart.value = p.start;
  replayStop.value = p.stop;
  replayTitle.value = p.title;
  replayOpen.value = false;
}

/** 回看弹层里选节目：日期标签取当前选中的那天 */
function playReplay(p: LiveEpgProgram): void {
  beginReplay(p, replayDateLabel.value);
}

/** 从回看切回直播 */
function exitReplay(): void {
  replayUrl.value = '';
  replayLabel.value = '';
  replayDayText.value = '';
  replayStart.value = 0;
  replayStop.value = 0;
  replayTitle.value = '';
  selectedKey.value = '';
  if (current.value && currentUrl.value) armLineTimer();
}

/** 横向时间轴滚到「现在」附近（约视口 40% 处）；`smooth` 用于跟随校正 */
function scrollTimelineToNow(smooth = false): void {
  const box = timelineEl.value;
  if (!box) return;
  const target = nowInDay.value ? nowX.value - box.clientWidth * 0.4 : 0;
  scrollTimelineTo(target, smooth);
}

async function loadPlaylist(force: boolean): Promise<void> {
  const id = sourceId.value;
  if (!id) return;
  loading.value = true;
  refreshing.value = force;
  err.value = '';
  const wasLocalCopy = source.value?.localCopy === true;
  try {
    const r = await getLivePlaylist(id, force, loadLiveMergeChannels());
    playlist.value = r;
    // `#940` 服务端刷新会清掉本地副本：同步源状态，界面才能从「本地副本」切回「在线拉取」
    const idx = sources.value.findIndex((s) => s.id === r.source.id);
    if (idx >= 0) sources.value[idx] = r.source;
    if (force && wasLocalCopy && !r.source.localCopy) {
      toast('已清除本地副本，正在按在线地址重新拉取', 'info');
    }
    ensureOpenGroup(r.groups);
    // 换源/刷新后旧频道可能已不存在：仍按名字+地址重新定位，定位不到就清空
    const old = current.value;
    if (old) {
      const found = r.groups.flatMap((g) => g.channels).find((c) => c.url === old.url && c.name === old.name);
      current.value = found ?? null;
      // 新清单线路可能变少：把下标夹回有效范围，并重置本次已试线路
      if (current.value) {
        lineIdx.value = Math.min(lineIdx.value, Math.max(0, currentUrls.value.length - 1));
        resetLineTried(lineIdx.value);
      }
    }
    if (!current.value) {
      replayUrl.value = '';
      replayLabel.value = '';
      replayOpen.value = false;
    }
    void loadEpg();
  } catch (e) {
    playlist.value = null;
    current.value = null;
    lineIdx.value = 0;
    lineTried.value = new Set([0]);
    lineStartIdx = 0;
    lineStartFromMemory = false;
    setLineNotice('');
    openGroup.value = '';
    replayUrl.value = '';
    replayLabel.value = '';
    replayOpen.value = false;
    epgSeq += 1;
    epg.value = {};
    epgNotice.value = '';
    epgLoading.value = false;
    err.value = e instanceof Error ? e.message : String(e);
    // `#940` 刷新已清掉本地副本但回源失败：只同步源状态，避免界面仍显示「本地副本」
    if (wasLocalCopy) {
      void getLiveSources()
        .then((list) => { if (sourceId.value === id) sources.value = list; })
        .catch(() => { /* 源列表也拉不到时保持现状 */ });
    }
  } finally {
    loading.value = false;
    refreshing.value = false;
  }
}

function selectSource(id: string): void {
  if (!id || id === sourceId.value) return;
  sourceId.value = id;
  saveLiveLastSourceId(id);
  sourceNotice.value = '';
  current.value = null;
  lineIdx.value = 0;
  lineTried.value = new Set([0]);
  lineStartIdx = 0;
  lineStartFromMemory = false;
  setLineNotice('');
  filter.value = '';
  tab.value = 'list';
  openGroup.value = '';
  replayUrl.value = '';
  replayLabel.value = '';
  replayOpen.value = false;
  loadFavoritesFor(id);
  loadLineMemoryFor(id);
  void loadPlaylist(false);
}

function play(channel: LiveChannelItem): void {
  current.value = channel;
  const total = channelUrls(channel).length;
  const remembered = rememberedLineIndex(channel);
  const start = remembered >= 0 ? remembered : 0;
  lineIdx.value = start;
  lineStartIdx = start;
  lineStartFromMemory = remembered > 0;
  resetLineTried(start);
  setLineNotice(
    remembered > 0 && total > 1 ? `已按记忆从线路（${start + 1}/${total}）起播` : '',
    'info',
  );
  replayUrl.value = '';
  replayLabel.value = '';
  replayOpen.value = false;
  replayNotice.value = '';
}

async function removeSource(): Promise<void> {
  const s = source.value;
  if (!s) return;
  const local = s.kind === 'local';
  if (!window.confirm(
    `删除直播源「${s.name}」？\n\n${local
      ? '会删除服务端保存的这份本地清单副本，不影响你磁盘上的原文件。'
      : '只会移除本地的清单地址与快照，不影响上游站点。'}`,
  )) return;
  try {
    await deleteLiveSource(s.id);
    clearLiveFavorites(s.id); // 收藏随源删除（用户 2026-12-06）
    await loadSources();
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e);
  }
}

/* ------------------------------------------------------------------ *
 * `#920` 直播源导入 / 编辑 / 复制
 *  · 在线链接：可勾选「存本地」优先加载本地副本；「刷新列表」会清除本地副本并回源；
 *  · 本地文件：整份 txt / m3u 落成一条源，源下拉带「本地」标识；
 *  · 本地源与原在线源都支持编辑 / 复制 / 删除。
 * ------------------------------------------------------------------ */
const importOpen = ref(false);
const importMode = ref<'url' | 'file'>('url');
const importUrl = ref('');
const importName = ref('');
const importGroup = ref('');
const importFileName = ref('');
/** `#940` 在线链接导入时直接存本地副本（之后优先加载本地清单） */
const importLocalCopy = ref(false);
/** `#935` 原始文件字节（base64）：GBK / gzip 由服务端统一解码，避免浏览器按 UTF-8 解成乱码 */
const importFileB64 = ref('');
const importBusy = ref(false);
const importErr = ref('');
const importFileInput = ref<HTMLInputElement | null>(null);
/** `#940` 存本地 / 删除本地进行中 */
const localBusy = ref(false);

const editOpen = ref(false);
const editName = ref('');
const editUrl = ref('');
const editGroup = ref('');
const editUa = ref('');
const editEpg = ref('');
const editBusy = ref(false);
const editErr = ref('');

function openImport(mode: 'url' | 'file'): void {
  importMode.value = mode;
  importUrl.value = '';
  importName.value = '';
  importGroup.value = '';
  importFileName.value = '';
  importLocalCopy.value = false;
  importFileB64.value = '';
  importErr.value = '';
  importBusy.value = false;
  importOpen.value = true;
  if (mode === 'file') nextTick(() => importFileInput.value?.click());
}

function pickImportFile(): void {
  importFileInput.value?.click();
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = '';
  // 分块拼接，避免超长展开把调用栈撑爆
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(out);
}

async function onImportFileChange(e: Event): Promise<void> {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (f.size > 60 * 1024 * 1024) {
    importErr.value = `文件 ${(f.size / 1024 / 1024).toFixed(1)} MB 超过 60MB 上限`;
    return;
  }
  try {
    // `#935` 传原始字节而不是 `f.text()`：后者固定按 UTF-8 解，GBK / gzip 清单会乱码
    importFileB64.value = toBase64(await f.arrayBuffer());
    importFileName.value = f.name;
    if (!importName.value.trim()) {
      importName.value = f.name.replace(/\.gz$/i, '').replace(/\.[^.]+$/, '');
    }
    importErr.value = '';
  } catch (err2) {
    importErr.value = '读取文件失败：' + (err2 instanceof Error ? err2.message : String(err2));
  }
}

async function submitImport(): Promise<void> {
  importErr.value = '';
  if (importMode.value === 'url' && !/^https?:\/\//i.test(importUrl.value.trim())) {
    importErr.value = '请输入 http(s) 开头的直播清单地址';
    return;
  }
  if (importMode.value === 'file' && !importFileB64.value) {
    importErr.value = '请选择一个 .txt / .m3u / .m3u8 / .json / .gz 文件';
    return;
  }
  importBusy.value = true;
  try {
    const r = await importLiveSource({
      ...(importName.value.trim() ? { name: importName.value.trim() } : {}),
      ...(importGroup.value.trim() ? { group: importGroup.value.trim() } : {}),
      ...(importMode.value === 'url'
        ? { url: importUrl.value.trim(), ...(importLocalCopy.value ? { localCopy: true } : {}) }
        : { bytes: importFileB64.value, sourceName: importFileName.value }),
    });
    importOpen.value = false;
    // `#931` 只收 http(s) 是既有口径；如果清单里有 rtsp/rtmp 被跳过，要明确告诉用户
    // （否则「155 个频道只导入 7 个」看起来像解析 bug）。
    const skipped = r.playlist.skipped ?? 0;
    if (skipped > 0) {
      toast(
        `已导入 ${r.playlist.total} 个可播放频道；跳过 ${skipped} 个 RTSP/RTMP 等非 HTTP 频道（浏览器无法直接播放）`,
        'warn',
        9000,
      );
    }
    // 导入后立即切到新源（loadSources 会保留当前 id 并加载频道）
    sourceId.value = r.source.id;
    current.value = null;
    lineIdx.value = 0;
    lineTried.value = new Set([0]);
    lineStartIdx = 0;
    lineStartFromMemory = false;
    setLineNotice('');
    filter.value = '';
    await loadSources();
  } catch (e) {
    importErr.value = e instanceof Error ? e.message : String(e);
  } finally {
    importBusy.value = false;
  }
}

function openEdit(): void {
  const s = source.value;
  if (!s) return;
  editName.value = s.name;
  editUrl.value = s.url.startsWith('local:') ? '' : s.url;
  editGroup.value = s.group ?? '';
  editUa.value = s.ua ?? '';
  editEpg.value = s.epg ?? '';
  editErr.value = '';
  editBusy.value = false;
  editOpen.value = true;
}

async function saveEdit(): Promise<void> {
  const s = source.value;
  if (!s) return;
  editBusy.value = true;
  editErr.value = '';
  try {
    await updateLiveSource(s.id, {
      name: editName.value.trim() || s.name,
      ...(s.kind === 'local' ? {} : { url: editUrl.value.trim() }),
      group: editGroup.value.trim() || null,
      ua: editUa.value.trim() || null,
      epg: editEpg.value.trim() || null,
    });
    editOpen.value = false;
    await loadSources();
  } catch (e) {
    editErr.value = e instanceof Error ? e.message : String(e);
  } finally {
    editBusy.value = false;
  }
}

async function copySource(): Promise<void> {
  const s = source.value;
  if (!s) return;
  try {
    const rec = await copyLiveSource(s.id);
    sourceId.value = rec.id;
    saveLiveLastSourceId(rec.id);
    current.value = null;
    await loadSources();
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e);
  }
}

/** `#940` 本地副本保存时间：当年只显示月日，跨年带年份 */
function savedAtText(ts?: number): string {
  if (!ts) return '时间未知';
  const d = new Date(ts);
  const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.getFullYear() === new Date().getFullYear() ? `${md} ${hm}` : `${d.getFullYear()}-${md} ${hm}`;
}

/** `#940` 把当前在线源的清单存为本地副本，之后优先加载本地 */
async function storeLocalCopy(): Promise<void> {
  const s = source.value;
  if (!s || localBusy.value) return;
  localBusy.value = true;
  err.value = '';
  try {
    await saveLiveSourceLocal(s.id);
    toast('已存本地副本，之后优先加载本地清单', 'ok');
    await loadSources();
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e);
  } finally {
    localBusy.value = false;
  }
}

/** `#940` 删除本地副本（保留源），回到在线拉取 */
async function removeLocalCopy(): Promise<void> {
  const s = source.value;
  if (!s || localBusy.value) return;
  localBusy.value = true;
  err.value = '';
  try {
    await deleteLiveSourceLocal(s.id);
    toast('已删除本地副本，之后走在线拉取', 'ok');
    await loadSources();
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e);
  } finally {
    localBusy.value = false;
  }
}

/** 换台/刷新后重新拉当前频道的整日节目 */
watch(current, (c) => void loadTimeline(c));

/** 换线/换台后重新计时：真正出画面（started）后停，超时（启用时）自动切下一条 */
watch(currentUrl, () => {
  clearLineTimer();
  if (current.value && currentUrl.value && !replayUrl.value) armLineTimer();
});

/** 进入回看时停掉直播换线计时；退回直播时重新计时 */
watch(replayUrl, (url) => {
  clearLineTimer();
  if (!url && current.value && currentUrl.value) armLineTimer();
});

/** `#926` 智能跟随：当前时刻红线离开视口才校正；用户手动滚动后由 `followNow` 关闭 */
watch(nowTs, () => keepNowVisible());

onMounted(() => {
  nowTimer = setInterval(() => {
    nowTs.value = Date.now();
  }, 30_000);
  void loadSources();
});

onUnmounted(() => {
  if (nowTimer) clearInterval(nowTimer);
  clearLineTimer();
});
</script>

<template>
  <div class="live-wrap">
    <!-- 左栏：源 + 频道/分组 -->
    <aside class="live-side card">
      <div class="side-head">
        <div class="side-title">
          <b>直播</b>
          <span v-if="sources.length" class="side-count">{{ sources.length }} 个源</span>
        </div>
        <div class="side-actions">
          <button class="icon-btn" title="重新读取源列表" @click="loadSources">⟳</button>
          <button v-if="source" class="icon-btn" title="编辑当前直播源" @click="openEdit">✎</button>
          <button v-if="source" class="icon-btn" title="复制当前直播源" @click="copySource">⧉</button>
          <button v-if="source" class="icon-btn danger" title="删除当前直播源" @click="removeSource">✕</button>
        </div>
      </div>

      <!-- `#920` 标题与源下拉之间：直播源导入入口（在线链接 / 本地文件） -->
      <div class="side-import">
        <button class="import-btn" type="button" @click="openImport('url')">＋ 在线链接</button>
        <button class="import-btn" type="button" @click="openImport('file')">＋ 本地文件</button>
      </div>

      <el-select
        v-if="sources.length"
        :model-value="sourceId"
        class="source-select"
        placeholder="选择直播源"
        @change="selectSource"
      >
        <el-option v-for="s in sources" :key="s.id" :label="s.name" :value="s.id">
          <span class="opt-name">{{ s.name }}</span>
          <span v-if="s.kind === 'local'" class="opt-local">本地</span>
          <span v-else-if="s.localCopy" class="opt-local">本地副本</span>
        </el-option>
      </el-select>

      <!-- `#940` 当前源的加载方式：本地文件 / 本地副本（含保存时间）/ 在线拉取 -->
      <div v-if="source" class="source-mode">
        <template v-if="source.kind === 'local'">
          <span class="mode-pill local">本地文件</span>
        </template>
        <template v-else-if="source.localCopy">
          <span class="mode-pill local">本地副本</span>
          <span class="mode-time">保存于 {{ savedAtText(source.fetchedAt) }}</span>
          <button class="mode-btn" type="button" :disabled="localBusy" @click="removeLocalCopy">
            {{ localBusy ? '处理中…' : '删除本地' }}
          </button>
        </template>
        <template v-else>
          <span class="mode-pill online">在线拉取</span>
          <button class="mode-btn" type="button" :disabled="localBusy" @click="storeLocalCopy">
            {{ localBusy ? '处理中…' : '存本地' }}
          </button>
        </template>
      </div>

      <p v-if="sourceNotice" class="source-notice">{{ sourceNotice }}</p>

      <div class="side-tools">
        <el-input v-model="filter" placeholder="搜索频道 / 分组" clearable size="small" />
        <button
          class="refresh-btn"
          :disabled="!sourceId || loading || localBusy"
          :title="source?.localCopy ? '清除本地副本并按在线地址重新拉取' : '重新拉取频道列表'"
          @click="loadPlaylist(true)"
        >
          {{ refreshing ? '刷新中…' : '刷新列表' }}
        </button>
      </div>

      <!-- `#923` 频道列表 / 收藏（收藏按直播源独立保存） -->
      <div class="side-tabs">
        <button type="button" :class="{ on: tab === 'list' }" @click="tab = 'list'">列表</button>
        <button type="button" :class="{ on: tab === 'favorites' }" @click="tab = 'favorites'">
          收藏<span v-if="favoriteMatchedCount" class="tab-n">{{ favoriteMatchedCount }}</span>
        </button>
      </div>

      <div class="side-meta">
        <span v-if="tab === 'favorites'">{{ favoriteChannels.length }} 个收藏</span>
        <span v-else-if="playlist">{{ groupCount }} 个分组 · {{ playlist.total }} 个频道<template v-if="(playlist.skipped ?? 0) > 0"> · 跳过 {{ playlist.skipped }} 个非 HTTP</template></span>
        <span v-else-if="loading">读取频道清单…</span>
        <span v-else-if="source">等待读取</span>
      </div>

      <div class="group-list">
        <div v-if="err" class="side-err">
          <div>{{ err }}</div>
          <button class="link-btn" :disabled="loading" @click="loadPlaylist(true)">重试</button>
        </div>
        <template v-else-if="visibleGroups.length">
          <div v-for="g in visibleGroups" :key="(tab === 'favorites' ? 'fav:' : '') + g.name" class="group">
            <button
              type="button"
              class="group-head"
              :class="{ static: tab === 'favorites' }"
              :aria-expanded="isGroupOpen(g)"
              @click="toggleGroup(g)"
            >
              <span class="group-caret">{{ isGroupOpen(g) ? '▾' : '▸' }}</span>
              <span class="group-name" :title="g.name">{{ g.name }}</span>
              <span class="group-n">{{ g.channels.length }}</span>
            </button>
            <template v-if="isGroupOpen(g)">
              <button
                v-for="c in g.channels"
                :key="g.name + '|' + c.url"
                type="button"
                class="channel"
                :class="{ on: current && current.url === c.url && current.name === c.name }"
                :title="c.name"
                @click="play(c)"
              >
                <span class="ch-logo" aria-hidden="true">
                  <img
                    v-if="logoUsable(c)"
                    :src="logoSrcOf(c)"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    @error="noteLogoError(c)"
                  />
                  <span v-else class="ch-logo-text">{{ logoLetterOf(c) }}</span>
                </span>
                <span class="ch-body">
                  <span class="ch-name">{{ c.name }}</span>
                  <span v-if="epgOf(c)?.now" class="ch-now" :title="epgOf(c)?.now?.title">
                    {{ epgOf(c)?.now?.title }}
                  </span>
                </span>
                <button
                  class="ch-fav"
                  type="button"
                  :class="{ on: isFavorite(c) }"
                  :title="isFavorite(c) ? '取消收藏' : '收藏频道'"
                  @click.stop="toggleFavorite(c)"
                >
                  {{ isFavorite(c) ? '★' : '☆' }}
                </button>
                <span v-if="current && current.url === c.url && current.name === c.name" class="ch-playing">播放中</span>
              </button>
            </template>
          </div>
        </template>
        <div v-else-if="!loading && !sources.length" class="side-empty">
          <p>还没有直播源。</p>
          <p class="sub">导入含 <code>lives</code> 的 TVBox 配置后，这里会出现频道。</p>
          <button class="link-btn" @click="router.push('/source-mgr')">去源管理导入 →</button>
        </div>
        <div v-else-if="!loading && tab === 'favorites' && filter && !favoriteChannels.length" class="side-empty">
          <p>没有匹配「{{ filter }}」的收藏频道。</p>
        </div>
        <div v-else-if="!loading && tab === 'favorites'" class="side-empty">
          <p>还没有收藏频道。</p>
          <p class="sub">在「列表」里点亮频道右侧的星标即可收藏；收藏按直播源独立保存。</p>
        </div>
        <div v-else-if="!loading && filter && !shownCount" class="side-empty">
          <p>没有匹配「{{ filter }}」的频道。</p>
        </div>
        <div v-else-if="!loading" class="side-empty">
          <p>这个源没有解析出频道。</p>
          <p class="sub">可能是清单地址失效，或内容不是 m3u / txt 格式。</p>
        </div>
      </div>
    </aside>

    <!-- 右栏：播放区 + EPG 信息（当前节目标题 / 简介 / 下一档） -->
    <main class="live-main card">
      <template v-if="current">
        <div class="player-stage">
          <MediaPlayer
            :key="activeUrl"
            :src="activeUrl"
            :format="playFormat"
            :ua="current?.ua || source?.ua || undefined"
            live
            fit="width"
            prefer-proxy
            @started="onPlayerStarted"
            @progress="onPlayerProgress"
            @error="onPlayerError"
            @stale="onPlayerStale"
          />
        </div>

        <!-- `#926` 回看明显提示 + 回到直播（不覆盖播放区，位于播放器与 EPG 之间） -->
        <div v-if="replayUrl" class="replay-banner">
          <span class="rb-dot" aria-hidden="true"></span>
          <b class="rb-text">{{ replayBannerText }}</b>
          <span v-if="replayTitle" class="rb-title">· {{ replayTitle }}</span>
          <button class="rb-btn" type="button" @click="exitReplay">回到直播</button>
        </div>
        <!-- 时间轴点击生成失败：弹层没开时也要能看到具体原因 -->
        <p v-if="replayNotice && !replayOpen" class="replay-error">{{ replayNotice }}</p>

        <section class="epg-panel">
          <div class="epg-head">
            <span class="epg-logo" aria-hidden="true">
              <img
                v-if="logoUsable(current)"
                :src="logoSrcOf(current)"
                alt=""
                decoding="async"
                @error="noteLogoError(current)"
              />
              <span v-else class="epg-logo-text">{{ logoLetterOf(current) }}</span>
            </span>
            <span class="epg-ch" :title="current.name">{{ current.name }}</span>
            <span v-if="source" class="epg-source">{{ source.name }}</span>
            <span v-if="currentEpg?.now" class="epg-live">
              正在播出 · {{ hhmm(currentEpg.now.start) }} - {{ hhmm(currentEpg.now.stop) }}
            </span>
            <button
              v-if="currentCatchup"
              class="replay-btn"
              type="button"
              title="选择日期与节目回看"
              @click="openReplay"
            >
              回看
            </button>
            <span class="epg-tags">
              <span class="ph-tag">{{ playFormat.toUpperCase() }}</span>
              <span v-if="source?.group" class="ph-tag ghost">{{ source.group }}</span>
            </span>
          </div>
          <template v-if="currentEpg?.now">
            <h2 class="epg-now-title" :title="currentEpg.now.desc || currentEpg.now.title">
              {{ currentEpg.now.title }}
            </h2>
            <p v-if="currentEpg.now.desc" class="epg-now-desc">{{ currentEpg.now.desc }}</p>
          </template>
          <p v-else class="epg-now-desc muted">
            {{ epgMissingText }}
          </p>
          <div v-if="currentEpg?.next && !selectedBlock" class="epg-next">
            <span class="epg-next-arrow">▸</span>
            <span class="epg-next-label">下一档：</span>
            <b class="epg-next-title" :title="currentEpg.next.title">{{ currentEpg.next.title }}</b>
            <span class="epg-next-time">{{ hhmm(currentEpg.next.start) }} - {{ hhmm(currentEpg.next.stop) }}</span>
          </div>
          <!-- `#926` 选中节目详情：时间 / 时长 / 简介与分类（有才显示，不占位） -->
          <div v-if="selectedBlock" class="epg-selected">
            <div class="es-top">
              <span class="es-status" :class="selectedBlock.status">
                {{ statusTextOf(selectedBlock.status) }}
              </span>
              <b class="es-title" :title="selectedBlock.p.title">{{ selectedBlock.p.title }}</b>
              <button class="es-close" type="button" title="关闭节目详情" @click="selectedKey = ''">✕</button>
            </div>
            <div class="es-meta">
              <span class="es-time">{{ hhmm(selectedBlock.p.start) }} - {{ hhmm(selectedBlock.p.stop) }}</span>
              <span class="es-dur">{{ selectedBlock.duration }}</span>
              <span v-if="selectedBlock.p.category" class="es-cat">分类 · {{ selectedBlock.p.category }}</span>
            </div>
            <p v-if="selectedBlock.p.desc" class="es-desc">{{ selectedBlock.p.desc }}</p>
          </div>
          <!-- `#924`/`#926` 横向时间轴：30/10 分钟刻度、当前时刻线、选中/悬停/自动跟随 -->
          <div v-if="timelinePrograms.length" class="epg-timeline">
            <div class="tl-bar">
              <span class="tl-follow" :class="{ on: followNow }">
                {{ followNow ? '自动跟随当前时刻' : '已暂停跟随' }}
              </span>
              <button class="tl-now-btn" type="button" :class="{ on: followNow }" @click="backToNow">
                回到现在
              </button>
            </div>
            <div
              ref="timelineEl"
              class="tl-scroll"
              @scroll.passive="onTimelineScroll"
              @wheel.passive="pauseFollow"
              @pointerdown="pauseFollow"
              @touchstart.passive="pauseFollow"
            >
              <div class="tl-inner" :style="{ width: timelineWidth + 'px' }">
                <div class="tl-ruler" aria-hidden="true">
                  <span
                    v-for="t in timelineTicks"
                    :key="t.minute"
                    class="tl-tick"
                    :class="{ major: t.major, hour: t.hour }"
                    :style="{ left: t.left + 'px' }"
                  >
                    <span v-if="t.major" class="tl-tick-label">{{ t.label }}</span>
                  </span>
                </div>
                <div class="tl-track">
                  <button
                    v-for="b in timelineBlocks"
                    :key="b.key"
                    type="button"
                    class="tl-block"
                    :class="{ on: b.isNow, past: b.isPast, selected: selectedKey === b.key }"
                    :style="{ left: b.left + 'px', width: b.width + 'px' }"
                    @click="selectTimelineBlock(b)"
                    @keydown.enter="selectTimelineBlock(b)"
                    @mouseenter="showHover($event, b)"
                    @mouseleave="hideHover"
                  >
                    <span v-if="b.showTime" class="tl-b-time">{{ hhmm(b.p.start) }}</span>
                    <span class="tl-b-title">{{ b.p.title }}</span>
                    <i v-if="b.isNow" class="tl-b-progress" :style="{ width: b.progress + '%' }"></i>
                  </button>
                  <div
                    v-if="nowInDay"
                    class="tl-nowline"
                    :style="{ left: nowX + 'px' }"
                    :title="`现在 ${hhmm(nowTs)}`"
                  >
                    <span class="tl-nowlabel">现在 {{ hhmm(nowTs) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <div class="player-foot">
          <span class="url" :title="activeUrl">{{ activeUrl }}</span>
          <template v-if="replayUrl">
            <span class="replay-tag">回看</span>
            <span class="replay-label" :title="replayLabel">{{ replayLabel }}</span>
          </template>
          <template v-else>
            <span v-if="currentUrls.length > 1" class="line-state">
              线路 {{ lineIdx + 1 }}/{{ currentUrls.length }}
            </span>
            <template v-if="currentUrls.length > 1">
              <button
                class="line-btn"
                type="button"
                :disabled="lineIdx === 0"
                :title="lineIdx === 0 ? '已是第一条线路' : '切换到上一条线路'"
                @click="switchLine(-1)"
              >
                ‹ 上一线路
              </button>
              <button
                class="line-btn"
                type="button"
                :disabled="lineIdx >= currentUrls.length - 1"
                :title="
                  lineIdx >= currentUrls.length - 1
                    ? '已是最后一条线路'
                    : '切换到下一条线路'
                "
                @click="switchLine(1)"
              >
                下一线路 ›
              </button>
            </template>
          </template>
          <span
            v-if="lineNotice"
            class="line-notice"
            :class="lineNoticeKind ? `is-${lineNoticeKind}` : ''"
            :title="lineNotice"
          >{{ lineNotice }}</span>
        </div>
      </template>

      <div v-else class="main-empty">
        <div class="main-empty-icon">▷</div>
        <h2>{{ source ? '选择一个频道开始播放' : '直播' }}</h2>
        <p v-if="source">
          左栏列出「{{ source.name }}」的频道；点击频道即可在右侧播放。
        </p>
        <p v-else>
          导入 TVBox 配置的 <code>lives</code>，或用左栏「在线链接 / 本地文件」导入 txt、m3u 直播清单。
        </p>
        <div class="main-empty-actions">
          <button class="main-empty-btn" @click="openImport('url')">＋ 在线链接</button>
          <button class="main-empty-btn" @click="openImport('file')">＋ 本地文件</button>
          <button class="main-empty-btn" @click="router.push('/source-mgr')">去源管理导入 →</button>
        </div>
      </div>
    </main>

    <!-- `#920` 导入直播源：在线链接 / 本地 txt、m3u -->
    <div v-if="importOpen" class="lmask" @click.self="importOpen = false">
      <div class="lcard">
        <div class="lcard-head">
          <b>导入直播源</b>
          <button class="lclose" type="button" @click="importOpen = false">✕</button>
        </div>
        <div class="lcard-tabs">
          <button type="button" :class="{ on: importMode === 'url' }" @click="importMode = 'url'">在线链接</button>
          <button type="button" :class="{ on: importMode === 'file' }" @click="importMode = 'file'">本地文件</button>
        </div>

        <template v-if="importMode === 'url'">
          <label class="lfield">
            <span>清单地址</span>
            <input v-model="importUrl" placeholder="https://…/live.m3u 或 /channels.txt" @keyup.enter="submitImport" />
          </label>
          <label class="lcheck">
            <input v-model="importLocalCopy" type="checkbox" />
            <span>存本地（之后优先加载本地清单，不再每次回源）</span>
          </label>
          <p class="lhint">
            导入时会先抓取一次频道清单。不勾选则每次在线拉取；
            已存本地的源点「刷新列表」会清除本地副本，需重新点「存本地」。
          </p>
        </template>
        <template v-else>
          <button type="button" class="ldrop" @click="pickImportFile">
            <div class="ldrop-icon">⬆</div>
            <div>{{ importFileName || '选择 .txt / .m3u / .m3u8 / .json / .gz 文件' }}</div>
            <div class="lhint">整份清单会导入成一个直播源；GBK 与 gzip 压缩清单会自动识别。</div>
          </button>
          <input
            ref="importFileInput" type="file" accept=".txt,.m3u,.m3u8,.json,.gz"
            style="display: none" @change="onImportFileChange"
          />
        </template>

        <label class="lfield">
          <span>名称</span>
          <input v-model="importName" placeholder="可选：默认取文件名 / 地址" />
        </label>
        <label class="lfield">
          <span>分组</span>
          <input v-model="importGroup" placeholder="可选：例如 央视 / 地方" />
        </label>
        <p v-if="importErr" class="lerr">{{ importErr }}</p>
        <div class="lcard-foot">
          <button class="lbtn" type="button" @click="importOpen = false">取消</button>
          <button class="lbtn primary" type="button" :disabled="importBusy" @click="submitImport">
            {{ importBusy ? '导入中…' : '导入' }}
          </button>
        </div>
      </div>
    </div>

    <!-- `#920` 编辑直播源 -->
    <div v-if="editOpen && source" class="lmask" @click.self="editOpen = false">
      <div class="lcard">
        <div class="lcard-head">
          <b>编辑直播源</b>
          <button class="lclose" type="button" @click="editOpen = false">✕</button>
        </div>
        <label class="lfield">
          <span>名称</span>
          <input v-model="editName" />
        </label>
        <label v-if="source.kind !== 'local'" class="lfield">
          <span>清单地址</span>
          <input v-model="editUrl" placeholder="https://…" />
        </label>
        <p v-else class="lhint">本地文件：{{ source.sourceName || source.file || '—' }}</p>
        <label class="lfield">
          <span>分组</span>
          <input v-model="editGroup" placeholder="可选" />
        </label>
        <label class="lfield">
          <span>UA</span>
          <input v-model="editUa" placeholder="可选：抓取/播放时使用的 User-Agent" />
        </label>
        <label class="lfield">
          <span>EPG</span>
          <input v-model="editEpg" placeholder="可选：XMLTV 地址（.xml / .gz）；留空则用设置 → EPG 中启用的源" />
        </label>
        <p v-if="editErr" class="lerr">{{ editErr }}</p>
        <div class="lcard-foot">
          <button class="lbtn" type="button" @click="editOpen = false">取消</button>
          <button class="lbtn primary" type="button" :disabled="editBusy" @click="saveEdit">
            {{ editBusy ? '保存中…' : '保存' }}
          </button>
        </div>
      </div>
    </div>

    <!-- `#923` 回看：只有清单带 catchup/timeshift 时入口才出现 -->
    <div v-if="replayOpen && current" class="lmask" @click.self="replayOpen = false">
      <div class="lcard replay-card">
        <div class="lcard-head">
          <b>回看 · {{ current.name }}</b>
          <button class="lclose" type="button" @click="replayOpen = false">✕</button>
        </div>
        <div class="replay-dates">
          <button
            v-for="d in replayDates"
            :key="d.value"
            type="button"
            :class="{ on: replayDate === d.value }"
            @click="replayDate = d.value"
          >
            {{ d.label }}
          </button>
        </div>
        <p class="lhint">
          按清单提供的 catchup / timeshift 能力回看；节目单没有该日期时不会伪造节目。
        </p>
        <div class="replay-programs">
          <div v-if="timelineLoading" class="replay-empty">正在加载节目单…</div>
          <template v-else-if="replayDayPrograms.length">
            <button
              v-for="(p, i) in replayDayPrograms"
              :key="i"
              type="button"
              class="replay-item"
              @click="playReplay(p)"
            >
              <span class="rp-time">{{ hhmm(p.start) }} - {{ hhmm(p.stop) }}</span>
              <span class="rp-title" :title="p.desc || p.title">{{ p.title }}</span>
            </button>
          </template>
          <div v-else class="replay-empty">暂无该日节目单，无法选择节目回看。</div>
        </div>
        <p v-if="replayNotice" class="lerr">{{ replayNotice }}</p>
      </div>
    </div>

    <!-- `#926` 节目块悬停浮层：fixed 定位，不被横向滚动容器裁切 -->
    <div
      v-if="hover"
      class="tl-tip"
      :class="{ above: hover.above }"
      :style="{ left: hover.left + 'px', top: hover.top + 'px' }"
      role="tooltip"
    >
      <div class="tl-tip-head">
        <b class="tl-tip-title">{{ hover.p.title }}</b>
        <span class="tl-tip-status" :class="hover.status">{{ statusTextOf(hover.status) }}</span>
      </div>
      <div class="tl-tip-meta">
        <span>{{ hhmm(hover.p.start) }} - {{ hhmm(hover.p.stop) }}</span>
        <span class="tl-tip-dur">{{ durationOf(hover.p) }}</span>
      </div>
      <div v-if="hover.p.category" class="tl-tip-cat">分类 · {{ hover.p.category }}</div>
      <p v-if="hover.p.desc" class="tl-tip-desc">{{ hover.p.desc }}</p>
    </div>
  </div>
</template>

<style scoped>
/* 两栏锁一屏：只有左栏频道列表滚动，播放区不跟着动 */
.live-wrap {
  display: flex; gap: 14px;
  height: min(92vh, calc(100vh - 92px)); overflow: hidden;
}
/* 左栏宽度与「影视发现页」左栏对齐（DiscoverView `.disc-page` 245px） */
.live-side {
  width: 245px; flex: none; min-width: 0;
  display: flex; flex-direction: column;
  padding: 12px; overflow: hidden;
}
.side-head { display: flex; align-items: center; gap: 8px; padding: 2px 2px 10px; }
.side-title { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.side-title b { font-size: 15px; }
.side-count { font-size: 11px; color: var(--muted); }
.side-actions { margin-left: auto; display: flex; gap: 4px; }
.icon-btn {
  width: 26px; height: 26px; border-radius: 7px; cursor: pointer;
  border: 1px solid var(--line2); background: var(--bg-3); color: var(--fg-muted);
  font-size: 13px; line-height: 1;
}
.icon-btn:hover { color: var(--text-0); border-color: var(--brand); }
.icon-btn.danger:hover { color: var(--red); border-color: var(--red); }

/* `#920` 标题与源下拉之间的导入入口 */
.side-import { display: flex; gap: 6px; margin-bottom: 8px; }
.import-btn {
  flex: 1; min-width: 0; padding: 5px 6px; border-radius: 7px; cursor: pointer;
  border: 1px dashed var(--line2); background: transparent; color: var(--muted);
  font-size: 11.5px; font-family: var(--font); white-space: nowrap;
}
.import-btn:hover { color: var(--brand); border-color: var(--brand); background: var(--brand-soft); }
.source-select { width: 100%; margin-bottom: 8px; }
.opt-name { margin-right: 6px; }
.opt-local, .local-badge {
  font-size: 10.5px; padding: 1px 6px; border-radius: 999px;
  color: var(--brand); background: var(--brand-soft); border: 1px solid var(--acc-dim);
}
/* `#940` 当前源的加载方式（本地文件 / 本地副本 + 保存时间 / 在线拉取） */
.source-mode {
  display: flex; align-items: center; flex-wrap: wrap; gap: 5px;
  margin: -2px 2px 8px; font-size: 11px; color: var(--muted);
}
.mode-pill {
  padding: 1px 7px; border-radius: 999px; font-size: 10.5px;
  border: 1px solid var(--line2); background: var(--bg-3); color: var(--fg-muted);
}
.mode-pill.local { color: var(--brand); background: var(--brand-soft); border-color: var(--acc-dim); }
.mode-pill.online { color: var(--faint); }
.mode-time { font-family: var(--mono); font-size: 10.5px; color: var(--faint); }
.mode-btn {
  margin-left: auto; padding: 2px 8px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--line2); background: transparent; color: var(--muted);
  font-size: 10.5px; font-family: var(--font);
}
.mode-btn:hover:not(:disabled) { color: var(--brand); border-color: var(--brand); background: var(--brand-soft); }
.mode-btn:disabled { opacity: 0.55; cursor: default; }
.side-meta { display: flex; align-items: center; gap: 7px; }
.side-tools { display: flex; gap: 6px; }
.side-tools :deep(.el-input) { flex: 1; }
/* 上次直播源被删/失效时的回退提示（不挡操作，只解释为什么换了源） */
.source-notice {
  margin: 6px 2px 0; padding: 6px 8px; border-radius: 6px;
  font-size: 11.5px; line-height: 1.5; color: var(--amber, #b45309);
  background: rgba(180, 83, 9, 0.08); border: 1px solid rgba(180, 83, 9, 0.25);
}
/* `#923` 列表 / 收藏 tab */
.side-tabs { display: flex; gap: 2px; margin-top: 8px; border-bottom: 1px solid var(--line); }
.side-tabs button {
  flex: 1; padding: 6px 4px; border: none; background: transparent; cursor: pointer;
  color: var(--muted); font-size: 12px; font-family: var(--font);
  border-bottom: 2px solid transparent;
}
.side-tabs button.on { color: var(--text-0); border-bottom-color: var(--brand); font-weight: 600; }
.tab-n {
  margin-left: 4px; font-family: var(--mono); font-size: 10.5px; padding: 0 5px;
  border-radius: 999px; background: var(--bg-3); color: var(--fg-muted);
}
.refresh-btn {
  flex: none; padding: 0 10px; border-radius: 7px; cursor: pointer;
  border: 1px solid var(--line2); background: var(--bg-3); color: var(--text-1);
  font-size: 12px; font-family: var(--font);
}
.refresh-btn:hover:not(:disabled) { color: var(--brand); border-color: var(--brand); }
.refresh-btn:disabled { opacity: 0.55; cursor: default; }
.side-meta { padding: 7px 2px; font-size: 11px; color: var(--faint); }

.group-list {
  flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
  padding-right: 2px;
}
.group { margin-bottom: 6px; }
.group-head {
  position: sticky; top: 0; z-index: 1;
  display: flex; align-items: center; gap: 6px; width: 100%;
  padding: 6px 4px; background: var(--nav-bg); border: none; cursor: pointer;
  font-size: 11.5px; color: var(--fg-muted); letter-spacing: 0.5px; text-align: left;
  font-family: var(--font);
}
.group-head:hover { color: var(--text-1); }
.group-head.static { cursor: default; }
.group-caret { flex: none; width: 10px; font-size: 10.5px; color: var(--faint); }
.group-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.group-n {
  margin-left: auto; font-family: var(--mono); font-size: 10.5px;
  padding: 0 6px; border-radius: 999px; background: var(--bg-3); color: var(--fg-muted);
}
.channel {
  width: 100%; display: flex; align-items: center; gap: 6px;
  padding: 7px 9px; margin: 1px 0; border-radius: 7px;
  border: 1px solid transparent; background: transparent;
  color: var(--text-1); font-size: 12.5px; font-family: var(--font);
  cursor: pointer; text-align: left;
  /* R38 / P2-03：div(role=button) → <button>，复位默认外观（尺寸/配色/对齐沿用本类） */
  appearance: none;
}
.channel:hover { background: var(--bg-3); }
.channel.on { background: var(--brand-soft); border-color: var(--acc-dim); color: var(--brand); font-weight: 600; }
/* `#914` 频道台标：固定小方块；无图/加载失败时显示频道名首字（模板已切走 <img>，不会破图） */
.ch-logo {
  flex: none; width: 20px; height: 20px; border-radius: 4px;
  display: inline-flex; align-items: center; justify-content: center;
  overflow: hidden; background: var(--bg-3); border: 1px solid var(--line);
}
.ch-logo img { width: 100%; height: 100%; object-fit: contain; display: block; }
.ch-logo-text { font-size: 10.5px; font-weight: 600; line-height: 1; color: var(--muted); }
.channel.on .ch-logo { background: var(--bg-2); border-color: var(--acc-dim); }
.channel.on .ch-logo-text { color: var(--brand); }
.ch-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.ch-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ch-now {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 10.5px; font-weight: 400; color: var(--faint);
}
.channel.on .ch-now { color: var(--brand); opacity: 0.75; }
/* `#923` 收藏星标：独立按钮，不触发播放 */
.ch-fav {
  flex: none; border: none; background: none; cursor: pointer;
  color: var(--faint); font-size: 13px; line-height: 1; padding: 2px 3px;
}
.ch-fav:hover { color: var(--brand); }
.ch-fav.on { color: #f0a020; }
.ch-playing { margin-left: auto; flex: none; font-size: 10.5px; opacity: 0.8; }

.side-err { padding: 12px 6px; color: var(--red); font-size: 12px; line-height: 1.6; }
.side-empty { padding: 22px 8px; color: var(--muted); font-size: 12.5px; line-height: 1.7; text-align: center; }
.side-empty p { margin: 0 0 6px; }
.side-empty .sub { color: var(--faint); font-size: 11.5px; }
.side-empty code { font-family: var(--mono); font-size: 11px; }
.link-btn {
  border: none; background: none; color: var(--brand); cursor: pointer;
  font-size: 12px; font-family: var(--font); padding: 4px 2px;
}
.link-btn:hover { text-decoration: underline; }

.live-main {
  flex: 1; min-width: 0; display: flex; flex-direction: column;
  padding: 14px; overflow: hidden;
}
/* 直播画面：横向铺满整栏；高度由视频比例决定，但留给下方 EPG/时间轴足够空间 */
.player-stage {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  display: flex; align-items: center; justify-content: center;
  background: #000; border-radius: 10px; overflow: hidden;
}
.player-stage :deep(.mp-root) { max-width: 100%; max-height: 100%; flex: none; }
/* `#926` 回看状态条：明显提示 + 回到直播；夹在播放器与 EPG 之间，不遮挡画面 */
.replay-banner {
  flex: none; display: flex; align-items: center; gap: 8px;
  margin-top: 8px; padding: 7px 12px; border-radius: 8px;
  background: var(--brand-soft); border: 1px solid var(--acc-dim);
  color: var(--brand); font-size: 12px;
}
.rb-dot {
  flex: none; width: 7px; height: 7px; border-radius: 50%;
  background: var(--brand); box-shadow: 0 0 0 3px var(--brand-soft);
}
.rb-text { flex: none; }
.rb-title {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--text-1); font-weight: 400;
}
.rb-btn {
  margin-left: auto; flex: none; padding: 3px 10px; border-radius: 6px; cursor: pointer;
  font-size: 11.5px; font-family: var(--font); color: var(--on-brand);
  background: var(--brand); border: 1px solid var(--brand);
}
.rb-btn:hover { filter: brightness(1.08); }
/* 时间轴点击回看失败：弹层关闭时在播放区下方显示具体原因 */
.replay-error {
  flex: none; margin: 6px 0 0; padding: 6px 10px; border-radius: 6px;
  font-size: 11.5px; line-height: 1.5; color: var(--red);
  background: rgba(220, 38, 38, 0.08); border: 1px solid rgba(220, 38, 38, 0.25);
}
.player-foot {
  display: flex; align-items: center; gap: 12px; padding: 9px 2px 0;
  font-size: 11px; color: var(--faint); min-width: 0;
}
.player-foot .url { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.line-state { flex: none; color: var(--muted); }
.line-btn {
  flex: none; padding: 2px 8px; border-radius: 6px; cursor: pointer;
  font-size: 11px; color: var(--text); background: var(--bg-2); border: 1px solid var(--line);
}
.line-btn:hover:not(:disabled) { border-color: var(--brand); color: var(--brand); }
.line-btn:disabled { opacity: 0.45; cursor: default; }
.replay-tag {
  flex: none; font-size: 10.5px; padding: 1px 7px; border-radius: 999px;
  background: var(--brand-soft); color: var(--brand); border: 1px solid var(--acc-dim);
}
.replay-label {
  flex: none; max-width: 34%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--text-1);
}
.replay-btn {
  flex: none; padding: 2px 9px; border-radius: 6px; cursor: pointer;
  font-size: 11px; color: var(--brand); background: var(--brand-soft);
  border: 1px solid var(--acc-dim);
}
.replay-btn:hover { border-color: var(--brand); }
.line-notice {
  flex: none; max-width: 42%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--red);
}
/* `#933` 三种换线原因用颜色区分：失败=红 / 超时=橙 / 停更=琥珀 / 手动=灰 */
.line-notice.is-info { color: var(--muted); }
.line-notice.is-warn { color: var(--orange); }
.line-notice.is-stale { color: var(--warning); }
.line-notice.is-error { color: var(--red); }

/* EPG 信息面板（参考截图：频道行 + 「正在播出 · 时段」+ 大号节目标题 / 简介 + 下一档） */
/* EPG 信息面板：按内容占高（不参与压缩），剩余高度全部给播放区；
   时间轴有固定高度，窗口再宽也不会被播放区挤成一条缝 */
.epg-panel {
  flex: 0 0 auto; min-width: 0; margin-top: 12px; padding: 12px 14px;
  border-radius: 10px; background: var(--bg-2); border: 1px solid var(--line);
  display: flex; flex-direction: column; overflow: hidden;
}
.epg-head { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 12.5px; }
/* `#914` 播放区信息台标（与左栏同一套 src/占位逻辑） */
.epg-logo {
  flex: none; width: 30px; height: 30px; border-radius: 7px;
  display: inline-flex; align-items: center; justify-content: center;
  overflow: hidden; background: var(--bg-3); border: 1px solid var(--line);
}
.epg-logo img { width: 100%; height: 100%; object-fit: contain; display: block; }
.epg-logo-text { font-size: 15px; font-weight: 700; line-height: 1; color: var(--muted); }
.epg-ch {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-weight: 700; color: var(--text-0);
}
.epg-source { flex: none; font-size: 11px; color: var(--muted); }
.epg-live { flex: none; font-size: 11px; color: var(--muted); }
.epg-tags { margin-left: auto; display: flex; gap: 6px; flex: none; }
.ph-tag {
  font-size: 10.5px; padding: 2px 7px; border-radius: 999px;
  background: var(--brand-soft); color: var(--brand); border: 1px solid var(--acc-dim);
}
.ph-tag.ghost { background: var(--bg-3); color: var(--fg-muted); border-color: var(--line2); }
.epg-now-title {
  margin: 8px 0 2px; font-size: 19px; font-weight: 800; color: var(--text-0);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.epg-now-desc {
  margin: 0; font-size: 12px; line-height: 1.6; color: var(--muted);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.epg-now-desc.muted { color: var(--faint); }
.epg-next {
  display: flex; align-items: center; gap: 6px; min-width: 0;
  margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--line);
  font-size: 11.5px; color: var(--muted);
}
.epg-next-arrow { flex: none; color: var(--brand); }
.epg-next-label { flex: none; }
.epg-next-title {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-weight: 600; color: var(--text-1);
}
.epg-next-time { margin-left: auto; flex: none; font-family: var(--mono); font-size: 10.5px; color: var(--faint); }
/* `#926` 选中节目详情：时间/时长/简介/分类，有才显示；内容多时自身滚动 */
.epg-selected {
  flex: none; margin-top: 8px; padding: 8px 10px; border-radius: 8px;
  background: var(--bg-3); border: 1px solid var(--line);
  max-height: 112px; overflow-y: auto; overscroll-behavior: contain;
}
.es-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.es-status {
  flex: none; font-size: 10.5px; padding: 1px 7px; border-radius: 999px;
  border: 1px solid var(--line2); background: var(--bg-2); color: var(--fg-muted);
}
.es-status.now { color: var(--brand); background: var(--brand-soft); border-color: var(--acc-dim); }
.es-status.past { color: var(--faint); }
.es-title {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 13px; color: var(--text-0);
}
.es-close { width: var(--btn-h-3); height: var(--btn-h-3); padding: 0; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center;
  margin-left: auto; flex: none; border: none; background: none;
  color: var(--faint); cursor: pointer; font-size: 11px; padding: 2px 3px;
}
.es-close:hover { color: var(--text-1); }
.es-meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 3px; font-size: 11px; color: var(--muted); }
.es-time { font-family: var(--mono); }
.es-dur { color: var(--faint); }
.es-cat {
  padding: 0 6px; border-radius: 999px; background: var(--bg-2);
  border: 1px solid var(--line); color: var(--fg-muted);
}
.es-desc {
  margin: 5px 0 0; font-size: 11.5px; line-height: 1.55; color: var(--muted);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}

/* `#924` 横向节目时间轴：横轴铺开一整天，超出可左右滚动；固定高度，不被播放区压缩 */
.epg-timeline {
  margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--line);
  flex: none; display: flex; flex-direction: column;
}
.tl-scroll {
  flex: none; height: 96px; overflow-x: auto; overflow-y: hidden;
  overscroll-behavior-x: contain; padding: 0 0 4px;
  scrollbar-width: thin;
}
.tl-scroll::-webkit-scrollbar { height: 8px; }
.tl-scroll::-webkit-scrollbar-thumb { background: var(--line2); border-radius: 999px; }
.tl-scroll::-webkit-scrollbar-track { background: transparent; }
.tl-inner { position: relative; height: 100%; min-height: 86px; }
/* `#926` 工具栏：跟随状态 + 回到现在 */
.tl-bar { flex: none; display: flex; align-items: center; gap: 8px; padding: 0 2px 4px; }
.tl-follow { font-size: 11px; color: var(--faint); }
.tl-follow.on { color: var(--brand); }
.tl-now-btn {
  margin-left: auto; flex: none; padding: 2px 9px; border-radius: 6px; cursor: pointer;
  font-size: 11px; font-family: var(--font);
  color: var(--text-1); background: var(--bg-3); border: 1px solid var(--line2);
}
.tl-now-btn:hover { color: var(--brand); border-color: var(--brand); }
.tl-now-btn.on { color: var(--brand); background: var(--brand-soft); border-color: var(--acc-dim); }
/* 刻度：10 分钟次刻度、30 分钟主刻度带文字、整点最强 */
.tl-ruler { position: relative; height: 20px; }
.tl-tick { position: absolute; top: 0; bottom: 0; width: 1px; }
.tl-tick::after {
  content: ''; position: absolute; left: 0; bottom: 0;
  width: 1px; height: 4px; background: var(--line2);
}
.tl-tick.major::after { height: 7px; background: var(--muted); }
.tl-tick.hour::after { height: 11px; background: var(--text-1); }
.tl-tick-label {
  position: absolute; top: 0; left: 0; transform: translateX(-50%);
  font-family: var(--mono); font-size: 10.5px; color: var(--faint); white-space: nowrap;
}
.tl-tick.hour .tl-tick-label { color: var(--text-1); font-weight: 600; }
.tl-track { position: relative; height: 64px; margin-top: 2px; }
.tl-block {
  position: absolute; top: 0; height: 60px; box-sizing: border-box;
  display: flex; flex-direction: column; gap: 3px;
  padding: 7px 8px; border-radius: 8px; overflow: hidden;
  border: 1px solid var(--line); background: var(--bg-3); color: var(--text-1);
  cursor: pointer; outline: none;
  /* R38 / P2-03：div(role=button) → <button>，复位默认外观（绝对定位/尺寸仍由内联 style 给） */
  appearance: none; font-family: var(--font); text-align: left;
}
.tl-block:hover { border-color: var(--acc-dim); background: var(--bg-2); }
.tl-block:focus-visible { box-shadow: 0 0 0 2px var(--acc-dim); }
.tl-block.past { opacity: 0.55; }
.tl-block.on {
  background: var(--brand-soft); border-color: var(--acc-dim);
  color: var(--brand); font-weight: 700;
}
/* `#926` 选中态：品牌描边；过去节目保留可见度 */
.tl-block.selected {
  border-color: var(--brand);
  box-shadow: 0 0 0 1px var(--brand) inset;
}
.tl-block.past.selected { opacity: 0.85; }
.tl-b-time { flex: none; font-family: var(--mono); font-size: 10.5px; color: var(--faint); white-space: nowrap; }
.tl-block.on .tl-b-time { color: var(--brand); }
.tl-b-title {
  min-width: 0; font-size: 11.5px; line-height: 1.35;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
/* 正在播那块底部的进度 = 当前时间进度 */
.tl-b-progress {
  position: absolute; left: 0; bottom: 0; height: 3px;
  background: var(--brand); border-radius: 0 2px 2px 0;
}
/* 当前时刻竖线 + 时间气泡 */
.tl-nowline {
  position: absolute; top: -4px; bottom: -4px; width: 2px;
  background: var(--brand); z-index: 3; pointer-events: none;
  box-shadow: 0 0 6px var(--brand-soft);
}
.tl-nowlabel {
  position: absolute; top: -15px; left: -1px; transform: translateX(-50%);
  padding: 1px 6px; border-radius: 999px; white-space: nowrap;
  background: var(--brand); color: var(--on-brand); font-size: 10.5px; font-weight: 600;
}
/* `#926` 节目块悬停浮层（fixed 定位，不被滚动容器裁切） */
.tl-tip {
  position: fixed; z-index: 1400; width: 260px; max-width: calc(100vw - 16px);
  padding: 9px 11px; border-radius: 9px;
  background: var(--bg-2); border: 1px solid var(--line2);
  box-shadow: var(--shadow); color: var(--text-1);
  pointer-events: none; transform: translateY(-100%);
}
.tl-tip:not(.above) { transform: none; }
.tl-tip-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
.tl-tip-title {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 12.5px; color: var(--text-0);
}
.tl-tip-status {
  flex: none; font-size: 10.5px; padding: 1px 6px; border-radius: 999px;
  border: 1px solid var(--line2); background: var(--bg-3); color: var(--fg-muted);
}
.tl-tip-status.now { color: var(--brand); background: var(--brand-soft); border-color: var(--acc-dim); }
.tl-tip-status.past { color: var(--faint); }
.tl-tip-meta {
  display: flex; align-items: center; gap: 10px; margin-top: 4px;
  font-family: var(--mono); font-size: 10.5px; color: var(--muted);
}
.tl-tip-dur { font-family: var(--font); color: var(--faint); }
.tl-tip-cat { margin-top: 3px; font-size: 11px; color: var(--muted); }
.tl-tip-desc {
  margin: 5px 0 0; font-size: 11.5px; line-height: 1.5; color: var(--muted);
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}

.main-empty {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; padding: 30px; color: var(--muted);
}
.main-empty-icon { font-size: 44px; color: var(--faint); margin-bottom: 8px; }
.main-empty h2 { margin: 0 0 8px; font-size: 19px; color: var(--text-0); }
.main-empty p { max-width: 760px; margin: 0 0 16px; font-size: 13px; line-height: 1.7; }
.main-empty code { font-family: var(--mono); font-size: 12px; }
.main-empty-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
.main-empty-btn {
  padding: 8px 16px; border-radius: 9px; border: 1px solid var(--line2);
  background: var(--bg-3); color: var(--text-1); font-size: 12.5px; cursor: pointer;
}
.main-empty-btn:hover { color: var(--brand); border-color: var(--brand); }

/* `#920` 导入 / 编辑直播源弹层（固定定位，悬在直播页之上） */
.lmask {
  position: fixed; inset: 0; z-index: 1500; background: rgba(0, 0, 0, 0.55);
  display: flex; align-items: flex-start; justify-content: center; padding: 8vh 16px; overflow: auto;
}
.lcard {
  width: min(460px, 94vw); padding: 14px 16px; border-radius: 12px;
  background: var(--bg-2); border: 1px solid var(--line2); box-shadow: var(--shadow);
  display: flex; flex-direction: column; gap: 10px;
}
.lcard-head { display: flex; align-items: center; }
.lcard-head b { font-size: 15px; }
.lclose { width: var(--btn-h-3); height: var(--btn-h-3); padding: 0; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center;
  margin-left: auto; border: none; background: none; color: var(--muted);
  cursor: pointer; font-size: 13px;
}
.lcard-tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--line); }
.lcard-tabs button {
  border: none; background: transparent; color: var(--muted); cursor: pointer;
  padding: 7px 12px; font-size: 13px; font-family: var(--font); border-bottom: 2px solid transparent;
}
.lcard-tabs button.on { color: var(--text-0); border-bottom-color: var(--brand); }
.lfield { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; color: var(--muted); }
.lfield input {
  background: var(--bg-0); color: var(--text); border: 1px solid var(--line2);
  border-radius: 8px; padding: 7px 9px; outline: none; font-size: 13px; font-family: var(--font);
}
.lfield input:focus { border-color: var(--brand); }
.lcheck {
  display: flex; align-items: flex-start; gap: 7px; cursor: pointer;
  font-size: 12px; color: var(--text-1); line-height: 1.5;
}
.lcheck input { margin-top: 2px; accent-color: var(--brand); }
.ldrop {
  padding: 18px 12px; border: 1px dashed var(--line2); border-radius: 10px;
  background: var(--bg-0); text-align: center; color: var(--text-1); font-size: 12.5px; cursor: pointer;
  /* R38 / P2-03：div → <button>（选择导入文件），复位默认外观并撑满卡片宽度 */
  appearance: none; font-family: var(--font); width: 100%;
}
.ldrop:hover { border-color: var(--brand); }
.ldrop-icon { font-size: 19px; color: var(--muted); margin-bottom: 4px; }
.lhint { margin: 0; font-size: 11.5px; color: var(--faint); line-height: 1.6; }
.lerr { margin: 0; font-size: 12px; color: var(--red); line-height: 1.6; }
.lcard-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 2px; }
/* `#923` 回看弹层 */
.replay-card { width: min(540px, 94vw); }
.replay-dates { display: flex; flex-wrap: wrap; gap: 6px; }
.replay-dates button {
  padding: 5px 10px; border-radius: 999px; cursor: pointer; font-size: 12px;
  font-family: var(--font); border: 1px solid var(--line2); background: var(--bg-3); color: var(--text-1);
}
.replay-dates button.on { border-color: var(--brand); color: var(--brand); background: var(--brand-soft); }
.replay-programs {
  max-height: 46vh; overflow-y: auto; overscroll-behavior: contain;
  display: flex; flex-direction: column; gap: 1px;
  padding: 2px; border-radius: 9px; background: var(--bg-0); border: 1px solid var(--line);
}
.replay-item {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 8px 10px; border: none; border-radius: 7px; background: transparent;
  color: var(--text-1); font-size: 12.5px; font-family: var(--font); cursor: pointer; text-align: left;
}
.replay-item:hover { background: var(--bg-3); color: var(--brand); }
.rp-time { flex: none; font-family: var(--mono); font-size: 10.5px; color: var(--faint); }
.rp-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.replay-empty { padding: 18px 10px; text-align: center; color: var(--faint); font-size: 12.5px; }
.lbtn {
  padding: 6px 14px; border-radius: 8px; cursor: pointer; font-size: 12.5px; font-family: var(--font);
  border: 1px solid var(--line2); background: var(--bg-3); color: var(--text-1);
}
.lbtn.primary { background: var(--brand); border-color: var(--brand); color: var(--on-brand); }
.lbtn:disabled { opacity: 0.55; cursor: default; }

@media (max-width: 860px) {
  .live-side { width: 220px; }
}

/* R60 统一关闭控件配色（用户 2026-12-22）：默认实底色块 + 描边，hover 蓝边，与 .btn/.dlg-x 一致 */
.lclose { background: var(--bg3); border: 1px solid var(--line2); color: var(--text); }
.lclose:hover { background: var(--bg4); border-color: var(--acc-dim); color: var(--text); }

/* R60 统一关闭控件配色（用户 2026-12-22）：默认实底色块 + 描边，hover 蓝边 */
.es-close { background: var(--bg3); border: 1px solid var(--line2); color: var(--text); }
.es-close:hover { background: var(--bg4); border-color: var(--acc-dim); color: var(--text); }
</style>
