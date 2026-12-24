<script setup lang="ts">
/**
 * VDetailOverlay —— 影视**详情浮窗**（原 `views/VDetailView.vue` 的浮窗化）。
 *
 * 用户要求：「影院发现页 → 点击内容卡片 → **浮窗**详情页 → 点击播放（选集）→ **浮窗**播放页」，
 * 与书籍详情页→阅读页同一套交互。原实现是 `router.push('/v-detail')` 整页跳转，
 * 会把影院发现页顶掉（用户说的「内嵌页效果」）。
 *
 * 挂在 MainLayout 根部、显隐由 `stores/vod.ts` 的 `detailOpen` 控制，
 * 与 `ReaderOverlay` / `PlayerOverlay` / `AudioPlayer` 同一形态。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { runAction, runDetailStream } from '../api';
import { useVodStore } from '../stores/vod';
import { usePlayerStore, type PlayItem } from '../stores/player';
import { useAudioStore, type AudioChapter } from '../stores/audio';
import { useSourcesStore } from '../stores/sources';
import CoverImage from './CoverImage.vue'; /* `#163` 封面统一出口 */
// 用户 2026-12-06：详情页封面也按**真实比例**显示（横版剧照不再被裁成竖海报）
import { coverAspect, LANDSCAPE_MIN_RATIO } from '../utils/cover-aspect';
import RichIntro from './RichIntro.vue';
import { useReaderStore, itemKey } from '../stores/reader';
import { imgSrc } from '../utils/img';
import { pushEscLayer } from '../utils/esc-layer';
// R53（B10）：详情失败文案走「错误码 → 人话」，不再直接把 `NETWORK@request` 丢给用户
import { humanizeThrown } from '@yuedu/core/contract';

const vod = useVodStore();
const player = usePlayerStore();
const audio = useAudioStore();
const st = useSourcesStore();
const reader = useReaderStore();

const loading = ref(false);
/**
 * `#684` **目录还在路上**（详情头部已渲染）。
 *
 * 用户要求「详情信息和目录信息分开回传、先完成先加载」，与阅读浮层的 `#512` 同一形态：
 * 服务端 `/api/run/stream` 在**目录开始解析前**推一帧 info（引擎 `ctx.onPartial`），
 * 这一帧只有标题/封面/作者/简介 —— 够渲染头部；选集区这时显示「目录加载中…」，
 * 而不是整页一个「加载中…」把详情也一起挡住。
 */
const tocPending = ref(false);
const errMsg = ref('');
/**
 * 详情返回体（`runAction(..., 'detail')` 的结果）。
 *
 * ⚠️ 为什么单独起个名字，而不是 `as NonNullable<typeof detail.value>`：
 * 那个写法在本仓**推断成了 `never`**（vue-tsc 报「Property 'title' does not exist on type 'never'」，
 * 即 `r.title` / `r.cover` 全部失类型）—— 显式类型既准确又能被读懂。
 */
interface VodDetail {
  title?: string; cover?: string; subtitle?: string; summary?: string;
  tags?: string[]; meta?: Record<string, string>;
  chapters?: Array<{ title: string; payload: unknown; isVolume?: boolean }>;
  tocError?: string;
}
const detail = ref<VodDetail | null>(null);

const session = computed(() => vod.detail);
/**
 * `#893m` **当前是不是音乐源**（「🎵┃库库┃音乐」这类 TVBox 站点）。
 *
 * 判据用服务端下发的 `sourceType`（`source-caps.ts` 的唯一实现）—— 不在前端
 * 读 `raw.name` 猜第二遍。是音乐源 ⇒ 点歌曲走共用音乐播放器，不再开视频浮层。
 */
const isMusicSource = computed(() => {
  const s = session.value;
  if (!s) return false;
  return st.sources.find((x) => x.id === s.sourceId)?.sourceType === 'audio';
});
const episodes = computed(() => detail.value?.chapters ?? []);
// 收藏态按「源 + 影视标识」判定（按剧名会同名误判）
const inShelf = computed(() => {
  const s = session.value;
  return !!s && reader.hasInShelf(itemKey(s.sourceId, s.payload));
});

