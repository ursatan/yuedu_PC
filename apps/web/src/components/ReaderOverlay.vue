<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import { useReaderStore, itemKey } from '../stores/reader';
import { useAudioStore, type AudioChapter } from '../stores/audio';
// 视频播放浮窗（Legado 视频类源的目录即播放列表 —— 用户要求「点目录项直接切播放页」）
import { usePlayerStore } from '../stores/player';
import RichIntro from './RichIntro.vue';
// 通用媒体播放器（artplayer + hls.js）：m3u8 在 Chromium 里必须靠 hls.js 解封装
import MediaPlayer from './MediaPlayer.vue';
// 「加入书架」对话框（用户实测 ①-3：选现有分组 / 就地新建分组）
import AddToShelfDialog from './AddToShelfDialog.vue';

const r = useReaderStore();
const audio = useAudioStore();
const player = usePlayerStore();
import { computed, ref, watch } from 'vue';

// 图片/封面统一走服务端代理（防盗链 + 解密 + 动图透传）——见 utils/img.ts
import { imgSrc } from '../utils/img';
// 漫画模式：kind=image 时段落即图片 URL，整宽渲染
const isComic = computed(() => r.detail?.kind === 'image');
// 图片展示样式（引擎按 Legado imageStyle 归一：FULL 整宽 / SINGLE 单图逐屏 / TEXT 占位 / DEFAULT 跟随）
const comicStyle = computed(() => (r.chapter?.imageStyle ?? 'FULL').toUpperCase());
const showImages = computed(() => comicStyle.value !== 'TEXT');

// 图片/封面/媒体一律走服务端代理（`imgSrc`，见 utils/img.ts）：
//  · 防盗链靠**源自己的 Referer/UA/Cookie**（服务端按源 header 规则解析）；
//  · 源声明的图片二次解密（Legado imageDecode / coverDecodeJs）由服务端按 `sid` 决定，
//    前端不再自己判断 `imageDecode`（少一处会漂移的分支）；
//  · 动图（gif/webp/avif）原字节透传 + 按魔数纠正 content-type。
// ⚠️ 图片兜底映射必须按 **图片 URL** 索引，不能按数组下标：
// 按下标时换章/换书后旧下标仍命中上一章（甚至另一本漫画）的代理 URL →
// 「新章节显示旧图片、新图只能追加在后面」的串位 bug。
const imgOverride = ref<Record<string, string>>({});
// 正文图：**主路走服务端代理**（防盗链 Referer + 源图片解密 + 动图原样透传），
// 代理仍失败才回退直连（例如服务端不可用时至少还能试一下裸连），最后隐藏。
const srcOf = (p: string) => imgOverride.value[p] ?? imgSrc(p, { sourceId: r.sourceId });
function onImgError(p: string, ev: Event) {
  if (!imgOverride.value[p]) {
    imgOverride.value[p] = p; // 代理失败 → 回退直连
  } else {
    (ev.target as HTMLImageElement).style.visibility = 'hidden';
  }
}

// 换章后滚动容器回到顶部（否则新章内容从上次的滚动位置开始 → 看起来像「新图接在旧图后面」）
const bodyEl = ref<HTMLElement | null>(null);
watch(
  () => r.chapter,
  () => {
    if (bodyEl.value) bodyEl.value.scrollTop = 0;
  },
);
// 媒体模式：音频/视频/文件类书源，章节即一个媒体直链
/**
 * ⚠️ **不能只看 `detail.kind`**（2026-09-25 修，用户报「🎬🔞麻豆传媒AI 点目录未唤起播放器」）。
 *
 * 该源 `bookSourceType=0`（文本）⇒ `detail.kind` 是普通书籍；**但 `content` 产出的却是
 * m3u8 直链**（引擎已按「内容形态」把它归到 `media`，见 `extractFromRaw` 的媒体救援注释）。
 * 旧判断只看 kind ⇒ 整块播放器**根本不渲染**，用户点完目录什么都看不到（连错误提示都没有）。
 * 现在：`kind` 命中媒体类 **或** 本章真的带 `media.url` ⇒ 都进媒体分支 ——
 * 与引擎那条「类型标记不可信，看内容形态」是同一个原则。
 */
