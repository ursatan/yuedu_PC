import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import hlsAssetUrl from 'hls.js/dist/hls.min.js?url';
import { readerModeDocument, extractReaderContent } from '../utils/reader-mode';
import { buildHtmlDoc, serverOriginOf } from '../utils/html-shell';
import { findChapterIndexByUrl } from '../utils/chapter-link';
import { dispatchSchemeImport } from '../utils/scheme-import';
import { sameSite, looksLikePageUrl } from '../utils/source-site';
import { readerModeAppliesTo, siteCustomizeHeadHtml, type SiteCustomize } from '@yuedu/core/site-customize';
import { resolveMediaPage } from '../api';
import { toast } from '../toast';

/* ════════════════════════════════════════════════════════════════════════
 * **HTML 正文壳 + 报文桥** —— 从 `ReaderOverlay.vue` 原样搬出（批 R13 A 块，行为一字未改）。
 *
 * 两块东西住在同一个 composable 里，因为它们共享同一个契约：**壳层注入的桥脚本**
 * （`utils/html-shell.ts`，本轮一字不动）报上来的六类报文，只有这个宿主能消费；
 * 而 `htmlDoc` 就是那份壳的组装出口。
 *
 * ① `htmlDoc`：`buildHtmlDoc` 的组装（正文抽取 / 站点定制 / 图高上限）；
 * ② 报文入口 `onHtmlFrameMessage`：**来源过滤 + 白名单分发**（顺序与短路见函数内注）；
 * ③ `replyReaderJava`：`java` 垫片 RPC 的**回填目标**（只认本组件正文 iframe）；
 * ④ `onReaderJavaMessage`：`java` 垫片的宿主消费（`resolve` / `openVideoPlayer` / `open` /
 *    `startBrowser` / `back` / `downloadFile` / `toast`）。
 *
 * ## ⚠️ 调用点位置纪律（`#374` 同型）
 * 本 composable 必须在 `rawChapterHtml` / `siteCfg` 之后、`useReaderFrameNav` 之前调用
 * （`frameDoc = 栈顶 doc ?? htmlDoc`）。但它消费的一部分对象（`htmlFrame` 的 contentWindow、
 * `navIdx` / `navGo` / `navBack` / `resetNav`、`openSourceUiByType`、`takeLiveMedia`、
 * `onLayerSeen`）在组件里的声明**晚于**调用点 ⇒ 这里一律用**取值函数**注入：
 * 报文/动作到达时才求值，setup 同步段不会碰到未初始化的 `const`（否则就是 TDZ 崩溃）。
 *
 * ## 禁止顺手做（任务书 §2.7，R13 全部保持现状；R14 只做下面三条）
 * · `postMessage` 目标仍是 `'*'`（不改 origin —— 子文档是 opaque origin，父→子改传 origin
 *   技术上不可行，见 `#R14` 注释）；
 * · 六类报文的分发顺序与短路语义逐字保留；
 * · R14 新增（用户 2026-12-17 定稿，均为零行为变更）：
 *   ① 父页侧补 `e.origin === 'null'` 校验（沙箱正文 iframe 的报文 origin 恒为字符串 `'null'`）；
 *   ② 未知报文键打一条**限流** `console.warn`（只观测，不改变任何分支走向）；
 *   ③ `html-shell.ts` 一个字符都不改（注入脚本是契约）。
 * ════════════════════════════════════════════════════════════════════════ */

/** 本块从书源状态里真正用到的字段/动作 */
export interface ReaderHtmlShellBook {
  sourceId?: string | null;
  /** 当前章下标（报文命中目录时判「点的是不是正在看的那一集」） */
  chapterIdx: number;
  webDoc?: boolean;
  rssArticle?: boolean;
  chapter?: { title?: string | null; html?: string; htmlBaseUrl?: string } | null;
  detail?: { chapters?: readonly { title: string; payload: unknown }[] } | null;
  readFirstDirect(src: string, it: Record<string, unknown>): Promise<unknown>;
  openChapter(ch: { title: string; payload: unknown }): Promise<unknown>;
  close(): void;
}