async function load(): Promise<void> {
  const s = session.value;
  if (!s) return;
  loading.value = true;
  errMsg.value = '';
  detail.value = null;
  tocPending.value = false;
  const id = JSON.stringify(s.payload ?? {});
  try {
    /**
     * `#684` 先拿「只有详情」的那一帧：到了就把头部铺出来（`loading` 归 false），
     * 目录继续在后台解析，`done` 帧到了再补选集。流式不可用时回退到普通请求。
     */
    let r: VodDetail;
    try {
      r = (await runDetailStream(s.sourceId, id, (info) => {
        const d = info as VodDetail;
        detail.value = { ...d, ...(d.chapters?.length ? { chapters: d.chapters } : {}) };
        tocPending.value = true;
        loading.value = false;
      })) as VodDetail;
    } catch {
      r = (await runAction(s.sourceId, 'detail', { id })) as VodDetail;
    }
    tocPending.value = false;
    detail.value = r;
    // 观影历史只在**真正起播**时记录（见 `stores/player.ts` 的 `playAt`）。
    // 打开详情只是浏览：删掉的历史记录不能因为「再看一眼详情」就被重建。
    // 影视库「▶ 播放 / 续播」：详情到位后直接起播（按线路名 + 集标题定位，见 VodDetailSession.autoPlay）
    if (s.autoPlay) {
      const li = Math.max(0, lines.value.findIndex((l) => l.name === s.autoPlay?.line));
      const eps = lines.value[li]?.episodes ?? [];
      const ei = eps.findIndex((e) => e.title === s.autoPlay?.ep);
      playAt(li, ei < 0 ? 0 : ei);
    }
  } catch (e) {
    errMsg.value = '详情加载失败：' + humanizeThrown(e);
  } finally {
    loading.value = false;
  }
}

// 浮窗打开时加载（会话变了也重载）—— 不用 onMounted：组件常驻，只显隐
watch(
  () => [vod.detailOpen, session.value?.sourceId, session.value?.payload] as const,
  ([open]) => {
    if (open) void load();
  },
  { immediate: true },
);

// ---- 多线路分组（payload.from；m3u8 线路优先） ----
interface EpLine {
  name: string;
  isM3u8: boolean;
  episodes: PlayItem[];
}
const lines = computed<EpLine[]>(() => {
  const map = new Map<string, EpLine>();
  for (const ch of detail.value?.chapters ?? []) {
    /**
     * `#893o` 两个必须的兼容：
     *  · **卷行不是集**：TVBox 引擎用 `isVolume` 承载线路名（多线路分节），
     *    把它当集会多出空标题项。
     *  · **字段名**：TVBox 的 payload 是 `{flag, url}`，maccms/legado 是 `{from, …}`。
     *    此前只读 `from` ⇒ TVBox 的 33 条线路全部落进「默认线路」，
     *    界面显示「1023 集 · 1 条线路」（用户实测）。
     */
    if (ch.isVolume) continue;
    const p = (ch.payload ?? {}) as Record<string, unknown>;
    const name = String(p['from'] ?? p['flag'] ?? '默认线路');
    if (!map.has(name)) map.set(name, { name, isM3u8: /m3u8/i.test(name), episodes: [] });
    map.get(name)!.episodes.push({ title: ch.title, payload: ch.payload });
  }
  const list = [...map.values()];
  // m3u8 线路排最前，其余保持原顺序
  return list.sort((a, b) => Number(b.isM3u8) - Number(a.isM3u8));
});
/** `#893r` spider 的原因是否指向「网盘 cookie」——据此给可行动指引 */
const needsNetDiskCookie = computed(() => /网盘|cookie|夸克|百度|UC|登录/i.test(detail.value?.tocError ?? ''));

/** `#893t` 简介是否超长（>180 字才给展开按钮，短简介不占位置） */
const introExpanded = ref(false);
const introLong = computed(() => String(detail.value?.summary ?? '').length > 180);
/**
 * R50（用户 2026-12-21：「简介过多时折叠只显示一部分，找不到展开」）：
 * 字数阈值判不了**真实溢出** —— 窄屏/长英文/富文本在 180 字以内同样会被 92px 限高裁掉。
 * 所以再按**布局事实**判一次：折叠态下 `scrollHeight - clientHeight > 4` 才算出溢出。
 * 用 ResizeObserver 跟住图片/字体延迟加载导致的二次排版（`RichIntro` 可能是 iframe）。
 */
