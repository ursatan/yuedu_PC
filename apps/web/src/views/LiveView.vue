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
import MediaPlayer from '../components/MediaPlayer.vue';
import { imgSrc } from '../utils/img';
import {
  copyLiveSource,
  deleteLiveSource,
  getLiveEpg,
  getLivePlaylist,
  getLiveSources,
  importLiveSource,
  updateLiveSource,
  type LiveChannelItem,
  type LiveEpgProgram,
  type LiveEpgSlot,
  type LiveGroupItem,
  type LivePlaylistResult,
  type LiveSourceItem,
} from '../api';

const router = useRouter();

const sources = ref<LiveSourceItem[]>([]);
const sourceId = ref('');
const playlist = ref<LivePlaylistResult | null>(null);
const loading = ref(false);
const refreshing = ref(false);
const err = ref('');
const filter = ref('');
const current = ref<LiveChannelItem | null>(null);
/** 当前播放线路下标（多线路频道：默认 0，失败按顺序 +1） */
const lineIdx = ref(0);
/** 线路切换状态回报（失败自动切换 / 手动换线 / 超时） */
const lineNotice = ref('');
/** 频道 key → 当前/下一档；EPG 不可用时保持为空，界面不显示任何节目 */
const epg = ref<Record<string, LiveEpgSlot>>({});
/** 最近一次 EPG 的状态提示：准确区分「获取失败 / 未匹配 / 内置节目单」 */
const epgNotice = ref('');
const epgLoading = ref(false);
/** 本次节目单实际来源：显式配置或内置；用于「未匹配」文案 */
const epgMode = ref<'configured' | 'default' | ''>('');
/** 换源/刷新时递增，丢弃迟到的旧 EPG 响应 */
let epgSeq = 0;
/** `#914` 当前频道的整日节目时间轴（按 start 升序）；空 = 不展示 */
const timeline = ref<LiveEpgProgram[]>([]);
const timelineEl = ref<HTMLElement | null>(null);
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
/** 正在播那一档的下标；没有（未开播/已结束/空档）= -1 */
const timelineNowIndex = computed(() => timeline.value.findIndex((p) => isNowProgram(p)));
/**
 * 当前时间指示的插入位置：只有当 now 不落在任何一档里时，才在列表间插入
 * 一条「现在 HH:MM」标线；落在某档里就由该档的高亮 + 进度条指示。
 */