const isMedia = computed(
  () => ['audio', 'video', 'file'].includes(r.detail?.kind ?? '') || !!r.chapter?.media?.url,
);
/** 播放器报上来的错误（换章时清空，否则上一章的错误会挂在新章上） */
const mediaErr = ref('');
/**
 * 「加入书架」对话框（用户实测 ①-3）。
 * 未在书架 → 点按钮弹对话框（选分组 / 新建分组 / 取消 / 确认加入）；
 * 已在书架 → 保持原来的「移出书架」一键行为（改分组请到书架卡片的「⇄ 分组」）。
 */
const addShelfOpen = ref(false);
function onAddToShelf(groupId: number): void {
  r.addToShelf(groupId);
  addShelfOpen.value = false;
}

/**
 * 是否「视频类」媒体（决定交给播放浮窗还是内嵌阅读）。
 *
 * 判据刻意宽松：只要有 `media.url`、不是文件类、且格式不是纯音频 ⇒ 当视频处理。
 * 因为**源类型标记不可信**（`bookSourceType=0` 的文本源正文可能就是 m3u8，如麻豆），
 * 而且 `format` 可能是 `unknown`（路径与 query 都没有扩展名）。
 */
function isVideoMedia(m?: { url?: string; format?: string } | null): boolean {
  if (!m?.url) return false;
  if (r.detail?.kind === 'file') return false; // 文件类给「下载/打开」入口，不进播放器
  return m.format !== 'audio';
}

/**
 * 用当前详情的**目录**打开视频播放浮窗（目录 ⇒ 播放列表）。
 *
 * 为什么视频不再内嵌在阅读页里（用户 2026-09-25 要求）：
 * 视频要的是「选集切换 + 大画面 + 进度条」，内嵌在详情浮层的正文区里既小又别扭；
 * 而音频那条路早就统一交给浮窗了（见下），现在把视频也统一过去 ——
 * 于是「点目录项」在三类源里行为一致：音频 → 音频浮窗，视频 → 播放浮窗，文本/漫画 → 内嵌。
 */
function openPlayerAt(i: number): void {
  const d = r.detail;
  if (!d || !r.it0) return;
  const chapters = d.chapters ?? [];
  const items = chapters
    .filter((c) => !c.isVolume) // 卷标题行没有正文/播放页，与阅读器「跳过卷」一致
    .map((c) => ({ title: c.title, payload: c.payload }));
  if (!items.length) return;
  player.openSession({
    mode: 'content',
    sourceId: r.sourceId,
    title: d.title ?? '',
    ...(d.cover ? { cover: d.cover } : {}),
    items,
    index: readableIdxOf(chapters, Math.max(0, i)),
    ...(r.it0.payload ? { vodPayload: r.it0.payload } : {}),
  });
}

watch(
  () => r.chapter,
  (ch) => {
    mediaErr.value = '';
    if (!ch || !r.it0) return;
    if (isAudio.value) return; // 音频由下面那条 watch 处理
    /**
     * **类型标记不可信**（与引擎同一条原则）：源声明是文本源、详情也是普通书籍，
     * 但正文加载出来才发现是媒体直链（🎬🔞麻豆传媒AI 就是这种）⇒ 此时才转交播放浮窗。
     * 转交后 `r.reset()` 让浮层退回目录态（否则会内嵌一个没人看的小播放器）。
     */
    if (isVideoMedia(ch.media)) {
      openPlayerAt(r.chapterIdx);
      r.reset();
    }
  },
);

/* ---- 音频源（bookSourceType=1）：目录即播放列表，播放交给全局浮窗播放器 ----
 *
 * 为什么不在这个浮层里放 `<audio>`：用户要求「浮窗常驻 + 切路由不停播」，
 * 而本浮层是**会被关闭的**（Esc / 点遮罩 / 关闭按钮），播放器放在里面
 * 必然出现「关掉浮层音乐就停」。所以这里只做**分流**：把详情与目录交给
 * `stores/audio.ts`（全局唯一媒体元素），浮层本身退回目录态。
 */
const isAudio = computed(() => r.detail?.kind === 'audio');
/** 当前浮层里的书 == 浮窗正在播的书 */
const playingThis = computed(() => {
  if (!audio.book || !r.it0) return false;
  try {
    return audio.book.key === itemKey(r.sourceId, r.it0.payload);
  } catch {
    return false;
  }
});

