import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import { inferPlayFormat, mediaFromRaw } from '@yuedu/core/media-extract';
import { usePlayerStore } from '../stores/player';
import { toast } from '../toast';
import { fetchWebPage } from '../utils/web-doc';
import {
  ensureCurrentItem, sameOriginAlternatives,
  type SniffMediaItem,
} from '../utils/sniff-media';

/* ════════════════════════════════════════════════════════════════════════
 * G 块 **嗅探条 / 手动嗅探**（R12：从 `ReaderOverlay.vue` 原样搬出，行为一字未改）。
 *
 * ## 两条通路（互斥）
 * · **常规嗅探条**：引擎已下发 `chapter.media`（或 NAV / LIVE 桥给出当前页直链）⇒ 底部浮条，
 *   点「▶ 唤起播放器」走 `openSniffPlayer`；
 * · **手动嗅探兜底**（`#1010`）：RSS HTML 正文 + 有真实来源页 + 当前没有直链 ⇒ 一枚「嗅」徽标，
 *   点它后台重取原页 HTML 再抽直链。
 *
 * ## `openSniffPlayer` 的选源顺序（改任何一条都会回归）
 * ① LIVE 桥（页内**实时**挂载，切集即变）> ② NAV 页内嗅探的静态快照 > ③ 章级 `chapter.media`。
 * 章级再分三档：音频章切音频浮窗 / `#441` 单篇多备选（备选即剧集）/ 目录即选集（`openPlayerAt`）
 * 或直链直放（`openDirect`）。
 *
 * ## 为什么判定逻辑在 `utils/sniff-media.ts`
 * 「优先级 / 同源备选 / 归一 / 播放器页」都是纯字符串判定 ⇒ 放纯函数里单测锁住，
 * 这里只做**编排**（读 store、弹浮层、接线）。语义来源见该文件头注释。
 *
 * ## 收缩条（`#355`）
 * 浮出 10s 无操作 ⇒ 向右收缩成「嗅」图标；点图标展开**并**唤起播放器（`expandSniffAndPlay`）。
 * 收缩不卸载（与页眉同一纪律 `#221`）：卸载会改 `scrollHeight` ⇒ 滚动回调 ⇒ 判据翻转 ⇒ 闪烁。
 *
 * ## `#R14` **现状语义（用户 2026-12-17 定稿：本轮不改，只写明）**
 * · **手动嗅探**（`manualSniff`，`#1010`）命中后**直接起播**：取回原页 HTML → `mediaFromRaw`
 *   抽出直链 → 直接 `player.openDirect`（带 `sourceId`/`referer` 走代理）——**不经过 dock**，
 *   也没有「确认后再播」的中间态；
 * · 底部 **dock（嗅探条）只服务自动嗅探**：引擎已下发 `chapter.media`，或 LIVE 桥报上来的
 *   页内直链（`liveSniff`）——它是「自动发现」的呈现位，不是手动嗅探的落点。
 * 若要改成「手动嗅探也先进 dock 让用户确认」，属 UI 行为变更，必须单独小 commit + 一条用例。
 * ════════════════════════════════════════════════════════════════════════ */

/** 嗅探用到的 `reader` store 字段（只读） */
export interface ReaderSniffBook {
  detail?: {
    kind?: string;
    title?: string;
    chapters?: readonly { title?: string; payload?: unknown; isVolume?: boolean }[];
  } | null;
  chapter?: {
    media?: {
      url?: string;
      format?: string;
      alternatives?: string[];
      headers?: Record<string, string>;
    } | null;
    paragraphs?: readonly unknown[] | null;
  } | null;
  chapterIdx: number;
  displayTitle: string;
  sourceId?: string;
  rssArticle?: boolean;
  webDoc?: unknown;
}

/** `navSniffMedia` 的最小形状（= core `mediaFromRaw` 的返回值子集） */
export interface ReaderSniffMedia {
  url?: string;
  format?: string;
  alternatives?: string[];
  headers?: Record<string, string>;
}