const timelineNowInsertAt = computed(() => {
  if (timelineNowIndex.value >= 0) return -1;
  const i = timeline.value.findIndex((p) => p.start > nowTs.value);
  return i < 0 ? timeline.value.length : i;
});
/** 当前档已播百分比（用于时间轴里那条当前时间进度） */
function nowProgressPct(p: LiveEpgProgram): number {
  const span = p.stop - p.start;
  if (span <= 0) return 0;
  return Math.max(0, Math.min(100, ((nowTs.value - p.start) / span) * 100));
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
 * 没有节目信息时的说明。没有显式 EPG 时服务端会自动查内置 51zmt，
 * 所以不能再显示「没有配置 EPG」——要根据真实请求结果区分失败/未匹配。
 */
const epgMissingText = computed(() => {
  if (epgLoading.value) return '正在获取节目单…';
  if (epgNotice.value) return epgNotice.value;
  return epgMode.value === 'default' || !epgUrl.value
    ? '暂无当前节目信息（内置节目单未匹配到该频道）'
    : '暂无当前节目信息（节目单未匹配到该频道）';
});
const currentUrls = computed(() => (current.value ? channelUrls(current.value) : []));
/** 当前线路地址：`src` 只喂这一条，换线由下面的 `switchLine` 显式驱动 */
const currentUrl = computed(() => currentUrls.value[lineIdx.value] ?? '');
const playFormat = computed(() => {
  const u = currentUrl.value;
  return /\.mp4(\?|#|$)/i.test(u) ? 'mp4' : 'm3u8';
});

/**
 * 单线路起播超时（毫秒），0 = 关闭。
 * 为后续「超时自动换线」预留：设置项只要改这个值，下面的计时器就会启用；
 * 现在默认关闭，失败仍由播放器的 error 事件即时触发换线。
 */
const lineTimeoutMs = ref(0);
let lineTimer: ReturnType<typeof setTimeout> | undefined;

function clearLineTimer(): void {
  if (lineTimer) clearTimeout(lineTimer);
  lineTimer = undefined;
}

function armLineTimer(): void {
  clearLineTimer();
  if (lineTimeoutMs.value <= 0 || !current.value || !currentUrl.value) return;
  if (currentUrls.value.length <= 1) return;
  lineTimer = setTimeout(() => {
    if (switchLine('timeout')) armLineTimer();
  }, lineTimeoutMs.value);
}

/**
 * 切换当前频道的线路。`error` 由播放器失败触发，`manual` 是「换线」按钮，
 * `timeout` 预留给超时自动换线。返回是否真的切到了下一条。
 */
function switchLine(reason: 'error' | 'manual' | 'timeout'): boolean {
  const total = currentUrls.value.length;
  if (!current.value || total <= 1) return false;
  const next = lineIdx.value + 1;
  if (next >= total) {
    lineNotice.value =
      reason === 'error'
        ? `全部 ${total} 条线路均无法播放`
        : `已是最后一条线路（${total}/${total}）`;
    return false;
  }
  lineIdx.value = next;
  lineNotice.value =
    reason === 'error'
      ? `线路播放失败，已自动切换（${next + 1}/${total}）`
      : reason === 'timeout'
        ? `线路超时，已自动切换（${next + 1}/${total}）`
        : `已切换到线路（${next + 1}/${total}）`;
  return true;
}

function onPlayerError(msg: string): void {
  clearLineTimer();
  // 多线路频道：统一由 switchLine 回报「已切换 / 全部失败」；单线路才直接显示播放器错误
  if (currentUrls.value.length > 1) {
    switchLine('error');
    return;
  }
  lineNotice.value = msg;
}

function onPlayerReady(): void {
  clearLineTimer();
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
const shownCount = computed(() => shownGroups.value.reduce((n, g) => n + g.channels.length, 0));
const groupCount = computed(() => playlist.value?.groups.length ?? 0);

async function loadSources(): Promise<void> {
  try {
    sources.value = await getLiveSources();
    if (!sources.value.length) {
      sourceId.value = '';
      playlist.value = null;
      current.value = null;
      lineIdx.value = 0;
      lineNotice.value = '';
      epgSeq += 1;
      epg.value = {};
      epgNotice.value = '';
      epgMode.value = '';
      epgLoading.value = false;
      return;
    }
    const keep = sources.value.some((s) => s.id === sourceId.value);
    if (!keep) sourceId.value = sources.value[0]!.id;
    await loadPlaylist(false);
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e);
  }
}

/**
 * 拉当前/下一档节目。节目单是**附加信息**：抓取超时、解析失败都不影响播放。
 * 没有显式 EPG 时服务端回退内置 51zmt；这里只记录提示文案，不写入 `err`。
 */
async function loadEpg(): Promise<void> {
  const p = playlist.value;
  const id = sourceId.value;
  const seq = (epgSeq += 1);
  epg.value = {};
  epgNotice.value = '';
  epgMode.value = '';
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
      epgMode.value = r.mode === 'default' ? 'default' : 'configured';
      epgNotice.value = `暂无当前节目信息（${r.reason || '节目单获取失败'}）`;
      return;
    }
    epgMode.value = r.mode === 'default' ? 'default' : 'configured';
    const next: Record<string, LiveEpgSlot> = {};
    r.items.forEach((slot, i) => {
      const c = channels[i];
      if (c && slot) next[chKey(c)] = slot;
    });
    epg.value = next;
    if (!Object.keys(next).length) {
      epgNotice.value = r.mode === 'default'
        ? '暂无当前节目信息（内置节目单未匹配到这些频道）'
        : '暂无当前节目信息（节目单未匹配到这些频道）';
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
  timeline.value = [];
  if (!c || !id) return;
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
    if (seq === timelineSeq) scrollTimelineToNow();
  } catch {
    // 节目单缺失/上游异常：静默降级，面板仍显示当前/下一档
  }
}

/** 时间轴默认滚到「正在播」附近，用户打开频道就能看到当前节目 */
function scrollTimelineToNow(): void {
  const box = timelineEl.value;
  if (!box) return;
  const target = box.querySelector<HTMLElement>('.tl-row.on') ?? box.querySelector<HTMLElement>('.tl-now');
  if (!target) return;
  box.scrollTop = Math.max(0, target.offsetTop - box.clientHeight / 2 + target.offsetHeight / 2);
}

async function loadPlaylist(force: boolean): Promise<void> {
  const id = sourceId.value;
  if (!id) return;
  loading.value = true;
  refreshing.value = force;
  err.value = '';
  try {
    const r = await getLivePlaylist(id, force);
    playlist.value = r;
    // 换源/刷新后旧频道可能已不存在：仍按名字+地址重新定位，定位不到就清空
    const old = current.value;
    if (old) {
      const found = r.groups.flatMap((g) => g.channels).find((c) => c.url === old.url && c.name === old.name);
      current.value = found ?? null;
      // 新清单线路可能变少：把下标夹回有效范围
      if (current.value) lineIdx.value = Math.min(lineIdx.value, Math.max(0, currentUrls.value.length - 1));
    }
    void loadEpg();
  } catch (e) {
    playlist.value = null;
    current.value = null;
    lineIdx.value = 0;
    lineNotice.value = '';
    epgSeq += 1;
    epg.value = {};
    epgNotice.value = '';
    epgMode.value = '';
    epgLoading.value = false;
    err.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
    refreshing.value = false;
  }
}

function selectSource(id: string): void {
  if (!id || id === sourceId.value) return;
  sourceId.value = id;
  current.value = null;
  lineIdx.value = 0;
  lineNotice.value = '';
  filter.value = '';
  void loadPlaylist(false);
}

function play(channel: LiveChannelItem): void {
  current.value = channel;
  lineIdx.value = 0;
  lineNotice.value = '';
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
    await loadSources();
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e);
  }
}