/** 目录下标（含卷标题行）→ 播放列表下标（卷不入列表，必须重算） */
function readableIdxOf(chs: Array<{ isVolume?: boolean }>, target: number): number {
  let n = 0;
  for (let i = 0; i < chs.length && i < target; i++) if (!chs[i]!.isVolume) n += 1;
  return n;
}

function audioBookOpts() {
  const d = r.detail;
  const author = d?.subtitle ?? d?.author;
  return {
    sourceId: r.sourceId,
    payload: r.it0?.payload ?? {},
    title: d?.title ?? '',
    ...(d?.cover ? { cover: d.cover } : {}),
    ...(author ? { author } : {}),
    chapters: (d?.chapters ?? []) as AudioChapter[],
  };
}

/**
 * 单章播放（目录第 i 项）。
 *
 * 注：原先还有一个「▶ 播放全部」按钮（用户 2026-09-25 要求去掉）——
 * 点目录项本身就进播放器了，那个按钮只是让用户多按一次。
 */
function playChapter(i: number): void {
  if (!r.detail || !r.it0) return;
  const chs = r.detail.chapters ?? [];
  void audio.playBook({ ...audioBookOpts(), startIdx: readableIdxOf(chs, Math.max(0, i)) });
}

/**
 * 目录点击 —— 三类源行为统一（用户 2026-09-25 要求「点目录项就直接进播放器」）：
 *   · 音频源 → **音频浮窗**（直接播，不需要先点「播放全部」）
 *   · 视频源 → **视频播放浮窗**（目录即播放列表）
 *   · 其余（文本/漫画）→ 内嵌阅读
 */
function onTocClick(ch: { title: string; payload: unknown }, i: number): void {
  if (isAudio.value) {
    playChapter(i);
    return;
  }
  if (r.detail?.kind === 'video') {
    openPlayerAt(i);
    return;
  }
  void r.openChapter(ch);
}

/**
 * ③-1 **目录筛选 + 正序/倒序**（用户实测：上千章的书很需要）。
 *
 * ⚠️ 展示列表必须**带上原始下标**：`onTocClick(ch, i)` 里的 `i` 是**含卷标题行的目录下标**
 * （音频播放列表／影视选集都用它换算），一旦按筛选结果重新编号就会点错章。
 * 所以这里返回 `{ ch, i }`，模板用 `i` 而不是 `v-for` 的下标。
 *
 * 不做「只渲染前 N 条」的窗口化：实测 2170 个项目渲染只要 ~180ms（见探针 `probe-toc-render.mjs`），
 * 而窗口化会让「滚动到第 1500 章」这种操作变复杂 —— 没量到收益就不加。
 */
const tocFilter = ref('');
const tocDesc = ref(false);
const tocList = computed(() => {
  const chs = r.detail?.chapters ?? [];
  const kw = tocFilter.value.trim().toLowerCase();
  const idx = chs.map((ch, i) => ({ ch, i }));
  const filtered = kw ? idx.filter(({ ch }) => String(ch.title ?? '').toLowerCase().includes(kw)) : idx;
  return tocDesc.value ? filtered.slice().reverse() : filtered;
});

/** 「刷新中」闸门（两个刷新动作共用 —— 同一时刻只允许一个在飞） */
const refreshing = ref(false);

/**
 * ① **详情页刷新 ≠ 阅读页刷新**（用户 2026-09-27 要求两者隔离）。
 *
 * 同一个浮层里有两个语义完全不同的视图，之前那个「↻ 刷新」在两个视图里都去重拉详情+目录：
 *   · **目录视图**（`r.chapter` 为空）→ 重拉**详情 + 目录**（源改了章节表/简介时用）；
 *   · **正文视图**（有 `r.chapter`）→ **只重拉当前这一章的正文**（正文取空了、站点临时抖、
 *     反爬页混进来时用）。此时若还去重拉目录，既浪费一次慢请求，又会把阅读位置搅乱。
 *
 * 两个动作**都不重置上下文**：目录刷新不动当前章节，正文刷新不动 `chapterIdx`。
 */
async function reloadDetail(): Promise<void> {
  const it = r.it0;
  if (!it || refreshing.value) return;
  refreshing.value = true;
  try {
    await r.loadDetail(it);
  } finally {
    refreshing.value = false;
  }
}