/** LIVE 桥消费结果（父页持有，见 `takeLiveMedia`） */
export interface ReaderLiveSniff {
  items: SniffMediaItem[];
  cur: string;
}

export interface ReaderSniffDeps {
  /** 书源状态（只读章节/媒体/标题/源 id） */
  r: ReaderSniffBook;
  /** 全局播放浮窗 store */
  player: ReturnType<typeof usePlayerStore>;
  /** LIVE 桥的当前结果（页内实时挂载地址） */
  liveSniff: Ref<ReaderLiveSniff | null>;
  /** NAV 页内嗅探对当前页 HTML 的提取结果（`navIdx > 0` 才有） */
  navSniffMedia: ComputedRef<ReaderSniffMedia | undefined>;
  /** 嗅探条该显示的地址（三级优先，`utils/sniff-media.ts` 的 `pickSniffUrl`） */
  sniffUrl: ComputedRef<string>;
  /** 当前章是不是 HTML 正文（iframe 分支） */
  isHtmlChapter: ComputedRef<boolean>;
  /** 当前章正文的来源页地址（`chapter.htmlBaseUrl`） */
  pageUrl: ComputedRef<string>;
  /** 当前章原始 HTML（未做阅读模式变换） */
  rawChapterHtml: ComputedRef<string>;
  /** `#643` 内容形态是音频 ⇒ 之后点目录直接进音频浮窗 */
  audioByContent: Ref<boolean>;
  /** 单章播放（音频浮窗） */
  playChapter: (i: number) => void;
  /** 目录即选集（`player.openSession`） */
  openPlayerAt: (i: number, referer?: string) => void;
  /** `#1017` 媒体直链的 Referer 兜底（源 header > 源站点 origin） */
  mediaRefererOf: (m?: { headers?: Record<string, string> }) => string;
}

/** 浮出后 10s 无操作 ⇒ 收缩成「嗅」图标 */
const SNIFF_COLLAPSE_MS = 10_000;