export interface ReaderHtmlShellDeps {
  /** 书源状态（只读） */
  r: ReaderHtmlShellBook;
  /** 播放器（`java.openVideoPlayer` 的落点） */
  player: { openDirect(p: { title: string; url: string }): void };
  /** `r.viewMode === 'paged'`（滚轮报文的分流判据） */
  isPaged: ComputedRef<boolean>;
  /** 正文格（滚轮转发的作用对象） */
  pageBodyEl: Ref<HTMLElement | null>;
  /**
   * 本组件正文 iframe 的 window（`#444` 来源过滤 + `java` RPC 回填目标）。
   * ⚠️ 取值函数：`htmlFrame` 在组件里的声明晚于本 composable 的调用点。
   */
  frameWindow: () => Window | null;
  /** 本章正文的原始 HTML（阅读模式抽取的输入） */
  rawChapterHtml: ComputedRef<string>;
  /** 站点定制（per-site CSS/JS + 阅读模式） */
  siteCfg: Ref<SiteCustomize | null>;
  /** 以下四个来自导航栈（声明晚于调用点 ⇒ 延迟求值） */
  navIdx: () => number;
  navGo: (url: string) => Promise<void>;
  navBack: () => void;
  resetNav: () => void;
  /** 当前源的站点地址（同站链接判据 `sameSite`） */
  siteUrlOf: () => string;
  /** 以下三个来自组件里更晚声明的消费端（延迟求值） */
  onSourceUi: (click: string, type: string) => void;
  onLiveMedia: (d: unknown) => void;
  onLayerSeen: () => void;
}

