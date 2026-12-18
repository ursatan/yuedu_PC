/**
 * Legado RssSource 模型 —— 字段与上游逐条对齐（不猜测）
 *
 * 上游：`F:\legado\app\src\main\java\io\legado\app\data\entities\RssSource.kt`
 * 主构造器 **45 个字段**（2026-10-06 逐条清点）：
 *   sourceUrl(PK) · sourceName · sourceIcon · sourceGroup · sourceComment · enabled ·
 *   variableComment · jsLib · enabledCookieJar · concurrentRate · header · loginUrl ·
 *   loginUi · loginCheckJs · coverDecodeJs · sortUrl · singleUrl · articleStyle ·
 *   ruleArticles · ruleNextPage · ruleTitle · rulePubDate · ruleDescription · ruleImage ·
 *   ruleLink · ruleContent · nextContentUrl · contentWhitelist · contentBlacklist ·
 *   shouldOverrideUrlLoading · style · enableJs · loadWithBaseUrl · injectJs · preloadJs ·
 *   startHtml · startStyle · startJs · showWebLog · lastUpdateTime · customOrder · type ·
 *   preload · cacheFirst · searchUrl
 *
 * detect 依据（书源 BookSource **没有**这些字段）：ruleArticles / sortUrl /
 * articleStyle / singleUrl / nextContentUrl / startHtml / shouldOverrideUrlLoading。
 * 语料实测（330 个 RSS 源）：236 有 ruleArticles、212 有 sortUrl、0 个有 sourceKind 字段。
 */

/** 上游 RssSource 主构造器的 JSON 形态（45 字段，null 表示可缺省） */
export interface RssSourceRaw {
  sourceUrl: string;
  sourceName: string;
  sourceIcon?: string | null;
  sourceGroup?: string | null;
  sourceComment?: string | null;
  enabled?: boolean;
  variableComment?: string | null;
  jsLib?: string | null;
  /** 上游默认 true（@ColumnInfo defaultValue="0" 但主构造器 = true） */
  enabledCookieJar?: boolean | null;
  concurrentRate?: string | null;
  header?: string | null;
  loginUrl?: string | null;
  loginUi?: string | null;
  loginCheckJs?: string | null;
  coverDecodeJs?: string | null;
  sortUrl?: string | null;
  /** 库里可能是布尔、字符串 `'true'/'1'` 或数字 1（Legado 导出即如此） */
  singleUrl?: boolean | string | number;
  /** 列表样式 0/1/2/3/4（0 默认） */
  articleStyle?: number;
  ruleArticles?: string | null;
  ruleNextPage?: string | null;
  ruleTitle?: string | null;
  rulePubDate?: string | null;
  ruleDescription?: string | null;
  ruleImage?: string | null;
  ruleLink?: string | null;
  ruleContent?: string | null;
  /** 正文下一页（保存型字段，运行期 AnalyzeUrl 会写它） */
  nextContentUrl?: string | null;
  contentWhitelist?: string | null;
  contentBlacklist?: string | null;
  shouldOverrideUrlLoading?: string | null;
  style?: string | null;
  /** 上游默认 true */
  enableJs?: boolean;
  /** 上游默认 true */
  loadWithBaseUrl?: boolean;
  injectJs?: string | null;
  preloadJs?: string | null;
  startHtml?: string | null;
  startStyle?: string | null;
  startJs?: string | null;
  showWebLog?: boolean;
  lastUpdateTime?: number;
  customOrder?: number;
  /** 类型 0网页 / 1图片 / 2视频（上游默认 0） */
  type?: number;
  preload?: boolean;
  cacheFirst?: boolean;
  searchUrl?: string | null;
  /** 导入清单可能带的杂项字段（comment / bookSourceUrl 误装等），原样保留不参与 detect */
  [extra: string]: unknown;
}

/**
 * feed 形态的 URL 后缀判据：`*.xml` / `*.rss` / `/feed` / `/rss`。
 *
 * 为什么需要（`C-1`）：只填 `sourceName + sourceUrl` 的订阅源没有任何 RssSource 特征字段，
 * 旧 detect 一律判「不是 RSS」⇒ 不写 `format:'rss'` 就永远装不上。这里只判**形态**，
 * 不判内容 —— 内容由可选的一次 `content-type` 探测纠偏（见 `detectRssSource` 的 `contentType`）。
 *
 * 只认**路径**：query/fragment 里出现 `feed` 不算（`?from=feed` 太常见，会误伤普通网页）。
 * `*.xml` 也要求落在路径末段（`/rss.php?s=/feed` 这类不吃后缀分支）。
 */