/**
 * 重拉**当前章正文**：走与「点目录」完全相同的那条路径（`openChapter` 内已含
 * 图片源/媒体源/`ruleContent` 为空等全部分支），所以刷新后的行为与重新点一次这一章一致。
 */
async function reloadChapter(): Promise<void> {
  if (refreshing.value) return;
  const chs = r.detail?.chapters ?? [];
  const ch = chs[r.chapterIdx];
  if (!ch) return;
  refreshing.value = true;
  try {
    await r.openChapter(ch);
  } finally {
    refreshing.value = false;
  }
}

/** 头部「↻」按钮的唯一入口：按当前视图分流（文案与 title 也随之变，避免用户误判） */
async function onRefresh(): Promise<void> {
  if (r.chapter) await reloadChapter();
  else await reloadDetail();
}
const refreshLabel = computed(() => (refreshing.value ? '⟳ 刷新中…' : r.chapter ? '↻ 刷新正文' : '↻ 刷新详情'));
const refreshHint = computed(() => (r.chapter ? '重新加载当前章正文（不动目录与阅读位置）' : '重新加载详情与目录（不动阅读位置）'));

/**
 * 音频源：所有「打开正文」的入口（卡片「阅读」= readFirst、书架续读、换源）
 * 最终都会落到 `openChapter`。在这里统一改道给播放器，浮层退回目录 ——
 * 三个入口行为一致，不必在每个视图里各写一份分流。
 */
watch(
  () => [isAudio.value, r.chapter] as const,
  ([isA, ch]) => {
    if (!isA || !ch || !r.it0) return;
    playChapter(Math.max(0, r.chapterIdx));
    r.reset();
  },
);