/* ------------------------------------------------------------------ *
 * `#920` 直播源导入 / 编辑 / 复制
 *  · 在线链接：服务端立即抓取并保存一份快照，之后「刷新清单」可重新拉取；
 *  · 本地文件：整份 txt / m3u 落成一条源，源下拉带「本地」标识；
 *  · 本地源与原在线源都支持编辑 / 复制 / 删除。
 * ------------------------------------------------------------------ */
const importOpen = ref(false);
const importMode = ref<'url' | 'file'>('url');
const importUrl = ref('');
const importName = ref('');
const importGroup = ref('');
const importFileName = ref('');
const importFileText = ref('');
const importBusy = ref(false);
const importErr = ref('');
const importFileInput = ref<HTMLInputElement | null>(null);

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
  importFileText.value = '';
  importErr.value = '';
  importBusy.value = false;
  importOpen.value = true;
  if (mode === 'file') nextTick(() => importFileInput.value?.click());
}

function pickImportFile(): void {
  importFileInput.value?.click();
}

async function onImportFileChange(e: Event): Promise<void> {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (f.size > 60 * 1024 * 1024) {
    importErr.value = `文件 ${(f.size / 1024 / 1024).toFixed(1)} MB 超过 60MB 上限`;
    return;
  }
  try {
    importFileText.value = await f.text();
    importFileName.value = f.name;
    if (!importName.value.trim()) importName.value = f.name.replace(/\.[^.]+$/, '');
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
  if (importMode.value === 'file' && !importFileText.value.trim()) {
    importErr.value = '请选择一个 .txt / .m3u / .m3u8 文件';
    return;
  }
  importBusy.value = true;
  try {
    const r = await importLiveSource({
      ...(importName.value.trim() ? { name: importName.value.trim() } : {}),
      ...(importGroup.value.trim() ? { group: importGroup.value.trim() } : {}),
      ...(importMode.value === 'url'
        ? { url: importUrl.value.trim() }
        : { text: importFileText.value, sourceName: importFileName.value }),
    });
    importOpen.value = false;
    // 导入后立即切到新源（loadSources 会保留当前 id 并加载频道）
    sourceId.value = r.source.id;
    current.value = null;
    lineIdx.value = 0;
    lineNotice.value = '';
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
    current.value = null;
    await loadSources();
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e);
  }
}