export function looksFeedUrl(url: unknown): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  let pathname: string;
  try {
    pathname = new URL(url.trim()).pathname.toLowerCase();
  } catch {
    return false;
  }
  if (/\.(?:xml|rss)$/.test(pathname)) return true;
  return /(?:^|\/)(?:feed|rss)(?:\/|$)/.test(pathname);
}

/**
 * 响应头 `content-type` 是否 feed 形态：
 * `application/rss+xml` / `application/atom+xml` / `text/rss+xml` / `text/atom+xml`。
 *
 * 刻意**不收** `text/xml` / `application/xml`：sitemap、RPC、SVG 都是这两种，
 * 收了会把「不是 RSS」的站判成 RSS（`C-1` 的误判用例就是这条线）。
 */
export function isFeedContentType(ct: unknown): boolean {
  return typeof ct === 'string' && /^(?:application|text)\/(?:rss|atom)\+xml\b/i.test(ct.trim());
}

/** `detectRssSource` 的可选项：一次响应头探测的**结果**（由调用方取，引擎不联网） */
export interface RssDetectOptions {
  /**
   * `content-type` 探测结果。给了就**以探测为准**（`.xml` 但正文是 HTML ⇒ 不是 RSS）；
   * 没探到/取不到 ⇒ 留空，退回 URL 后缀判据。探测失败（异常/超时）由调用方给 `undefined`。
   */
  contentType?: string | null;
}

/**
 * RssSource 特征字段（书源没有这些键）：命中即 RSS，不再看 URL 形态。
 *
 * ⚠️ `singleUrl` 走 `isTruthyFlag`（`true / 'true' / 1 / '1'`）—— 与本文件
 * `compileRssSource` 的 `singleUrlOnly` **同一份判据**（`B-15`：旧写法 `=== true`
 * 对库里存的字符串 `"true"` 恒假，同一份数据在 detect 与 compile 两处结论相反）。
 */
function hasRssFeatureFields(o: Record<string, unknown>): boolean {
  return (
    typeof o.ruleArticles === 'string' ||
    typeof o.sortUrl === 'string' ||
    typeof o.articleStyle === 'number' ||
    isTruthyFlag(o.singleUrl) ||
    typeof o.nextContentUrl === 'string' ||
    typeof o.startHtml === 'string' ||
    typeof o.shouldOverrideUrlLoading === 'string'
  );
}

/**
 * detect：是否 RSS 订阅源。
 *
 * 判据两层（`C-1`）：
 *  ① RssSource 特征字段（语料实测；书源字段不冲突）；
 *  ② **feed 形态**：URL 后缀（`*.xml` / `*.rss` / `/feed` / `/rss`），可用一次
 *     `content-type` 探测纠偏（探测到 HTML ⇒ 明确判「不是 RSS」）。
 *
 * 探测失败（异常/超时）一律按「不是 RSS」处理，**不抛错** —— detect 在注册表里是
 * 「问一句认不认」，抛错会让整轮自动识别中断。
 */
export function detectRssSource(raw: unknown, opts: RssDetectOptions = {}): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const o = raw as Record<string, unknown>;
  // 显式书源特征优先排除（BookSource 的主键名不同：bookSourceUrl）
  if (typeof o.bookSourceUrl === 'string' && o.bookSourceUrl) return false;
  if (typeof o.sourceUrl !== 'string' || !o.sourceUrl) return false;
  if (hasRssFeatureFields(o)) return true;
  // 探测到了就以探测为准：URL 像 feed 但回 HTML ⇒ 不是 RSS（反之亦然）
  const ct = typeof opts.contentType === 'string' ? opts.contentType.trim() : '';
  if (ct) return isFeedContentType(ct);
  return looksFeedUrl(o.sourceUrl);
}

/** 一次响应头探测的回调（返回 `content-type`；拿不到返回 `null`） */
export type FeedContentTypeProbe = (url: string) => Promise<string | null> | string | null;

/**
 * 带 `content-type` 探测的 detect（`C-1`）：只在「特征字段与 URL 后缀都不认得」时才探一次。
 *
 * · 特征字段命中 ⇒ 直接 true（不浪费一次请求）；
 * · 探测抛错/超时 ⇒ **false**（按「不是 RSS」处理，不向上抛）；
 * · 探到 `text/html` ⇒ false（`.xml` 后缀但正文是网页，实测有站这么干）。
 */
export async function detectRssSourceWithProbe(
  raw: unknown,
  probe: FeedContentTypeProbe,
): Promise<boolean> {
  if (!raw || typeof raw !== 'object') return false;
  const o = raw as Record<string, unknown>;
  if (typeof o.bookSourceUrl === 'string' && o.bookSourceUrl) return false;
  if (typeof o.sourceUrl !== 'string' || !o.sourceUrl) return false;
  if (hasRssFeatureFields(o)) return true;
  if (detectRssSource(raw)) {
    // URL 形态像 feed：探一次确认（`.xml` 也可能是 HTML 正文）
    try {
      const ct = await probe(o.sourceUrl);
      return ct ? isFeedContentType(ct) : true;
    } catch {
      return false;
    }
  }
  // URL 不像 feed：内容可能是（`content-type: application/rss+xml`）
  try {
    const ct = await probe(o.sourceUrl);
    return !!ct && isFeedContentType(ct);
  } catch {
    return false;
  }
}