export function useReaderSniff(deps: ReaderSniffDeps) {
  const {
    r, player, liveSniff, navSniffMedia, sniffUrl,
    isHtmlChapter, pageUrl, rawChapterHtml,
    audioByContent, playChapter, openPlayerAt, mediaRefererOf,
  } = deps;

  const manualSniffing = ref(false);
  const sniffCollapsed = ref(false);
  let sniffTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * `#352` **嗅探播放**：直链已在手上（`chapter.media`）。
   *
   * `#374`（用户 2026-10-09）分流为两路 ——「把播放统一到影视源播放器界面」：
   * · **常规详情**（书源/RSS 真详情、目录在手）⇒ `openPlayerAt(当前章)`：
   *   `player.openSession(mode:'content')` —— 目录整个拉进来当**选集列表**，
   *   当前章即嗅探到的媒体章；可上一集/下一集、可刷新重解析。单链接与多链接
   *   （RSS 正文页多选集）从此同一界面。resolve 失败的章由播放器面板展示错误。
   * · **`r.webDoc` 合成详情**（`openWeb`，`#370`）：目录只有该网页一章、跑 content
   *   动作会撞 UNSUPPORTED ⇒ 保持 `openDirect` 直链直放。
   * · 目录为空（openSession 会报「没有可播放的选集」）⇒ 同样回落 openDirect。
   */
  function openSniffPlayer(): void {
    // `#376` **LIVE 嗅探优先** —— 页内观察桥手里有实时挂载地址（页内切过的集都在
    // items 里）：整个交给 openDirect（direct 会话 + 选集列表，resolve 直取零网络）。
    // 实时状态 > 静态快照（navSniffMedia/chapter.media 都可能已是旧集）。
    const live = liveSniff.value;
    if (live?.cur) {
      // cur 理论上总在 items 里（桥的 cur 就取自候选）；上限截断/竞态下可能不在 ⇒ 补进去防「选集列表没有当前集」
      const { items, index: idx } = ensureCurrentItem(live.items, live.cur);
      const curFmt = items[idx]?.format;
      player.openDirect({
        title: r.displayTitle,
        sourceId: r.sourceId, // `#422`：带上源 id ⇒ /api/proxy 才注入源 header（防盗链）
        url: live.cur,
        ...(curFmt ? { format: curFmt } : {}),
        items,
        index: idx,
      });
      return;
    }
    // `#374`：**NAV 页内嗅探优先** —— 嗅探条显示的是当前 NAV 页的直链（`navSniffMedia`），
    // 这里就播它；NAV 页的直链是页级信息，与章级 `chapter.media` 无关 ⇒ 走 openDirect
    // 直链直放（播放器面板自带刷新重载）。判据与 `sniffUrl` 同源，防「显示 A 播 B」。
    const nav = navSniffMedia.value;
    if (nav?.url) {
      player.openDirect({
        title: r.displayTitle,
        sourceId: r.sourceId, // `#422`
        url: nav.url,
        ...(nav.format ? { format: nav.format } : {}),
        ...(nav.alternatives?.length ? { alternatives: nav.alternatives } : {}),
        ...(nav.headers?.['Referer'] ? { referer: nav.headers['Referer'] } : {}),
      });
      return;
    }
    const m = r.chapter?.media;
    if (!m?.url) return;
    /**
     * `#643` **内容形态是音频 ⇒ 切到音频浮窗**（不是视频播放器）。
     *
     * 判据三条同时成立（窄）：`format === 'audio'` + **正文没有文字段落** + 目录多于一章。
     *  · 为什么要第三条：影视源的「单篇 + 多条备选」也走这里，但它 `format` 是 `m3u8`；
     *  · 为什么要「无文字段落」：防止把「正文里插了一条背景音乐」的文本源误判成听书。
     * 命中后记进 `audioByContent`，之后点目录直接进音频浮窗（不必每次都先抓一次正文）。
     */
    if (m.format === 'audio' && !(r.chapter?.paragraphs?.length ?? 0)) {
      audioByContent.value = true;
      playChapter(r.chapterIdx);
      return;
    }
    const d = r.detail;
    const chapters = (d?.chapters ?? []).filter((c) => !c.isVolume);
    /**
     * `#439` **「单篇文章 + 多条备选直链」⇒ 备选就是剧集**（用户实测：影视聚合 / MacCMS 播放页）。
     *
     * 引擎侧（`#438`）已把「整页 hls.js 播放器」的 `vod_play_url`（`集名$直链#集名$直链#…`）
     * 拆成候选：`media.url` = 第 1 集、`media.alternatives` = 第 2…N 集。但前端此前只把
     * `alternatives` 当**兜底播放链**（一个失败换下一个）⇒ 选集条仍只有「章节数」条
     * （用户：「单集嗅探已成功，(需) 嗅探播放列表」）。
     * 这里把备选**提升为可点选集**。
     *
     * ⚠️ 判据必须**只落在「单章会话」**上（`chapters.length <= 1`）—— 用户明确要求
     *   「AGE 的当前 tab 多集进列表、书源类影视源的**目录进选集**都不要动」：
     *   · 目录型（AGE / 书源类影视源）：`chapters.length > 1` ⇒ 判据为假 ⇒ 仍走
     *     `openPlayerAt`（目录即选集）★ 一行未改；
     *   · 多集页（本判据命中）：`alternatives` 与主候选**同源同路径前缀**（MacCMS 同线路的各集），
     *     与「多线路镜像」形态不同 —— 故再要求与主候选同 `origin`，避免把线路当集。
     */
    const sameOriginAlts = sameOriginAlternatives(m.url, m.alternatives ?? []);
    /**
     * `#441` **判据换成「会话是 RSS/WebView 型正文」**（不再是「只有一章」）。
     *
     * 用户实测「12 集只嗅探 2 集」：该会话的详情给了 **2 章** ⇒ 旧判据（`chapters ≤ 1`）为假
     * ⇒ 没走本分支 ⇒ 选集 = 那 2 章（而不是当前播放页的 12 集）。
     * 而「当前这一章」的 `content` 结果就是**这一页的播放列表**（`media.alternatives` = 各集直链）
     * —— 与它有 1 章还是 2 章无关。
     *
     * 保护面（用户明确要求不要动）：
     *  · **书源类影视源「目录即选集」** ⇒ `r.rssArticle === false`（`readFirstDirect`/`openWeb` 才置位）
     *    ⇒ 判据为假，仍走 `openPlayerAt`（目录即选集）★ 一行未改；
     *  · **AGE「当前 tab 多集」** ⇒ 那条路走的是 LIVE 观察桥（`liveSniff` 优先级更高，根本不进来）；
     *    即便走到这里，AGE 的章级 `media` 是**解析页 URL**（无同源备选）⇒ 判据为假。
     *  · **各线路集数可以不同**（用户原话）⇒ 我们列的是**当前页实际给的那条线路**（引擎只把
     *    「像媒体」的候选交出来 —— 真机实测 4 家 MacCMS：候选数 == 该源 `*m3u8` 线路的集数）。
     */
    const episodeLike = !!r.rssArticle && sameOriginAlts.length >= 1;
    // `#1017` 本章的 Referer 兜底只算一次（引擎 headers 优先，缺省用源站点 origin）
    // ⚠️ 变量名不能用 `ref`（会遮蔽 vue 的 `ref`，同函数后续 `ref(...)` 全落 TDZ）
    const mRef = mediaRefererOf(m);
    if (episodeLike) {
      const urls = [m.url, ...sameOriginAlts];
      const items = urls.map((u, i) => {
        const f = inferPlayFormat(u);
        return { url: u, ...(f && f !== 'unknown' ? { format: f } : {}), title: `第${i + 1}集` };
      });
      player.openDirect({
        title: r.displayTitle,
        sourceId: r.sourceId, // `#422`
        url: m.url,
        ...(m.format ? { format: m.format } : {}),
        items,
        index: 0,
        // `#1017` 纯直链章也要带 Referer（缺省用源站点），否则首播会先直连失败一次
        ...(mRef ? { referer: mRef } : {}),
      });
      return;
    }
    const canSession = !r.webDoc && !!d && chapters.length > 0;
    if (!canSession) {
      player.openDirect({
        title: r.displayTitle,
        sourceId: r.sourceId, // `#422`
        url: m.url,
        ...(m.format ? { format: m.format } : {}),
        ...(m.alternatives?.length ? { alternatives: m.alternatives } : {}),
        ...(mRef ? { referer: mRef } : {}),
      });
      return;
    }
    // `#1017` 目录即选集的会话：把本章的 Referer 兜底带进去（逐集解析时生效）
    openPlayerAt(r.chapterIdx, mRef);
  }

  /**
   * `#1010` 手动嗅探当前页：后台取回 `htmlBaseUrl` 原页，`mediaFromRaw` 提取直链后交给播放器。
   *
   * 与 `openSniffPlayer` 的分工：后者消费**引擎已下发**的 `chapter.media`；本函数用于
   * 「引擎没拿到 media（webView/preloadJs 型源）但原页 HTML 里其实有直链」的场景。
   * 失败必须可见（铁律 3）—— 提示「没有嗅探到」而不是静默。
   */
  async function manualSniff(): Promise<void> {
    const url = pageUrl.value;
    if (!url || manualSniffing.value) return;
    manualSniffing.value = true;
    try {
      const page = await fetchWebPage(url, String(r.sourceId ?? ''));
      const m = mediaFromRaw(page.raw, url);
      if (!m?.url) {
        toast('本页没有嗅探到可播放的媒体地址（可能需要先点击/滑动让播放器加载）', 'info', 6000);
        return;
      }
      player.openDirect({
        title: r.displayTitle,
        sourceId: r.sourceId, // `#422`：带源 id ⇒ /api/proxy 注入 Referer/UA/Cookie
        url: m.url,
        ...(m.format ? { format: m.format } : {}),
        ...(m.alternatives?.length ? { alternatives: m.alternatives } : {}),
        // `#1017` 手动嗅探同样预置 Referer（缺省源站点）⇒ 一上来就过代理，少一次失败
        ...(mediaRefererOf(m) ? { referer: mediaRefererOf(m) } : {}),
      });
    } catch (e) {
      toast(`嗅探失败：${e instanceof Error ? e.message : String(e)}`, 'error', 6000);
    } finally {
      manualSniffing.value = false;
    }
  }

  /**
   * `#1010` **手动嗅探兜底**（用户报「国产黑料（优）页面没有嗅探按钮」）。
   *
   * 常规嗅探条只在**引擎已经拿到 `chapter.media`** 时出现。
   * 但 webView/preloadJs 型 RSS 源（国产黑料、18AV 等）的直链常由页面脚本在 WebView
   * 网络层里嗅探，服务端引擎不跑 `preloadJs` ⇒ `media` 为空 ⇒ 用户连入口都看不到。
   *
   * 兜底口径：RSS HTML 正文 + 有真实来源页地址 + 当前没有直链时，给一枚「嗅」徽标；
   * 点击后**后台重取原页 HTML**（`/api/proxy` 带源 header），用 core 的 `mediaFromRaw`
   * 提取 m3u8/mp4，再交给全局播放浮窗（`player.openDirect`，带 sourceId 走代理）。
   * 不改变源规则展示结果，只是补一条「用户可主动发起」的嗅探通路。
   */
  const canManualSniff = computed(() =>
    !sniffUrl.value && isHtmlChapter.value && !!pageUrl.value && !!r.rssArticle
      // 只在「看起来像播放页」时给入口，避免每篇普通 RSS 文章右下角都挂一个「嗅」
      && /\/(?:vodplay|play|player)\//i.test(pageUrl.value)
      && /<video|m3u8|mp4|正在抓取视频流|后台解析超时/i.test(rawChapterHtml.value),
  );

  /** 重新计 10s（展开 / 换章都调它） */
  function armSniffTimer(): void {
    if (sniffTimer) clearTimeout(sniffTimer);
    sniffTimer = null;
    if (!sniffUrl.value) return;
    sniffTimer = setTimeout(() => { sniffCollapsed.value = true; }, SNIFF_COLLAPSE_MS);
  }
  /** 点收缩态的「嗅」图标 ⇒ 展开并重计时 */
  function expandSniff(): void {
    sniffCollapsed.value = false;
    armSniffTimer();
  }
  /**
   * 点收缩态徽标的**播放**语义：`title` 写的是「点此唤起播放器」。
   *
   * 旧行为只 `expandSniff()`（把条展开），用户点完看到的是「条又弹出来」而不是播放器
   * ——反馈即「正文是 m3u8 直链时，嗅探没正确播放」。现在一次点击同时展开 + 唤起播放器：
   * 成功则播放浮窗盖上来；失败则读屏条已经展开，错误/「播放器页」提示都在眼前。
   */
  function expandSniffAndPlay(): void {
    expandSniff();
    openSniffPlayer();
  }
  /** 手动收起（展开态的「›」）—— 与自动收缩共用一个状态位，不写第二套 */
  function collapseSniff(): void {
    sniffCollapsed.value = true;
    if (sniffTimer) clearTimeout(sniffTimer);
    sniffTimer = null;
  }

  watch(sniffUrl, (u) => {
    sniffCollapsed.value = false; // 换章 ⇒ 重新浮出（本章的直链是新信息）
    if (!u) {
      if (sniffTimer) clearTimeout(sniffTimer);
      sniffTimer = null;
      return;
    }
    armSniffTimer();
  });
  onBeforeUnmount(() => {
    if (sniffTimer) clearTimeout(sniffTimer);
    sniffTimer = null;
  });

  return {
    manualSniffing, canManualSniff, sniffCollapsed,
    openSniffPlayer, manualSniff, expandSniffAndPlay, collapseSniff,
  };
}