/** 换台/刷新后重新拉当前频道的整日节目 */
watch(current, (c) => void loadTimeline(c));

/** 换线/换台后重新计时：起播成功会清掉，超时（启用时）自动切下一条 */
watch(currentUrl, () => {
  clearLineTimer();
  if (current.value && currentUrl.value) armLineTimer();
});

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
        </el-option>
      </el-select>

      <div class="side-tools">
        <el-input v-model="filter" placeholder="搜索频道 / 分组" clearable size="small" />
        <button class="refresh-btn" :disabled="!sourceId || loading" @click="loadPlaylist(true)">
          {{ refreshing ? '刷新中…' : '刷新清单' }}
        </button>
      </div>

      <div class="side-meta">
        <span v-if="source?.kind === 'local'" class="local-badge">本地</span>
        <span v-if="playlist">{{ groupCount }} 个分组 · {{ playlist.total }} 个频道</span>
        <span v-else-if="loading">读取频道清单…</span>
        <span v-else-if="source">等待读取</span>
      </div>

      <div class="group-list">
        <div v-if="err" class="side-err">
          <div>{{ err }}</div>
          <button class="link-btn" :disabled="loading" @click="loadPlaylist(true)">重试</button>
        </div>
        <template v-else-if="shownGroups.length">
          <div v-for="g in shownGroups" :key="g.name" class="group">
            <div class="group-head">
              <span class="group-name" :title="g.name">{{ g.name }}</span>
              <span class="group-n">{{ g.channels.length }}</span>
            </div>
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
              <span v-if="current && current.url === c.url && current.name === c.name" class="ch-playing">播放中</span>
            </button>
          </div>
        </template>
        <div v-else-if="!loading && !sources.length" class="side-empty">
          <p>还没有直播源。</p>
          <p class="sub">导入含 <code>lives</code> 的 TVBox 配置后，这里会出现频道。</p>
          <button class="link-btn" @click="router.push('/source-mgr')">去源管理导入 →</button>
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
            :key="currentUrl"
            :src="currentUrl"
            :format="playFormat"
            :ua="source?.ua || undefined"
            live
            fit="width"
            prefer-proxy
            @ready="onPlayerReady"
            @error="onPlayerError"
          />
        </div>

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
          <div v-if="currentEpg?.next" class="epg-next">
            <span class="epg-next-arrow">▸</span>
            <span class="epg-next-label">下一档：</span>
            <b class="epg-next-title" :title="currentEpg.next.title">{{ currentEpg.next.title }}</b>
            <span class="epg-next-time">{{ hhmm(currentEpg.next.start) }} - {{ hhmm(currentEpg.next.stop) }}</span>
          </div>
          <!-- `#914` 整日节目时间轴：按时间升序，高亮正在播，带当前时间指示；多时内部滚动 -->
          <div v-if="timeline.length" ref="timelineEl" class="epg-timeline">
            <template v-for="(p, i) in timeline" :key="i">
              <div v-if="timelineNowInsertAt === i" class="tl-now">
                <span class="tl-now-dot"></span>
                <span>现在 {{ hhmm(nowTs) }}</span>
              </div>
              <div class="tl-row" :class="{ on: isNowProgram(p) }">
                <span class="tl-time">{{ hhmm(p.start) }}</span>
                <span class="tl-title" :title="p.desc || p.title">{{ p.title }}</span>
                <span v-if="isNowProgram(p)" class="tl-live">正在播</span>
                <span v-if="isNowProgram(p)" class="tl-bar">
                  <i :style="{ width: nowProgressPct(p) + '%' }"></i>
                </span>
              </div>
            </template>
            <div v-if="timelineNowInsertAt === timeline.length" class="tl-now">
              <span class="tl-now-dot"></span>
              <span>现在 {{ hhmm(nowTs) }}</span>
            </div>
          </div>
        </section>

        <div class="player-foot">
          <span class="url" :title="currentUrl">{{ currentUrl }}</span>
          <span v-if="currentUrls.length > 1" class="line-state">
            线路 {{ lineIdx + 1 }}/{{ currentUrls.length }}
          </span>
          <button
            v-if="currentUrls.length > 1"
            class="line-btn"
            type="button"
            title="切换到下一条线路"
            @click="switchLine('manual')"
          >
            换线
          </button>
          <span v-if="lineNotice" class="line-notice" :title="lineNotice">{{ lineNotice }}</span>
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
          <p class="lhint">服务端会立即抓取并保存一份到本地；之后可用左栏「刷新清单」重新拉取。</p>
        </template>
        <template v-else>
          <div class="ldrop" @click="pickImportFile">
            <div class="ldrop-icon">⬆</div>
            <div>{{ importFileName || '选择 .txt / .m3u / .m3u8 文件' }}</div>
            <div class="lhint">整份清单会导入成一个直播源；不会改动你磁盘上的原文件。</div>
          </div>
          <input
            ref="importFileInput" type="file" accept=".txt,.m3u,.m3u8,.json"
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
          <input v-model="editEpg" placeholder="可选：XMLTV 节目单地址" />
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
.side-title b { font-size: 16px; }
.side-count { font-size: 11px; color: var(--muted); }
.side-actions { margin-left: auto; display: flex; gap: 4px; }
.icon-btn {
  width: 26px; height: 26px; border-radius: 7px; cursor: pointer;
  border: 1px solid var(--line2); background: var(--bg-3); color: var(--muted);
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
  font-size: 10px; padding: 1px 6px; border-radius: 999px;
  color: var(--brand); background: var(--brand-soft); border: 1px solid var(--acc-dim);
}
.side-meta { display: flex; align-items: center; gap: 7px; }
.side-tools { display: flex; gap: 6px; }
.side-tools :deep(.el-input) { flex: 1; }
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
  display: flex; align-items: center; gap: 6px;
  padding: 6px 4px; background: var(--nav-bg);
  font-size: 11.5px; color: var(--muted); letter-spacing: 0.5px;
}
.group-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.group-n {
  margin-left: auto; font-family: var(--mono); font-size: 10px;
  padding: 0 6px; border-radius: 999px; background: var(--bg-3); color: var(--faint);
}
.channel {
  width: 100%; display: flex; align-items: center; gap: 6px;
  padding: 7px 9px; margin: 1px 0; border-radius: 7px;
  border: 1px solid transparent; background: transparent;
  color: var(--text-1); font-size: 12.5px; font-family: var(--font);
  cursor: pointer; text-align: left;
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
.ch-playing { margin-left: auto; flex: none; font-size: 10px; opacity: 0.8; }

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
/* 直播画面：横向铺满整栏，高度由视频比例决定（不留左右黑边，不再钉固定高度） */
.player-stage {
  flex: none;
  width: 100%;
  height: auto;
  display: block;
  background: #000; border-radius: 10px; overflow: hidden;
}
.player-stage :deep(.mp-shell) { max-width: 100%; }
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
.line-btn:hover { border-color: var(--brand); color: var(--brand); }
.line-notice {
  flex: none; max-width: 42%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--red);
}