const introEl = ref<HTMLElement | null>(null);
const introOverflow = ref(false);
let introObserver: ResizeObserver | null = null;
let introTimers: Array<ReturnType<typeof setTimeout>> = [];
function measureIntro(): void {
  const el = introEl.value;
  if (!el || introExpanded.value) return; // 展开态不判（否则按钮会被判没，收不回去）
  introOverflow.value = el.scrollHeight - el.clientHeight > 4;
}
/**
 * 多处延时重测：`RichIntro` 的图片/iframe/字体是**异步**长高的，容器自身盒子不变 ⇒
 * 只观察容器收不到通知（R50 的漏判就出在这里：用户截图里简介被裁但没按钮）。
 * 这里同时观察**第一个子元素**（内容盒子），并在 0/80/300/900ms 各补一次。
 */
function scheduleIntroMeasure(): void {
  for (const t of introTimers) clearTimeout(t);
  introTimers = [0, 80, 300, 900].map((ms) => setTimeout(measureIntro, ms));
}
onMounted(() => {
  measureIntro();
  if (typeof ResizeObserver !== 'undefined') {
    introObserver = new ResizeObserver(() => measureIntro());
    if (introEl.value?.firstElementChild) introObserver.observe(introEl.value.firstElementChild);
  }
  scheduleIntroMeasure();
});
onBeforeUnmount(() => {
  introObserver?.disconnect();
  introObserver = null;
  for (const t of introTimers) clearTimeout(t);
  introTimers = [];
});
watch(
  () => detail.value?.summary,
  () => {
    introObserver?.disconnect();
    if (introEl.value?.firstElementChild && introObserver) introObserver.observe(introEl.value.firstElementChild);
    scheduleIntroMeasure();
  },
  { flush: 'post' },
);
const canToggleIntro = computed(() => introLong.value || introOverflow.value);
/** 展开前的滚动位置：收起时回到这里（用户实测：收起后停在下方，看不见头部） */
let introScrollAnchor = 0;
function toggleIntro(): void {
  const body = document.querySelector<HTMLElement>('.vd-body');
  if (!introExpanded.value) {
    introScrollAnchor = body?.scrollTop ?? 0;
    introExpanded.value = true;
    return;
  }
  introExpanded.value = false;
  requestAnimationFrame(() => {
    if (body) body.scrollTop = Math.min(introScrollAnchor, body.scrollHeight);
    measureIntro();
  });
}

const activeLine = ref(0);
/**
 * `#901` **换片必须把线路焦点归零**（用户实测 2026-12-01：玩偶的详情页显示
 * 「线路 夸克网盘 2集 / 百度网盘 1集」两张 chip，下面却是「没有解析到选集」）。
 *
 * 原因：`activeLine` 是组件级状态，浮层常驻、只换 `session` —— 上一部片有 5 条线路时
 * 焦点停在 4，新片只有 2 条 ⇒ `curLine` 为 null ⇒ 选集区走「空」分支，
 * 而 chip 用的是 `ln.episodes.length`（有值）⇒ 看起来「有线路却没选集」。
 * 兜底也一起加：`curLine` 取不到就退回第一条，绝不让索引越界变成空视图。
 */
const curLine = computed(() => lines.value[activeLine.value] ?? lines.value[0] ?? null);
watch(
  () => lines.value.map((l) => l.name).join('|'),
  () => {
    if (activeLine.value >= lines.value.length) activeLine.value = 0;
  },
);
watch(
  () => [session.value?.sourceId, session.value?.payload] as const,
  () => {
    activeLine.value = 0;
    epFilter.value = '';
  },
);