// 翻页快捷键（浮层打开时生效）：←/→ 上下章、空格/PageDown 下一章、Esc 关闭、+/- 字号
function onKey(e: KeyboardEvent) {
  if (!r.open) return;
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  const lastIdx = (r.detail?.chapters?.length ?? 0) - 1;
  switch (e.key) {
    case 'ArrowLeft':
    case 'PageUp':
      if (r.chapter && r.chapterIdx > 0) { e.preventDefault(); r.chOffset(-1); }
      break;
    case 'ArrowRight':
    case 'PageDown':
    case ' ':
      if (r.chapter && r.chapterIdx < lastIdx) { e.preventDefault(); r.chOffset(1); }
      break;
    case 'Escape':
      e.preventDefault();
      if (r.chapter) r.reset();
      else r.close();
      break;
    case '+':
    case '=':
      if (r.chapter) { e.preventDefault(); r.setFont(Math.min(26, r.readerFont + 1)); }
      break;
    case '-':
    case '_':
      if (r.chapter) { e.preventDefault(); r.setFont(Math.max(12, r.readerFont - 1)); }
      break;
  }
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="se-mask" v-if="r.open" @click.self="r.close()">
    <div class="se-panel">
      <div class="se-head">
        <strong>{{ r.detail?.title || (r.detailLoading ? '加载中…' : '详情') }}</strong>
        <span class="se-kind" v-if="r.detail?.subtitle || r.detail?.author">{{ r.detail?.subtitle || r.detail?.author }}</span>
        <!-- 加入书架：弹「选分组」对话框（①-3）；已在书架则一键移出 -->
        <button v-if="!r.inCurrentShelf" class="btn mini" @click="addShelfOpen = true">加入书架</button>
        <button v-else class="btn mini" @click="r.toggleShelf()">移出书架</button>
        <button class="btn mini" @click="r.openSwitch()">换源</button>
        <span style="flex: 1"></span>
        <button class="btn mini" v-if="r.chapter" @click="r.reset()">返回目录</button>
        <!-- ① 刷新按钮：**按视图分流** —— 目录视图刷新详情/目录，正文视图只刷新正文
             （用户 2026-09-27 要求两者隔离；实现见 script 的 onRefresh） -->
        <button
          class="btn mini" :disabled="refreshing || r.detailLoading"
          :title="refreshHint"
          @click="onRefresh()"
        >{{ refreshLabel }}</button>
        <button class="btn mini" @click="r.close()">关闭</button>
      </div>
      <div class="se-body" ref="bodyEl">
        <div v-if="r.detailErr" class="err-text" style="margin-bottom: 8px">{{ r.detailErr }}</div>

        <!-- 正文 -->
        <template v-if="r.chapter">
          <div class="rd-toolbar">
            <button class="btn mini" :disabled="r.chapterIdx <= 0" @click="r.chOffset(-1)">上一章</button>
            <button class="btn mini" @click="r.setFont(Math.max(12, r.readerFont - 1))">A-</button>
            <button class="btn mini" @click="r.setFont(Math.min(26, r.readerFont + 1))">A+</button>
            <button class="btn mini" @click="r.setTheme(r.readerTheme === 'dark' ? 'sepia' : 'dark')">
              {{ r.readerTheme === 'dark' ? '☀ 日间' : '🌙 夜间' }}
            </button>
            <span class="rd-pos">{{ r.chapterIdx + 1 }} / {{ r.detail?.chapters?.length ?? 0 }}</span>
            <button class="btn mini" :disabled="r.chapterIdx >= (r.detail?.chapters?.length ?? 0) - 1" @click="r.chOffset(1)" title="快捷键 →">下一章 →</button>
          </div>
          <h3 class="rd-chapter">{{ r.chapter.title }}</h3>
          <div v-if="isMedia" class="rd-media">
            <!-- 音频源不走这里：`openChapter` 已被改道给全局浮窗播放器（见 script 里的 watch）。
                 这一段是防御性提示 —— 万一有时序让浮层先进了正文，用户也能一键转交。 -->
            <div v-if="r.detail?.kind === 'audio'" class="rd-media-go">
              <span>🎧 音频由右下角「浮窗播放器」播放（关掉本浮层也不会中断）</span>
              <button class="btn mini primary" @click="onTocClick(r.chapter, r.chapterIdx)">▶ 在浮窗播放本章</button>
            </div>
            <!-- 文件类：直接给下载/打开入口（浏览器不播 .zip/.txt 这类） -->
            <template v-else-if="r.detail?.kind === 'file' && r.chapter.media?.url">
              <a class="btn" :href="r.chapter.media.url" target="_blank" rel="noopener">下载 / 打开文件</a>
            </template>
            <!-- 视频 / m3u8 / 以及「文本源但正文是媒体直链」（麻豆传媒AI 这类）：统一交给通用播放器 -->
            <MediaPlayer
              v-else-if="r.chapter.media?.url"
              :src="r.chapter.media.url"
              :alternatives="r.chapter.media.alternatives"
              :format="r.chapter.media.format"
              :source-id="r.sourceId"
              :referer="r.chapter.media.headers?.['Referer']"
              @error="mediaErr = $event"
            />
            <p v-else class="err-text">未取到媒体地址</p>
            <p v-if="mediaErr" class="err-text">{{ mediaErr }}</p>
            <details v-if="r.chapter.subContent" class="rd-sub">
              <summary>{{ r.detail?.kind === 'video' ? '弹幕' : '歌词 / 附加内容' }}</summary>
              <pre class="rd-sub-body">{{ r.chapter.subContent }}</pre>
            </details>
            <p class="rd-chapter" style="margin-top: 10px">{{ r.chapter.title }}</p>
          </div>
          <div v-else-if="isComic" class="rd-content rd-comic" :class="{ single: comicStyle === 'SINGLE' }">
            <template v-if="showImages">
              <img
                v-for="(p, i) in r.chapter.paragraphs" :key="p + '#' + i" :src="srcOf(p)" loading="lazy" decoding="async" alt=""
                @error="onImgError(p, $event)"
              />
            </template>
            <!-- imageStyle=TEXT：不加载图片，仅按文本占位（对齐 Legado imgStyleText） -->
            <p v-else v-for="(p, i) in r.chapter.paragraphs" :key="'t' + i" class="rd-imgtext">[图] {{ p }}</p>
            <p v-if="!r.chapter.paragraphs?.length" class="err-text">本话图片加载为空</p>
          </div>
          <div v-else class="rd-content" :class="'rd-' + r.readerTheme" :style="{ fontSize: r.readerFont + 'px' }">
            <p v-for="(p, i) in r.chapter.paragraphs" :key="i">{{ p }}</p>
            <!-- 副内容（ContentRule.subContent）：歌词 / 弹幕 / 附加段落 -->
            <details v-if="r.chapter.subContent" class="rd-sub">
              <summary>附加内容</summary>
              <pre class="rd-sub-body">{{ r.chapter.subContent }}</pre>
            </details>
          </div>

          <!-- 底部翻章栏：漫画/长文滚到底后无需再回顶部找按钮 -->
          <div class="rd-toolbar rd-toolbar-bottom">
            <button class="btn mini" :disabled="r.chapterIdx <= 0" @click="r.chOffset(-1)">← 上一章</button>
            <span class="rd-pos">{{ r.chapterIdx + 1 }} / {{ r.detail?.chapters?.length ?? 0 }}</span>
            <button
              class="btn mini"
              :disabled="r.chapterIdx >= (r.detail?.chapters?.length ?? 0) - 1"
              @click="r.chOffset(1)"
            >下一章 →</button>
          </div>
        </template>

        <!-- 详情 + 目录 -->
        <template v-else-if="r.detail">
          <div class="rd-head">
            <img
              v-if="r.detail.cover"
              :src="imgSrc(r.detail.cover, { sourceId: r.sourceId, cover: true })"
              class="rd-cover" alt="" loading="lazy" decoding="async"
              @error="($event.target as HTMLImageElement).style.display = 'none'"
            />
            <div style="min-width: 0">
              <div class="rd-title">{{ r.detail.title }}</div>
              <div class="sub" v-if="r.detail.subtitle || r.detail.author">{{ r.detail.subtitle || r.detail.author }}</div>
              <div class="meta-grid" v-if="r.detail.meta && Object.keys(r.detail.meta).length">
                <span v-for="(v, k) in r.detail.meta" :key="k" class="meta-item" v-show="v"><b>{{ k }}</b>{{ v }}</span>
              </div>
              <div class="tag-row" v-if="r.detail.tags && r.detail.tags.length">
                <span v-for="t in r.detail.tags" :key="t" class="tag">{{ t }}</span>
              </div>
              <!-- 简介：引擎契约字段是 summary（历史别名 intro）——曾经只读 intro → 简介永不显示。
                   渲染交给 RichIntro：普通简介走「纯文本 + pre-wrap」（保住 formatIntro 还原的换行，⑤）；
                   以 `<useweb>`/`<usehtml>` 开头的富文本走沙箱 iframe（对齐 Legado 的 WebView，②）。 -->
              <RichIntro v-if="r.detail.summary || r.detail.intro" :text="r.detail.summary || r.detail.intro" />
            </div>
          </div>
          <div class="rd-toc-head">
            <h3 class="rd-chapter">目录（{{ r.detail.chapters?.length ?? 0 }} 章）</h3>
            <span v-if="isAudio" class="rd-toc-tip">🎧 点任意目录项即开始播放</span>
            <span v-else-if="r.detail.kind === 'video'" class="rd-toc-tip">🎬 点任意目录项即开始播放</span>
            <span v-if="isAudio && playingThis" class="rd-toc-tip">
              ▶ 正在右下角浮窗播放 · {{ audio.index + 1 }}/{{ audio.tracks.length }}
            </span>
            <span style="flex: 1"></span>
            <!-- ③-1 筛选 + 正序/倒序（右侧） -->
            <input
              v-model="tocFilter" class="rd-toc-filter" type="search"
              :placeholder="`筛选章节（共 ${r.detail.chapters?.length ?? 0}）`"
            />
            <div class="rd-order" :title="tocDesc ? '当前：倒序（最新的在前）' : '当前：正序（第 1 章在前）'">
              <span class="rd-order-label" :class="{ on: !tocDesc }">正序</span>
              <button
                class="rd-switch" :class="{ on: tocDesc }" role="switch" :aria-checked="tocDesc"
                @click="tocDesc = !tocDesc"
              ><span class="rd-knob"></span></button>
              <span class="rd-order-label" :class="{ on: tocDesc }">倒序</span>
            </div>
          </div>
          <div class="rd-toc">
            <template v-for="({ ch, i }) in tocList" :key="i">
              <!-- 卷标题行（TocRule.isVolume）：分节标题，无正文页 -->
              <div v-if="ch.isVolume" class="rd-ch rd-vol" :data-tip="ch.title">{{ ch.title }}</div>
              <!-- ② 长章节名会被省略号截断 ⇒ `data-tip` 悬停显示全名（全局 HoverTip，
                   只在真被截断时才弹；见 components/HoverTip.vue） -->
              <button
                v-else class="rd-ch"
                :class="{ 'is-cur': isAudio ? (playingThis && audio.index === readableIdxOf(r.detail.chapters ?? [], i)) : r.chapterIdx === i }"
                :disabled="!isAudio && r.contentLoading" :data-tip="ch.title" @click="onTocClick(ch, i)"
              >
                <span class="t">{{ ch.title }}</span>
                <span v-if="ch.tag" class="tag">{{ ch.tag }}</span>
                <span v-if="ch.isVip" class="badge vip">VIP</span>
                <span v-if="ch.isPay" class="badge pay">付费</span>
              </button>
            </template>
            <div v-if="!tocList.length" class="empty">没有匹配「{{ tocFilter }}」的章节</div>
          </div>
        </template>

        <div v-if="r.contentLoading || r.detailLoading" class="empty">加载中…</div>

        <!-- 换源面板 -->
        <div v-if="r.switchOpen" class="switch-panel">
          <h3 class="rd-chapter">换源（{{ r.switchResults.length }} 个结果）</h3>
          <div v-if="r.switching" class="empty">搜索中…</div>
          <div v-for="(s, i) in r.switchResults" :key="i" class="sw-item" @click="r.switchTo(s)">
            {{ s.title }} <span class="sw-src">{{ s.sourceId.slice(0, 40) }}</span>
          </div>
          <div v-if="!r.switching && !r.switchResults.length" class="empty">没有其它源的版本</div>
        </div>
      </div>
    </div>

    <!-- 加入书架：选分组 / 就地新建分组（①-3） -->
    <AddToShelfDialog
      v-if="addShelfOpen"
      title="加入书架"
      :book-title="r.detail?.title"
      @confirm="onAddToShelf"
      @close="addShelfOpen = false"
    />
  </div>
</template>

<style scoped>
.se-mask {
  position: fixed; inset: 0; z-index: 1000;
  background: rgba(0, 0, 0, 0.6);
  display: flex; align-items: flex-start; justify-content: center;
  padding: 4vh 16px;
}
.se-panel {
  width: min(920px, 100%); max-height: 92vh;
  display: flex; flex-direction: column;
  background: var(--bg-1); border: 1px solid var(--border-strong);
  border-radius: var(--r); box-shadow: var(--shadow);
  animation: fadein 0.18s ease;
}
.se-head {
  display: flex; gap: 8px; align-items: center;
  padding: 12px 16px; border-bottom: 1px solid var(--border);
}
.se-head strong { font-size: 15px; }
.se-kind { font-size: 12px; color: var(--muted); }
.se-body { padding: 14px 18px; overflow: auto; }
.rd-head { display: flex; gap: 14px; margin-bottom: 12px; }
.rd-title { font-weight: 700; font-size: 17px; }
.sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
/* 简介的样式已移入 RichIntro（需要 pre-wrap 与 iframe 两种形态）；本类不再使用 */

.meta-grid { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 6px; }
.meta-item { font-size: 12px; color: var(--muted); }
.meta-item b { color: var(--faint); margin-right: 4px; font-weight: 500; }
.rd-cover { width: 96px; height: 130px; object-fit: cover; border-radius: 8px; background: var(--bg3); flex: none; }
.rd-chapter { font-size: 13px; color: var(--muted); margin: 14px 0 8px; }
/* 目录标题行 + 音频源操作（播放全部 / 正在播放提示） */
.rd-toc-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.rd-toc-head .rd-chapter { margin: 14px 0 8px; }
.rd-toc-tip { font-size: 11.5px; color: var(--muted); margin-left: auto; }
.rd-media-go { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; font-size: 12.5px; color: var(--muted); }
.rd-toolbar { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; flex-wrap: wrap; }
.rd-toolbar-bottom { margin: 16px 0 4px; padding-top: 12px; border-top: 1px solid var(--border); }
.rd-pos { font-size: 12px; color: var(--faint); margin: 0 auto; font-family: var(--mono); }
.rd-content { line-height: 1.9; }
.rd-ch.rd-vol { color: var(--muted, #8a8f98); font-weight: 600; text-align: left; cursor: default; background: transparent; border-left: 3px solid var(--line, #2a2d34); padding: 6px 8px; }
.rd-ch .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rd-ch .tag { color: var(--muted, #8a8f98); font-size: 11px; margin-left: 6px; }
.rd-ch .badge { font-size: 10px; padding: 0 4px; border-radius: 3px; margin-left: 4px; }
.rd-ch .badge.vip { background: #b8860b; color: #fff; }
.rd-ch .badge.pay { background: #a33; color: #fff; }
.rd-ch.is-cur { outline: 1px solid var(--accent, #4c8bf5); }
.rd-sub { margin-top: 14px; opacity: .85; }
.rd-sub summary { cursor: pointer; font-size: 12px; }
.rd-sub-body { white-space: pre-wrap; font-size: .9em; line-height: 1.7; }
.rd-media { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
/* gap:0 + 图片 display:block —— 逐图之间不留任何细缝（此前 2px 会看到一条线） */
.rd-comic { display: flex; flex-direction: column; gap: 0; line-height: 0; font-size: 0; }
/* SINGLE：一屏一张图（滚动吸附，对齐 Legado imgStyleSingle） */
.rd-comic.single { scroll-snap-type: y mandatory; }
.rd-comic.single img { min-height: 92vh; object-fit: contain; scroll-snap-align: start; }
.rd-imgtext { opacity: .7; word-break: break-all; }
.rd-comic img { width: 100%; height: auto; display: block; background: #111; min-height: 60px; vertical-align: top; }
.rd-dark { color: var(--text-0); }
.rd-sepia { color: #5b4636; background: #f4ecd8; border-radius: 8px; padding: 16px; }
.rd-content p { margin: 0 0 14px; text-indent: 2em; }
.rd-toc { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 6px; max-height: 46vh; overflow: auto; }
/* 「没有匹配的章节」要占满整行（否则被当成一个网格单元挤在角落） */
.rd-toc .empty { grid-column: 1 / -1; }
.rd-ch {
  text-align: left; font-size: 13px; cursor: pointer;
  background: var(--bg2); color: var(--text-1);
  border: 1px solid var(--border); border-radius: 6px; padding: 7px 10px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.rd-ch:hover:not(:disabled) { border-color: var(--acc-dim); color: var(--text-0); }

/* ③-1 目录筛选 + 正序/倒序（右侧） */
.rd-toc-filter {
  width: 150px; flex: none; padding: 5px 8px; border-radius: 7px;
  background: var(--bg-3); border: 1px solid var(--line); color: var(--text-0);
  font-family: var(--font); font-size: 12px; outline: none;
}
.rd-toc-filter:focus { border-color: var(--acc-dim); }
.rd-order { display: flex; align-items: center; gap: 6px; flex: none; user-select: none; }
.rd-order-label { font-size: 11px; color: var(--faint); }
.rd-order-label.on { color: var(--text-0); font-weight: 600; }
/* 开关（手写 button+span：`<input type="range">` 在 Vue 里 v-model 不自动转数字） */
.rd-switch {
  width: 34px; height: 18px; border-radius: 999px; padding: 2px; flex: none;
  border: 1px solid var(--line); background: var(--bg-3); cursor: pointer;
  display: inline-flex; align-items: center; transition: background 0.16s, border-color 0.16s;
}
.rd-knob { width: 12px; height: 12px; border-radius: 50%; background: var(--muted); transition: transform 0.16s, background 0.16s; }
.rd-switch.on { background: var(--brand-soft); border-color: var(--brand); }
.rd-switch.on .rd-knob { background: var(--brand); transform: translateX(16px); }
.rd-ch:disabled { opacity: 0.6; }
.switch-panel { background: var(--bg-0); border: 1px solid var(--border); border-radius: 8px; padding: 10px; margin-top: 10px; max-height: 40vh; overflow: auto; }
.sw-item { padding: 6px 8px; font-size: 13px; color: var(--text-1); cursor: pointer; border-bottom: 1px solid var(--border); border-radius: 6px; }
.sw-item:hover { background: var(--bg3); }
.sw-src { color: var(--faint); font-size: 11px; margin-left: 8px; font-family: var(--mono); }
</style>