/* EPG 信息面板（参考截图：频道行 + 「正在播出 · 时段」+ 大号节目标题 / 简介 + 下一档） */
.epg-panel {
  flex: none; min-width: 0; margin-top: 12px; padding: 12px 14px;
  border-radius: 10px; background: var(--bg-2); border: 1px solid var(--line);
}
.epg-head { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 12.5px; }
/* `#914` 播放区信息台标（与左栏同一套 src/占位逻辑） */
.epg-logo {
  flex: none; width: 30px; height: 30px; border-radius: 7px;
  display: inline-flex; align-items: center; justify-content: center;
  overflow: hidden; background: var(--bg-3); border: 1px solid var(--line);
}
.epg-logo img { width: 100%; height: 100%; object-fit: contain; display: block; }
.epg-logo-text { font-size: 14px; font-weight: 700; line-height: 1; color: var(--muted); }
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
.ph-tag.ghost { background: var(--bg-3); color: var(--muted); border-color: var(--line2); }
.epg-now-title {
  margin: 8px 0 2px; font-size: 20px; font-weight: 800; color: var(--text-0);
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

/* `#914` 整日节目时间轴：内部滚动，最多 180px，不挤压上方播放区 */
.epg-timeline {
  margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--line);
  max-height: 180px; overflow-y: auto; overscroll-behavior: contain;
  display: flex; flex-direction: column; gap: 1px;
}
.tl-row {
  position: relative; display: flex; align-items: center; gap: 8px;
  padding: 5px 9px; border-radius: 6px; min-width: 0;
  font-size: 12px; color: var(--text-1);
}
.tl-row:hover { background: var(--bg-3); }
.tl-row.on { background: var(--brand-soft); color: var(--brand); font-weight: 600; }
.tl-time { flex: none; font-family: var(--mono); font-size: 10.5px; color: var(--faint); }
.tl-row.on .tl-time { color: var(--brand); }
.tl-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tl-live {
  margin-left: auto; flex: none; font-size: 10px; padding: 1px 7px;
  border-radius: 999px; background: var(--brand); color: #fff;
}
/* 正在播这一档的底部进度条 = 当前时间指示 */
.tl-bar {
  position: absolute; left: 9px; right: 9px; bottom: 0; height: 2px;
  border-radius: 2px; background: var(--bg-3); overflow: hidden;
}
.tl-bar i { display: block; height: 100%; background: var(--brand); }
.tl-now {
  display: flex; align-items: center; gap: 6px; padding: 3px 9px;
  font-size: 10.5px; color: var(--brand);
}
.tl-now::after { content: ''; flex: 1; height: 1px; background: var(--brand); opacity: 0.45; }
.tl-now-dot {
  flex: none; width: 6px; height: 6px; border-radius: 50%;
  background: var(--brand); box-shadow: 0 0 0 3px var(--brand-soft);
}