/** 点选集 → 交给播放浮窗（不再跳整页） */
function playAt(lineIdx: number, epIdx = 0): void {
  const line = lines.value[lineIdx];
  const s = session.value;
  if (!line || !s) return;
  activeLine.value = lineIdx;
  /**
   * `#893m` **音乐源分流**：TVBox 音乐 spider（如库库）的详情也返回「线路 + 曲目」，
   * 但直链是音频、要 `play(flag,url)` 解析（没有 `content`）。交给共用音乐播放器，
   * 不再塞进视频浮层（用户实测：视频播放器只有黑屏）。
   */
  if (isMusicSource.value) {
    const d = detail.value;
    const artist =
      d?.meta?.['歌手'] || d?.meta?.['演唱'] || d?.meta?.['作者'] || d?.meta?.['主演'] || d?.subtitle || '';
    const cover = d?.cover ?? s.cover;
    void audio.playBook({
      sourceId: s.sourceId,
      payload: s.payload ?? {},
      title: d?.title ?? s.title,
      ...(cover ? { cover } : {}),
      ...(artist ? { author: artist } : {}),
      chapters: line.episodes as AudioChapter[],
      startIdx: epIdx,
      resolve: 'play',
      kind: 'audio',
    });
    return;
  }
  player.openSession({
    mode: 'play',
    sourceId: s.sourceId,
    title: detail.value?.title ?? s.title,
    subtitle: line.name,
    ...((detail.value?.cover ?? s.cover) ? { cover: detail.value?.cover ?? s.cover } : {}),
    items: line.episodes,
    index: epIdx,
    vodPayload: s.payload ?? {},
  });
}

/**
 * ③-1 **选集筛选 + 正序/倒序**（用户实测：几百集的剧集很需要；线条数多时也更好定位）。
 *
 * ⚠️ 与阅读浮层的目录同一个坑：`playAt(activeLine, i)` 要的是**线路内原始下标**
 * （它直接当 `player.openSession` 的 `index` 用），所以展示列表要带 `i`，
 * 模板用 `i` 而不是 `v-for` 的下标，否则筛选后点第 1 集可能播成别的集。
 */
const epFilter = ref('');
const epDesc = ref(false);
const shownEps = computed(() => {
  const eps = curLine.value?.episodes ?? [];
  const kw = epFilter.value.trim().toLowerCase();
  const idx = eps.map((ep, i) => ({ ep, i }));
  const f = kw ? idx.filter(({ ep }) => String(ep.title ?? '').toLowerCase().includes(kw)) : idx;
  return epDesc.value ? f.slice().reverse() : f;
});