/**
 * 「真」标记的宽松判据：`true / 'true' / 1 / '1'`。
 * 用户 2026-12-06（腾漫）：库里 `singleUrl` 是字符串 `"true"`，旧判据 `=== true` 恒假
 * ⇒ 单 URL 源被当普通 RSS 去解析首页 ⇒ 0 条 + `SELECTOR_MISS`。
 */
export function isTruthyFlag(v: unknown): boolean {
  return v === true || v === 'true' || v === 1 || v === '1';
}

/** 编译后的规则（默认值对齐上游主构造器）。
 *  注：**id 不在这里派生** —— facade 的 `deriveId` 已认 `sourceUrl` 候选（第二位），
 *  与文件源「文件名即 id」同一套 `safeSourceId`，引擎内不再实现第二份（#247 同判据两处必漂移）。 */
export interface RssSourceRule {
  sourceUrl: string;
  sourceName: string;
  sourceIcon: string;
  sourceGroup: string | null;
  sourceComment: string | null;
  enabled: boolean;
  header: string | null;
  enabledCookieJar: boolean;
  sortUrl: string | null;
  singleUrl: boolean;
  articleStyle: number;
  ruleArticles: string | null;
  ruleNextPage: string | null;
  ruleTitle: string | null;
  rulePubDate: string | null;
  ruleDescription: string | null;
  ruleImage: string | null;
  ruleLink: string | null;
  ruleContent: string | null;
  /**
   * **封面解密 JS**（上游 `RssSource.coverDecodeJs`，`BaseSource` 字段）。
   *
   * `#434` 补齐：订阅源的封面也可以是**密文**（实测 91视频 `image` 是完整绝对 URL、
   * 经 `/api/proxy` 回 200，但内容是 AES 密文）⇒ 引擎必须能跑这段脚本才有封面。
   * 语义 = Legado `ImageUtils.decode`：入参 `result`（图片字节，InputStream）/`src`（图片 URL），
   * 返回解密后的 ByteArray（见 `RssEngine.decodeImage`）。
   *
   * ⚠️ 上游 RSS 源**没有**正文图解密字段（那是 BookSource `contentRule.imageDecode`）
   * ⇒ RSS 侧只有这**一条**解密通路。
   */
  coverDecodeJs: string | null;
  /** 正文下一页（保存型字段，运行期 AnalyzeUrl 会写它）——本仓只在正文追页时**读** */
  nextContentUrl: string | null;
  /** 0网页 / 1图片 / 2视频 */
  type: number;
  searchUrl: string | null;
  /**
   * 登录（上游 `RssSource.kt:40-44` 继承自 `BaseSource`）—— **订阅源登录是一等功能**
   * （`#314`）：`RssSourceDao.kt:85` 专查有 `loginUrl` 的订阅源、`RssAdapter.kt:68` 挂「登录」菜单、
   * `RssSortActivity.kt:303`（分类/排序界面）也按 `loginUrl` 显示入口。
   * ⚠️ 此前本仓编译出的 RssSourceRule **没有这两个字段** ⇒ 引擎读不到 → 登录能力整块缺。
   */
  loginUrl: string | null;
  loginUi: string | null;
  /**
   * **单 URL 源**（上游 `RssSource.singleUrl`）—— `#317` 新增，**它是能力位、不是 webView**。
   *
   * 上游语义（逐行核实，别按名字猜）：
   *   · `RssFragment.openRss:183` → `if (rssSource.singleUrl) viewModel.getSingleUrl(...)` →
   *     `ReadRssActivity.start(..., url)` ⇒ **把该源当成「一篇文章」直接打开**，**从不请求列表**；
   *   · `RssViewModel.getSingleUrl:48-70`：`sortUrl` 非空 → `<js>`/`@js:` 先求值；含 `::` 取第二段；
   *     否则整段；`sortUrl` 空 ⇒ 用 `sourceUrl`；
   *   · `ReadRssViewModel:127`：`ruleContent.isNullOrBlank() || rssSource?.singleUrl == true` ⇒ `loadUrl`（正文走 webView）。
   * ⇒ 本仓对应实现 = 列表恒 **1 篇**（link = 上面求出的 url）、正文走既有 `renderArticle` 通路。
   */
  singleUrlOnly: boolean;
  /**
   * webView 专属字段的**能力注记**（`#317`）——
   * ⚠️ **它不是整源门控**。上游没有「有 webView 字段 ⇒ 不支持该源」这个概念：
   *   · `startHtml`（webView 起始页）只用于 `ReadRssActivity.loadStartHtml`（打开**文章**时）；
   *   · `shouldOverrideUrlLoading`（页面内跳转拦截）只影响 webView 内的导航；
   *   · `injectJs`/`preloadJs` 只在渲染正文时注入。
   *   四者**都不影响列表解析**。旧实现（`#307`）把「无 ruleArticles 且有这些字段之一」判
   *   `webViewOnly` 并**整源拒绝** ⇒ 连 `📖Lofter`（有完整 `ruleArticles`，只因带 `startHtml`）
   *   都被整源拒掉。`#317` 按上游拆开：列表照常解析，只在响应里**注记**能力边界。
   */
  webViewFeatures: {
    startHtml: boolean;
    shouldOverrideUrlLoading: boolean;
    injectJs: boolean;
    preloadJs: boolean;
  };
  raw: RssSourceRaw;
}