.main-empty {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; padding: 30px; color: var(--muted);
}
.main-empty-icon { font-size: 44px; color: var(--faint); margin-bottom: 8px; }
.main-empty h2 { margin: 0 0 8px; font-size: 17px; color: var(--text-0); }
.main-empty p { max-width: 520px; margin: 0 0 16px; font-size: 13px; line-height: 1.7; }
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
.lcard-head b { font-size: 14px; }
.lclose {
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
.ldrop {
  padding: 18px 12px; border: 1px dashed var(--line2); border-radius: 10px;
  background: var(--bg-0); text-align: center; color: var(--text-1); font-size: 12.5px; cursor: pointer;
}
.ldrop:hover { border-color: var(--brand); }
.ldrop-icon { font-size: 22px; color: var(--muted); margin-bottom: 4px; }
.lhint { margin: 0; font-size: 11.5px; color: var(--faint); line-height: 1.6; }
.lerr { margin: 0; font-size: 12px; color: var(--red); line-height: 1.6; }
.lcard-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 2px; }
.lbtn {
  padding: 6px 14px; border-radius: 8px; cursor: pointer; font-size: 12.5px; font-family: var(--font);
  border: 1px solid var(--line2); background: var(--bg-3); color: var(--text-1);
}
.lbtn.primary { background: var(--brand); border-color: var(--brand); color: #fff; }
.lbtn:disabled { opacity: 0.55; cursor: default; }

@media (max-width: 900px) {
  .live-side { width: 220px; }
}
</style>