/** ③-2 重新拉取详情/线路/选集 */
const refreshing = ref(false);
async function reloadDetail(): Promise<void> {
  if (refreshing.value) return;
  refreshing.value = true;
  try {
    await load();
  } finally {
    refreshing.value = false;
  }
}
function toggleFav(): void {
  const s = session.value;
  if (!s) return;
  // 借用 reader 的书架逻辑（video 条目进影视收藏）
  reader.openDetail(s.sourceId, { payload: s.payload, title: s.title, cover: s.cover, kind: 'video' });
  setTimeout(() => reader.toggleShelf(), 0);
  setTimeout(() => reader.close(), 0);
}
function metaLine(): string {
  const m = detail.value?.meta ?? {};
  /** 用户 2026-12-06：站点给的空值/0 值不该显示（实测「年份：0 · 导演：<![CDATA[]]>」） */
  const clean = (v: unknown): string => String(v ?? '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
  const blank = (s: string): boolean => !s || s === '0' || s === '-' || s === '—';
  return Object.entries(m)
    .map(([k, v]) => [k, clean(v)] as const)
    .filter(([, v]) => !blank(v))
    .map(([k, v]) => `${k}：${v}`)
    .join(' · ');
}

/**
 * Esc 关闭 —— `#459` 改走**共享 Esc 栈**（`utils/esc-layer`），与 `PlayerOverlay` / `ReaderOverlay`
 * 同一份实现：谁后开谁在栈顶，一次 Esc 只退当前层。
 * 旧实现靠探测 `.pl-mask` / `.se-mask` 让位，多一层就漏（见 `utils/esc-layer.ts` 的说明）。
 */
let popEsc: (() => void) | null = null;
watch(
  () => vod.detailOpen && !!session.value,
  (on) => {
    if (on && !popEsc) popEsc = pushEscLayer(() => vod.closeDetail());
    else if (!on && popEsc) { popEsc(); popEsc = null; }
  },
  { immediate: true },
);
onBeforeUnmount(() => { popEsc?.(); popEsc = null; });

/** 用户 2026-12-06：封面为横版（真实比例 ≥1.15）时，保持**高度不变**、按比例放宽（上限 300px） */
const posterAutoStyle = computed(() => {
  const cov = String(detail.value?.cover ?? session.value?.cover ?? '');
  const r = coverAspect(cov);
  if (!r || r < LANDSCAPE_MIN_RATIO) return {};
  // 竖版基准高度 = 170 × 3/2 = 255；横版按比例放宽，宽度上限 320（16:9 ≈ 320×180），
  // **不裁切**：宽高同时按 r 计算，`object-fit: cover` 此时不会切掉画面。
  const h = 255;
  const w = Math.min(Math.round(h * r), 320);
  return { width: `${w}px`, height: `${Math.round(w / r)}px` };
});
</script>

<template>
  <!-- `#459`：去掉「点遮罩关闭」—— 只能由「关闭」按钮 / Esc（且只退当前层）关闭 -->
  <div v-if="vod.detailOpen && session" class="vd-mask">
    <div class="vd-panel">
      <div class="vd-head">
        <!-- 长标题只占一行、超出省略（悬停出全名）；右侧按钮不换行、不被挤压 -->
        <strong :data-tip="detail?.title ?? session.title">{{ detail?.title ?? session.title }}</strong>
        <!-- `#441` ⚠️ **总集数 = 当前线路的集数**，不是所有线路累加（`episodes` 是全部章节）。
             用户实测：「追天」两条线路各 185 集，头部却显示 370 集；且**各线路集数可以不同**
             （a 线路 7 集、b 线路更新快 8 集）⇒ 累加值既不是任一线路的集数，也无意义。 -->
        <span class="vd-kind" v-if="curLine?.episodes.length">{{ curLine.episodes.length }} {{ isMusicSource ? '首' : '集' }}</span>
        <span style="flex: 1"></span>
        <button class="btn mini" @click="toggleFav()">{{ inShelf ? '★ 已收藏' : '☆ 收藏' }}</button>
        <!-- ③-2 关闭按钮左侧：重新拉取详情/线路/选集 -->
        <button
          class="btn mini" :disabled="refreshing || loading"
          title="重新拉取详情与选集（不动播放状态）" @click="reloadDetail()"
        >{{ refreshing ? '⟳ 刷新中…' : '↻ 刷新' }}</button>
        <button class="dlg-x" type="button" aria-label="关闭" title="关闭" @click="vod.closeDetail()">✕</button>
      </div>

      <div class="vd-body">
        <div v-if="loading && !detail" class="empty">加载中…</div>
        <template v-else>
          <div v-if="errMsg" class="err-text" style="margin-bottom: 10px">{{ errMsg }}</div>

          <!-- Hero -->
          <div class="vd-hero">
            <div class="vd-poster" :class="{ ph: !detail?.cover }" :style="posterAutoStyle">
              <!-- `#163`：CoverImage 自带「无封面 / 强制默认 / 加载失败」三种回落，
                   原来那个 v-else 占位块（片名前两字）由生成的默认封面替代。
                   ⚠️ **刻意不传 `author`**：这里 `detail` 是 `VodDetail`（不是 `UnifiedItem`），
                   导演/主演在 `detail.meta` 里，且紧挨着的 `metaLine()` 已经把它们列出来了 ——
                   再画一遍就是同一段字出现两次。别顺手加。 -->
              <CoverImage class="poster-img" :cover="detail?.cover" :source-id="session.sourceId" :title="detail?.title ?? session.title" />
            </div>
            <div class="vd-info">
              <h2 class="vd-title">
                {{ detail?.title ?? session.title }}
                <span class="tag" v-if="detail?.subtitle">{{ detail.subtitle }}</span>
              </h2>
              <div class="vd-meta" v-if="metaLine()">{{ metaLine() }}</div>
              <div class="tag-row" v-if="detail?.tags?.length">
                <span v-for="t in detail.tags" :key="t" class="tag">{{ t }}</span>
              </div>
              <!--
                `#893t` 简介限高（用户实测：音乐/MV 源简介很长，全展开把封面和按钮挤走）。
                默认 3 行左右，点「展开」看全文；`introExpanded` 只影响这一个浮层。
              -->
              <div ref="introEl" class="vd-intro" :class="{ open: introExpanded }">
                <RichIntro :text="detail?.summary" fallback="暂无简介。" />
              </div>
              <button
                v-if="canToggleIntro" type="button" class="vd-intro-toggle" data-intro-toggle
                @click="toggleIntro"
              >{{ introExpanded ? '收起简介' : '展开简介' }}</button>
              <div class="vd-act">
                <button class="btn primary" :disabled="!lines.length" @click="playAt(activeLine, 0)">
                  ▶ 播放{{ curLine ? `（${curLine.name}）` : '' }}
                </button>
              </div>
            </div>
          </div>

          <!-- 线路 + 选集 -->
          <div class="vd-sec-head">
            <h3>{{ isMusicSource ? '歌曲' : '选集' }}</h3>
            <span class="sub">{{ curLine?.episodes.length ?? 0 }} {{ isMusicSource ? '首' : '集' }} · {{ lines.length }} 条线路 · 点{{ isMusicSource ? '歌曲' : '选集' }}直接开始播放</span>
            <span style="flex: 1"></span>
            <!-- ③-1 筛选 + 正序/倒序（右侧） -->
            <input
              v-model="epFilter" class="vd-ep-filter" type="search"
              :placeholder="`筛选集数（共 ${curLine?.episodes.length ?? 0}）`"
            />
            <div class="vd-order" :title="epDesc ? '当前：倒序（最新一集在前）' : '当前：正序（第 1 集在前）'">
              <span class="vd-order-label" :class="{ on: !epDesc }">正序</span>
              <button
                class="vd-switch" :class="{ on: epDesc }" role="switch" :aria-checked="epDesc"
                @click="epDesc = !epDesc"
              ><span class="vd-knob"></span></button>
              <span class="vd-order-label" :class="{ on: epDesc }">倒序</span>
            </div>
          </div>
          <div v-if="lines.length > 1" class="vd-lines">
            <span class="vd-line-label">线路</span>
            <button
              v-for="(ln, li) in lines" :key="ln.name"
              class="vd-chip" :class="{ on: activeLine === li }" :data-tip="`${ln.name} · ${ln.episodes.length} 集`"
              @click="activeLine = li"
            >{{ ln.isM3u8 ? '⚡ ' : '' }}{{ ln.name }} <span class="n">{{ ln.episodes.length }}集</span></button>
          </div>
          <div v-if="curLine?.episodes.length" class="vd-eps">
            <!-- ② 长集名会被截断 ⇒ `data-tip` 悬停看全名（见 components/HoverTip.vue） -->
            <button
              v-for="({ ep, i }) in shownEps" :key="i" class="vd-ep" :data-tip="ep.title"
              @click="playAt(activeLine, i)"
            >{{ ep.title }}</button>
            <div v-if="!shownEps.length" class="empty">没有匹配「{{ epFilter }}」的集数</div>
          </div>
          <div v-else-if="tocPending" class="empty">目录加载中…</div>
          <!--
            `#893r` 空选集时**必须显示引擎给的原因**：spider 的 msg 常是可直接行动的信息
            （网盘源实测：「该资源暂无可用网盘链接（需夸克/UC/百度）」）。
            此前这里是硬编码「没有解析到选集」——用户既不知道真因，也不知道下一步做什么。
          -->
          <div v-else-if="!loading" class="err-text">
            {{ detail?.tocError || '没有解析到选集——该源可能未返回播放列表。' }}
            <template v-if="needsNetDiskCookie">
              <br /><span class="sub">
                该源走网盘（夸克/百度/UC）：去「设置 → 播放 → 网盘扫码登录」扫一次码即可（也可以手动填 Cookie），
                保存后回到这里重开本片，不用重启。
                <br /><span class="sub">如果已经登录仍提示失效：spider 转存要占用你网盘自己的空间，
                夸克报的是 `capacity limit` —— 清一下网盘里的 `TV/` 目录再试。</span>
              </span>
            </template>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vd-mask {
  position: fixed; inset: 0; z-index: 1005;
  /**
   * `#682` **与详情页同一套遮罩**（用户要求）：50% 压暗 + 高斯模糊。
   * 判据见 `ReaderOverlay.vue` 的 `.se-mask.se-mask-detail`（`#583`）；
   * `backdrop-filter` 只作用于遮罩**背后**，面板本身仍然清晰。
   */
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  display: flex; align-items: flex-start; justify-content: center;
  padding: 4vh 16px;
}
/**
 * `#682` **默认高度就钉 92vh**（用户要求）：原来只有 `max-height` ⇒ 集数少的时候面板缩成一小条，
 * 与阅读/详情页（`#590` 的 `.se-mask.se-mask-detail:not(.rd-view) .se-panel { height: 92vh }`）不一致。
 */
.vd-panel {
  height: 92vh;
  width: min(960px, 100%); max-height: 92vh;
  display: flex; flex-direction: column;
  background: var(--bg-1); border: 1px solid var(--border-strong);
  border-radius: var(--r); box-shadow: var(--shadow);
  animation: fadein 0.18s ease;
}
/**
 * 长标题（实测「已更新至三国演义！4K高清臻享版《典籍里的中国》…」）曾把右侧按钮挤成两行：
 * 标题允许换行 ⇒ 先占满两行、按钮再被压窄「☆ 收\n藏」「↻ 刷\n新」「关\n闭」。
 * 现在：标题**单行省略**（`data-tip` 悬停出全名），按钮/集数**不收缩不换行**。
 */
.vd-head { display: flex; gap: 8px; align-items: center; padding: 12px 16px; border-bottom: 1px solid var(--border); max-width: 100%; }
.vd-head strong {
  font-size: 15px;
  flex: 0 1 auto; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.vd-kind { font-size: 12px; color: var(--muted); flex: 0 0 auto; white-space: nowrap; }
.vd-head .btn { flex: 0 0 auto; white-space: nowrap; }
/* R50（用户 2026-12-21）：标题栏三枚按钮与集数标签**统一高度/圆角/字号**（原来 2px 内距的 mini 与纯文本混排，基线不齐） */
.vd-head .btn.mini {
  box-sizing: border-box; height: 32px; min-height: 32px;
  display: inline-flex; align-items: center; justify-content: center;
  padding: 0 11px; font-size: 12px; line-height: 1; border-radius: 8px;
}
.vd-head .vd-kind { display: inline-flex; align-items: center; height: 32px; }
.vd-body { padding: 14px 26px; overflow: auto; } /* #893v 左右 26px，与书籍详情页对齐 */
/**
 * R52（用户 2026-12-21）：**「▶ 播放」的定位契约**（三态全由 CSS 保证，不靠 JS 测量）：
 *  ① 简介折叠 ⇒ 右栏内容矮于封面：`margin-top:auto` 把按钮下边缘压到**封面下边缘**；
 *  ② 简介展开 ⇒ 内容把右栏撑高：`auto` 已无剩余空间，按钮**随内容下移**，不再贴封面底；
 *  ③ 再折叠 ⇒ 回到 ①。
 * 关键在「右栏最小高度 = 封面高度」（`--vd-poster-h`）：②③ 的撑高/回位都发生在右栏自身，
 * 而不是靠 `align-items:stretch` 顺带撑出来的等高 —— 后者只要有人给右栏加
 * `max-height`/`overflow`，按钮就永远停在封面底（用户报的正是这个观感）。
 */
.vd-hero { display: flex; gap: 18px; align-items: flex-start; --vd-poster-h: 255px; }
.vd-poster {
  width: 170px; height: var(--vd-poster-h); flex-shrink: 0; /* #893f 高宽比 2:3，且固定高度：简介再长也不把封面拉成细长条 */
  border-radius: 10px; overflow: hidden; background: var(--bg-3);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
}
.vd-poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
.vd-poster.ph { display: flex; align-items: center; justify-content: center; }
.vd-ph-in .t { font-size: 38px; font-weight: 800; color: var(--text-0); }
.vd-ph-in .s { font-size: 12px; color: var(--muted); text-align: center; }
.vd-info { flex: 1; min-width: 0; min-height: var(--vd-poster-h); display: flex; flex-direction: column; }
.vd-title { margin: 0 0 8px; font-size: 19px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.vd-meta { font-size: 12.5px; color: var(--muted); line-height: 1.8; }
.vd-act { display: flex; gap: 10px; margin-top: auto; padding-top: 14px; flex-wrap: wrap; }
.vd-sec-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 18px 0 8px; }
.vd-sec-head h3 { margin: 0; font-size: 15px; }
/* ③-1 选集筛选 + 正序/倒序（右侧） */
.vd-ep-filter {
  width: 140px; flex: none; padding: 4px 8px; border-radius: 7px;
  background: var(--bg-3); border: 1px solid var(--line); color: var(--text-0);
  font-family: var(--font); font-size: 12px; outline: none;
}
.vd-ep-filter:focus { border-color: var(--acc-dim); }
.vd-order { display: flex; align-items: center; gap: 6px; flex: none; user-select: none; }
.vd-order-label { font-size: 11px; color: var(--faint); }
.vd-order-label.on { color: var(--text-0); font-weight: 600; }
/* 开关（手写 button+span：`<input type="range">` 在 Vue 里 v-model 不自动转数字） */
.vd-switch {
  width: 34px; height: 18px; border-radius: 999px; padding: 2px; flex: none;
  border: 1px solid var(--line); background: var(--bg-3); cursor: pointer;
  display: inline-flex; align-items: center; transition: background var(--dur-2), border-color var(--dur-2);
}
.vd-knob { width: 12px; height: 12px; border-radius: 50%; background: var(--muted); transition: transform var(--dur-2), background var(--dur-2); }
.vd-switch.on { background: var(--brand-soft); border-color: var(--brand); }
.vd-switch.on .vd-knob { background: var(--brand); transform: translateX(16px); }
.vd-lines { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.vd-line-label { font-size: 12px; color: var(--muted); }
.vd-chip {
  padding: 4px 9px; border-radius: 999px; cursor: pointer;
  background: var(--bg-2); border: 1px solid var(--border);
  color: var(--text-1); font-size: 12px; font-family: var(--font);
}
.vd-chip .n { color: var(--faint); font-size: 11px; }
.vd-chip.on { background: var(--brand-soft); border-color: var(--brand); color: #fff; }
/* `#893t` 影视详情目录固定 **5 列**（用户要求；此前 auto-fill 110px 在宽浮层下成了 7 列） */
.vd-eps { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; }
@media (max-width: 760px) { .vd-eps { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
/**
 * R51b（用户截图）：简介**按行裁剪**（3 行，切在行边界），并**去掉覆盖式渐变** ——
 * 原来 `max-height:92px` + 底部 28px 渐变会把第 2/3 行文字压暗，看起来「显示不清」。
 * 溢出判定见脚本里的 `measureIntro()`（`scrollHeight - clientHeight`，行裁剪同样成立）。
 */
.vd-intro {
  position: relative;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3;
  overflow: hidden;
}
.vd-intro.open { display: block; -webkit-line-clamp: unset; overflow: visible; }
.vd-intro-toggle {
  align-self: flex-start; margin-top: 6px; padding: 0 2px; border: 0; background: none; cursor: pointer;
  font-size: 12px; color: var(--acc); height: 22px; line-height: 22px;
}
.vd-intro-toggle:hover { text-decoration: underline; }
/* 「没有匹配」提示要占满整行（否则会被当成一个网格单元挤在角落） */
.vd-eps .empty { grid-column: 1 / -1; }
.vd-ep {
  padding: 9px 10px; border-radius: 8px;
  background: var(--bg-1); border: 1px solid var(--border);
  color: var(--text-1); font-size: 12.5px; cursor: pointer;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: var(--font);
}
.vd-ep:hover { border-color: var(--brand); color: #fff; background: var(--brand-soft); }
@media (max-width: 760px) {
  .vd-hero { flex-direction: column; --vd-poster-h: 210px; }
  .vd-poster { width: 140px; }
  /* R52：单列时按钮本来就在封面下方，不能再吃「等高留白」（否则折叠态也会凭空多出一截空） */
  .vd-info { min-height: 0; }
}
</style>