/** 源唯一键规范化提示：实际派生统一走 facade `deriveId`（认 sourceUrl 候选），此处不实现。 */

/** 编译：归一默认值（全部对齐上游主构造器默认） */
export function compileRssSource(raw: RssSourceRaw): RssSourceRule {
  const sourceUrl = (raw.sourceUrl ?? '').trim();
  return {
    sourceUrl,
    sourceName: (raw.sourceName ?? '').trim(),
    sourceIcon: raw.sourceIcon ?? '',
    sourceGroup: raw.sourceGroup ?? null,
    sourceComment: raw.sourceComment ?? null,
    enabled: raw.enabled !== false,
    header: raw.header ?? null,
    enabledCookieJar: raw.enabledCookieJar !== false,
    sortUrl: raw.sortUrl?.trim() || null,
    singleUrl: raw.singleUrl === true,
    articleStyle: typeof raw.articleStyle === 'number' ? raw.articleStyle : 0,
    ruleArticles: raw.ruleArticles?.trim() || null,
    ruleNextPage: raw.ruleNextPage?.trim() || null,
    ruleTitle: raw.ruleTitle?.trim() || null,
    rulePubDate: raw.rulePubDate?.trim() || null,
    ruleDescription: raw.ruleDescription?.trim() || null,
    ruleImage: raw.ruleImage?.trim() || null,
    ruleLink: raw.ruleLink?.trim() || null,
    ruleContent: raw.ruleContent?.trim() || null,
    // 封面解密 JS（`#434`）：与 legado 的 `coverDecodeJs` 同名同义
    coverDecodeJs: raw.coverDecodeJs?.trim() || null,
    nextContentUrl: raw.nextContentUrl?.trim() || null,
    type: typeof raw.type === 'number' ? raw.type : 0,
    searchUrl: raw.searchUrl?.trim() || null,
    // 登录字段（`#314`）：上游 RssSource 继承 BaseSource 的 loginUrl/loginUi
    loginUrl: raw.loginUrl?.trim() || null,
    loginUi: raw.loginUi?.trim() || null,
    /**
     * 单 URL 源（`#317`）——上游 `singleUrl` 的语义见接口上的注释。
     *
     * ★ 用户 2026-12-06（订阅源「腾漫」`https://ac.qq.com/`）：库里存的 `singleUrl` 是
     * **字符串 `"true"`**（Legado 导出的 JSON 经常把布尔写成串），旧判据 `=== true` 恒假
     * ⇒ 单 URL 源被当成普通 RSS 去解析 `ac.qq.com` 首页 ⇒ 0 条 + `SELECTOR_MISS`
     * 「非标准 RSS 2.0 item 结构」。
     * 放宽到 `true / 'true' / 1 / '1'`（**只认这四种**，`'false'` 仍是假）。
     */
    singleUrlOnly: isTruthyFlag(raw.singleUrl),
    // webView 专属字段：**注记**（不门控）。旧实现（`#307`）把这里当成整源门控，
    // 依据只读到上游的一半（`ReadRssViewModel.initData` 的 loadUrl 分支），
    // 漏了「`singleUrl` 分支在 `RssFragment.openRss` 里根本不进列表」与
    // 「`startHtml`/`shouldOverrideUrlLoading` 只作用于渲染层」⇒ 误拒了带 `startHtml` 的列表源。
    webViewFeatures: {
      startHtml: !!raw.startHtml,
      shouldOverrideUrlLoading: !!raw.shouldOverrideUrlLoading,
      injectJs: !!raw.injectJs,
      preloadJs: !!raw.preloadJs,
    },
    raw,
  };
}