export function useReaderHtmlShell(deps: ReaderHtmlShellDeps) {
  const {
    r, player, isPaged, pageBodyEl, frameWindow, rawChapterHtml, siteCfg,
    navIdx, navGo, navBack, resetNav, siteUrlOf,
    onSourceUi, onLiveMedia, onLayerSeen,
  } = deps;

const htmlDoc = computed(() =>
  buildHtmlDoc(
    // ⚠️ `#349`（2026-10-08）**撤销 `#345` 在这里的 `decorateRssHtml`**：真浏览器 A/B 实测
    // （24 系列文章页）「带 decorate」**0/13** 图、 「不带」**9/13** —— 装饰期改 `src` 会破坏
    // 站点自己的 `jquery.lazyload`（占位 `src` 被换掉 ⇒ 真图 `data-original` 永不换上）。
    // 资源改写统一交给壳里的 `buildResourceBridge`（运行时、能同时看 `src`/`data-original`/相对地址）。
    //
    // `#569` 阅读模式：先把整页抽成正文（去导航/侧栏/广告），再交给壳层补样式与桥。
    // ⚠️ 这里只处理「网页即正文」（`r.webDoc`，openWeb 会话）—— 它的脚本/播放器必须执行 ⇒ 留 iframe。
    //     `#712` 书籍 HTML 正文不走这条：它在上面被抽成 `paragraphs`（文本分支，样式体系接管）。
    (() => {
      const raw = rawChapterHtml.value;
      const cfg = siteCfg.value;
      if (!cfg?.readerMode || !r.webDoc || !readerModeAppliesTo('web') || typeof raw !== 'string') return raw;
      try {
        const ex = extractReaderContent(raw);
        return ex ? readerModeDocument(ex) : raw; // 抽不出 ⇒ 回落原文，绝不给空白正文
      } catch {
        return raw;
      }
    })(),
    {
      base: r.chapter?.htmlBaseUrl,
      sid: r.sourceId ?? '',
      origin: serverOriginOf(),
      hlsAssetUrl: hlsAssetUrl,
      // `#568` 站点定制：CSS/JS 走壳层已有的 `extraHead` 槽（与 `injectSiteCustomize` 同一份转义实现）。
      // 放在壳层脚本之后 ⇒ 用户 JS 可以读/改已注入的桥与样式。
      extraHead: siteCustomizeHeadHtml(siteCfg.value),
      // `#459` 图集类 RSS 文章**不加图高上限**（`capTallImages: false`）：
      // `#432` 把 iframe 改成定高自滚后，壳里那条 `max-height:90vh`（`#212` 为 epub 加的）
      // 从「几乎不生效」变成真生效 —— 替换元素在高度受限时**宽度会按比例被压下来**，
      // 于是竖长图只渲染出正文格的一半宽（用户 2026-10-14 报的「宽图不是 100%」）。
      // 书籍/epub 仍走缺省 `true`（`#212` 意图不变：一屏装得下一张整页插图）。
      capTallImages: !r.rssArticle,
    },
  ),
);

/**
 * `#408` **正文页 `java` 垫片的宿主消费**（`html-shell.ts` 的 `buildContentJavaShim` 发
 * `{yueduReaderJava:{m,args,id}}`）。WebView 型订阅源（18AV）的 `ruleContent` 合成页
 * 用 `java.openVideoPlayer` / `playu` 这类**页面全局符号**播放，本仓把它们接回宿主：
 *  · `openVideoPlayer` → 开本仓播放器（HLS 由我们处理，不依赖页面自带 Artplayer）；
 *  · `openUrl` → 新标签打开（源的「外部播放器」档）；
 *  · `open` / `startBrowser` / `back`（`#446`）→ 源自绘 UI 的动作类出口：
 *    `open('rss',url)` 交订阅源重新解析（同 `readFirstDirect`）、`startBrowser` 走页内
 *    浏览器、`back` 走页内导航栈后退（见 `onReaderJavaMessage` 内注）；
 *  · `toast` → 全局提示；
 *  · `resolve`（= `playu`/`webViewGetSourceAwait`）→ 走 `#394` 的解析页二级解析，**回填** RPC。
 * 回填目标必须锁定**本组件的正文 iframe**（`contentWindow`），不能广播（避免与其它 iframe 串）。
 */
function replyReaderJava(id: number, value: string): void {
  if (!id) return;
  const frame = pageBodyEl.value?.querySelector<HTMLIFrameElement>('.rd-html-frame');
  try {
    frame?.contentWindow?.postMessage({ yueduReaderJavaResult: { id, value } }, '*');
  } catch {
    /* 已卸载 / 跨域：静默（源侧 RPC 会超时回空串） */
  }
}
function onReaderJavaMessage(msg: { m?: unknown; args?: unknown[]; id?: unknown }): void {
  const m = String(msg.m ?? '');
  const args = Array.isArray(msg.args) ? msg.args : [];
  const id = Number(msg.id ?? 0) || 0;
  if (m === 'openVideoPlayer') {
    const u = String(args[0] ?? '');
    if (u) player.openDirect({ title: String(args[1] ?? '') || r.chapter?.title || '', url: u });
  } else if (m === 'openUrl') {
    const u = String(args[0] ?? '');
    if (u) window.open(u, '_blank', 'noopener');
  } else if (m === 'open') {
    /**
     * `#446`① `java.open(kind,url,title)` —— 「用本订阅源重新解析这个 URL」。
     *
     * 千白羽论坛的**返回**按钮（`goBack()`）就是它：源里写死回论坛首页
     * （`index.php?mobile=2`）。Legado 语义 = 交给订阅源重新解析该地址 ⇒ 与发现页
     * 「卡片点文章」**同一条通路**（`readFirstDirect`：`ruleContent`/`style`/净化全部生效），
     * 而不是把 iframe 甩到站点原始页（那样源规则全失效，正是用户抱怨的点）。
     * `kind` 非 `rss`（如 `web`）⇒ 属于「另一张网页」⇒ 交给页内浏览器。
     */
    const kind = String(args[0] ?? '');
    const u = String(args[1] ?? '');
    if (!/^https?:\/\//i.test(u)) return;
    if (kind === 'rss') {
      const title = String(args[2] ?? '');
      void r.readFirstDirect(String(r.sourceId ?? ''), {
        id: u, kind: 'article', title, layout: 'text-row', payload: { link: u, title },
      });
    } else {
      void navGo(u);
    }
  } else if (m === 'startBrowser') {
    /**
     * `#446`① `java.startBrowser(url,title)` —— 源作者的注释：「详情页链接统一『一键跳转』……
     * 一律走**内置浏览器**」。⇒ 页内导航（本仓 `navGo` = 阅读页自带的「极简浏览器」，
     * 带 ←/→/⟳ 与「正文」），不再 `window.open` 把人甩出阅读页。
     */
    const u = String(args[0] ?? '');
    if (u) void navGo(u);
  } else if (m === 'back') {
    /**
     * `#446`① `history.back()` 的出口（垫片已接管，见 `buildContentJavaShim`）。
     *
     * ⚠️ 用户实测「返回按钮无效」的真因就在这条：沙箱 iframe 的 `srcdoc` 是一整次导航 ⇒
     * **`history.length` 从第一屏起就 > 1**，源里的 `goBack()`
     * （`if(history.length>1){history.back(); return}`）**立刻走这一支并 return** ⇒ 永远到不了
     * 它自己的 `java.open('rss',Rr)` 兜底。此时若宿主只是 `navBack()`，而页内导航栈还是栈底
     * （`navIdx=0`，用户根本没在页内跳过）⇒ **空转 = 用户看到的「点了没反应」**。
     *
     * ⇒ 分岔判据（与本组件页内导航条同一个「能不能后退」的口径）：
     *  · 栈里真有来路（`navIdx>0`，即用户页内跳过）⇒ `navBack()`（与 `←` 完全同一动作）；
     *  · 栈底（本章正文自己）⇒ `r.close()` —— RSS 直达阅读会话的「返回」语义就是**整关回列表**
     *    （`#399`/`#414`：订阅源没有真实详情页中间态），落点与源的意图（回它的列表页）一致。
     */
    if (navIdx() > 0) navBack();
    else r.close();
  } else if (m === 'downloadFile') {
    /**
     * `#448`② 「下载 HTML」的**真正落盘位**（用户复测：`#447` 后 ①③④ 通了，② 仍不出文件）。
     *
     * 链路：源自绘的 ⬇️ 按钮 → `downloadThread()` → `dlSave()` → 第 ① 分支
     * `java.downloadFile(hex, url)`（Legado 的「把字节写进 App 下载目录」）。垫片把它解好
     * （hex / `data:base64` → 文本）后报文上来，**由宿主顶层文档落盘**：
     *  · 顶层文档**不在 sandbox 里** ⇒ 不受 `allow-downloads` / 不透明 origin 的下载限制
     *    （源自己那条 `<a download>` 兜底在沙箱 iframe 里会被 Chrome 丢弃）；
     *  · Web 端与桌面端同一份实现（桌面端由 Electron 的下载流程接管 → 存到下载目录/弹保存框）。
     * `args[0]` = 文件名（源用 tid 编好，垫片从 url 尾巴推出来），`args[1]` = 已解码的文本。
     */
    const name = String(args[0] ?? '') || 'download.html';
    const text = String(args[1] ?? '');
    try {
      const blob = new Blob([text], { type: 'text/html;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = u;
      a.download = name;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(u);
        } catch {
          /* 已撤销/已卸载：静默 */
        }
        a.remove();
      }, 8000);
      toast(`已导出文件：${name}`, 'info');
    } catch (e) {
      toast(`导出失败：${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  } else if (m === 'toast') {
    toast(String(args[0] ?? ''), 'info');
  } else if (m === 'resolve') {
    const u = String(args[0] ?? '');
    if (!u) return replyReaderJava(id, '');
    resolveMediaPage(u)
      .then((res) => replyReaderJava(id, res.ok ? res.url : ''))
      .catch(() => replyReaderJava(id, ''));
  }
}

/** HTML 正文 iframe 的报文入口：滚轮转发 / 页内导航 / LIVE 媒体 / 浮层 / `java` 垫片 */
/**
 * `#R14` **六个已知报文键**（`onHtmlFrameMessage` 的分发白名单）。
 * 不在其中且非空的报文 ⇒ 只打一条限流 warn（排障用：能区分「页面没发」与「发了但我没收」）。
 */
const KNOWN_MESSAGE_KEYS = [
  'yueduWheel', 'yueduNav', 'yueduLiveMedia', 'yueduLayer', 'yueduReaderJava', 'yueduSourceUi',
] as const;

const UNKNOWN_KEY_WARN_WINDOW_MS = 60_000;
const UNKNOWN_KEY_WARN_MAX = 5;
const unknownKeyWarnAt: number[] = [];

/**
 * `#R14` 未知报文键的**限流** warn：每 60s 最多 5 条（形态照抄 `proxy-failure-log.ts`）。
 * ⚠️ 纯观测：不返回任何值、不短路任何分支 —— 调用它之后报文仍按原路径走完。
 */
function warnUnknownMessageKeys(keys: string[]): void {
  const now = Date.now();
  while (unknownKeyWarnAt.length && now - unknownKeyWarnAt[0]! >= UNKNOWN_KEY_WARN_WINDOW_MS) unknownKeyWarnAt.shift();
  if (unknownKeyWarnAt.length >= UNKNOWN_KEY_WARN_MAX) return;
  unknownKeyWarnAt.push(now);
  console.warn(`[reader-bridge] 未知报文键：${keys.join(',').slice(0, 40)}`);
}

function onHtmlFrameMessage(e: MessageEvent): void {
  const d = e.data as {
    yueduWheel?: number;
    yueduNav?: { url?: string; kind?: string };
    yueduLiveMedia?: unknown;
    yueduLayer?: unknown;
    yueduReaderJava?: { m?: unknown; args?: unknown[]; id?: unknown };
    yueduSourceUi?: { click?: unknown; type?: unknown };
  } | null;
  /**
   * `#444` **必须按报文来源过滤**（缺陷类别：多个 overlay 都把监听器挂在 `window` 上）。
   *
   * 症状（用户 2026-10-13 报 千白羽论坛）：「点正文里的 `.json` 链接 ⇒ 阅读页里渲染了 json，
   * **同时**在阅读页下面又用内置浏览器开了一份」—— 一次点击**两处都动**。
   * 真因：本监听器（以及 `DiscoverView`/`InAppBrowser` 的两个）都不看 `e.source`
   * ⇒ 谁家的 iframe 发报文，三个宿主**全都处理**。这里只认**本组件的正文 iframe**。
   */
  if (e.source !== frameWindow()) return;
  /**
   * `#R14` **父页侧补 origin 校验**（`e.source` 只证明「是那个 window」，不证明「是谁的文档」）。
   *
   * 沙箱正文 iframe（`sandbox` 无 `allow-same-origin`）是不透明 origin ⇒ 它发出的报文
   * `e.origin` **恒为字符串 `'null'`**；任何非 `'null'` 的报文（例如同窗口被导航到外站后
   * 又发上来的 `https://evil.example`）一律忽略。
   *
   * 子 → 父的 `parent.postMessage(…, '*')` **一个字符都不改**：父页无法用一个确定的 origin
   * 去匹配不透明源，传 `'null'` 也匹配不上（报文会被静默丢弃）。这里只收紧「收」的一侧。
   */
  if (e.origin !== 'null') return;
  /**
   * `#R14` **未知报文键的限流 warn**（零行为变更：只多一行日志，不改变任何分支）。
   * 判据：`d` 是非空普通对象、且六个已知键一个都不含。
   */
  if (d && typeof d === 'object' && !Array.isArray(d)) {
    const keys = Object.keys(d as Record<string, unknown>);
    if (keys.length && !keys.some((k) => (KNOWN_MESSAGE_KEYS as readonly string[]).includes(k))) {
      warnUnknownMessageKeys(keys);
    }
  }

  // `#408` WebView 型正文页的 java 垫片报文（与高度/导航同一监听器，少一个全局监听）
  if (d?.yueduReaderJava) onReaderJavaMessage(d.yueduReaderJava);
  // `#583` 正文里的「源自绘按钮」（段评气泡 / 本章说 / 神评 / 书评）被点击
  if (d?.yueduSourceUi && typeof d.yueduSourceUi.click === 'string' && d.yueduSourceUi.click) {
    onSourceUi(d.yueduSourceUi.click, String(d.yueduSourceUi.type ?? ''));
  }
  /**
   * `#432` **沙箱 iframe 的滚轮转发**（见 `utils/html-shell.ts` 的 `buildWheelBridge`）。
   *
   * 不透明 origin 的 iframe 是独立文档 ⇒ iframe 自己滚不动时，滚轮**不会**链到外层
   * `.se-body`（滚动链不跨文档边界）⇒ 用户「鼠标放正文上滚不动」。
   * 桥已在子文档侧做过「目标链上有没有可滚祖先」的判定（有则不转发），这里只负责滚。
   * ⚠️ 分页模式（`isPaged`）横向翻页，纵向不是滚动语义 ⇒ 不接。
   * ⚠️ 用 `scrollBy` 而非 `scrollTop +=`：与 `scroll-behavior: smooth` 等既有设置一致。
   */
  const wh = d?.yueduWheel;
  if (typeof wh === 'number' && wh && !isPaged.value) pageBodyEl.value?.scrollBy({ top: wh });
  // `#336` 壳层导航桥报上来的跳转（链接点击 / window.open）—— 一律留在页内
  const nav = d?.yueduNav;
  if (nav?.url) {
    if (nav.kind === 'legado') {
      // `#392`：导入链接走**统一派发器**（处理器在常驻宿主 `SchemeImportHost` 注册）。
      // 原来直调本组件的 `onLegadoUrl`，而那个函数与它的对话框都受 `v-if="r.open"` 门控。
      dispatchSchemeImport(nav.url);
    } else {
      /**
       * ★ `#387d`「正文里的链接**命中了本书章节** ⇒ 那是**换集**，不是跳转」（用户实测 AGE动漫）：
       * 章节页 `.card-body` 里的选集就是 `<a href="/play/<id>/<线路>/<集>">`，与 `ruleToc` 的
       * 章节 url **同形**。此前一律走 `navGo`（整页换成该地址）⇒ 用户点「第02集」被带离当前
       * 播放页（原话：「跳转解析云播放器页面，不停留在当前页面」）；正确语义是**换章**，
       * 与目录点击同一条路（`reader.openChapter`），正文/播放区随之换集。
       *
       * 判据落在 `utils/chapter-link.ts`（唯一实现，含 scheme/尾斜杠/相对路径的归一化口径）。
       * ⚠️ 换章必须 `resetNav()`：`frameDoc` = 栈顶 doc ?? htmlDoc，栈不清就会**继续显示旧页**。
       */
      const hit = findChapterIndexByUrl(r.detail?.chapters ?? [], nav.url);
      if (hit >= 0) {
        if (hit !== r.chapterIdx) {
          const ch = r.detail?.chapters?.[hit];
          if (ch) {
            resetNav();
            void r.openChapter(ch);
          }
        }
        // 点到「当前正在看的那一集」⇒ 什么都不做（不重载、不跳转）
        return;
      }
      /**
       * `#448` **同站页面 ⇒ 交源规则重渲染**（用户实测 91吃瓜：正文下方的「相关推荐」链接点开
       * 只加载了**原页面**，源的正文规则完全没生效）。
       *
       * 判据（与上游 `shouldOverrideUrlLoading` 的**意图**对齐）：同站（当前源的站，含子域）
       * **且像页面**（排除图片/媒体/压缩包/附件）⇒ 走 `readFirstDirect`：它落到 RSS 引擎的
       * `detail` ① 形态（`req.id` 是带 `link` 的 payload）⇒ 返回**单章目录** ⇒ 再由
       * `content()` 跑源的 `ruleContent` 渲染 ⇒ 与「发现页卡片点文章」**同一条通路**。
       *  · 源的正文页规则（论坛帖/板块页、WordPress 文章、图集文章）因此全部生效；
       *  · 附带把源作者写的 `shouldOverrideUrlLoading`（`java.open('rss',url)`）的落点补齐
       *    —— 本仓该字段仍 UNSUPPORTED，这里是**按判据的默认实现**（精确到 URL 模式的那层留 `D13`）。
       * 其余（异站 / 附件等资源）⇒ 页内浏览器 `navGo`，**与原行为一致**。
       */
      const siteUrl = siteUrlOf();
      /**
       * `#575` **「网页即正文」会话里的同站链接 ⇒ 页内跳转，不重开会话**。
       *
       * 用户 2026-10-23 复测：「点击链接不是界面内跳转，而是又重新加载了阅读界面/加载页面」。
       * 真因：这里对同站页面一律 `readFirstDirect` —— 它会 `openDetail + reset + 重拉正文`，
       * 整个阅读会话被重建（工具栏/目录/滚动全重置），观感就是「重新加载阅读页」。
       * 但 `r.webDoc`（`openWeb`：网页型订阅源 / 极简浏览器）**正文就是网页本身**，
       * 同站链接的正确语义 = 浏览器式前进（`navGo` 更换 srcdoc，阅读器外壳不动）。
       * `#448` 的「同站交源规则重渲染」只适用于**RSS 文章会话**（`ruleContent` 要把页面变成正文）。
       */
      if (!r.webDoc && sameSite(nav.url, siteUrl) && looksLikePageUrl(nav.url)) {
        void r.readFirstDirect(String(r.sourceId ?? ''), {
          id: nav.url, kind: 'article', title: '', layout: 'text-row', payload: { link: nav.url, title: '' },
        });
        return;
      }
      void navGo(nav.url);
    }
  }
  // `#376` LIVE 观察桥：页内媒体地址变化（切集/换线路）
  if (d && 'yueduLiveMedia' in d) onLiveMedia(d.yueduLiveMedia);
  // `#377①` 站点浮层出现 / 数量变化 ⇒ 把「当前可见带顶部」回灌（弹层才落在用户看得到的地方）
  if (d && 'yueduLayer' in d) onLayerSeen();
}
onMounted(() => window.addEventListener('message', onHtmlFrameMessage));
onBeforeUnmount(() => window.removeEventListener('message', onHtmlFrameMessage));

  return { htmlDoc, onHtmlFrameMessage };
}
