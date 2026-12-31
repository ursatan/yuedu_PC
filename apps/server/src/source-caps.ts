/**
 * `#310` 源的**能力事实**（`hasSearch` / `hasExplore`）—— 唯一实现。
 *
 * ## 为什么单独成一个模块
 * 这两个值此前是 `publicSource()` 里的内联三元表达式：**没法单测**（`publicSource` 还依赖
 * `hub.getSourceLoginInfo`），于是「订阅源到底能不能搜」只能靠真机点一次。`#310` 的缺陷
 * 恰恰就出在这一行 —— 抽出来才能把它钉成断言。
 *
 * ## 两者都是**事实**，不是**用户开关**
 *  · `hasSearch`/`hasExplore` = 源里**有没有这条规则**（服务端算好给前端）。
 *  · `searchEnabled`/`exploreEnabled` = **用户要不要**用（`s.state`）。
 * 两者**正交**：前端 `apps/web/src/utils/source-gate.ts` 拿这两组值合成「能不能用」。
 * ⚠️ 别把用户开关算进来 —— 那会让「改了开关」和「源本来没有规则」两种完全不同的原因
 *    在 UI 上长得一模一样（本仓 `#247` 的原话：同一判据写两遍必然漂移）。
 */

import { classifyLoginUrl } from '@yuedu/engine-legado';
import type { SourceCapsFacts } from '@yuedu/core';

/** 取 `raw` 里的非空字符串（缺失/类型不对 ⇒ undefined，不抛） */
function str(raw: Record<string, unknown>, k: string): string | undefined {
  return typeof raw[k] === 'string' ? (raw[k] as string) : undefined;
}

/**
 * **登录形态**（`loginKind` / `loginNeedBrowser`）—— 唯一实现。
 *
 * 从 `app.ts` 的 `publicSource()` 内联 IIFE 搬出来（R123）：源列表的登录标记、
 * 工坊的「登录」页签、源管理页的登录项全看这两个值，而它们**依赖 `loginUrl`** ——
 * R123 起 `raw_boot` 不再带 `loginUrl`，事实必须在写入时算好落列
 * （见 `source-db.ts` 的 `deriveSourceFacts` 接线），所以这里必须是纯函数、可单测。
 *
 * ## 两条分支（判据与改动前的 `publicSource` 逐字一致）
 *  · 普通源：`classifyLoginUrl(loginUrl, loginUi)` —— **必须带 loginUi 一起判**：
 *    `ui` 形态由 `loginUi` 决定（`loginUrl` 只是它内部的 `login()` 脚本），
 *    只传 loginUrl 时禁漫天堂这类源会被误报成 `'js'`。
 *  · JS 源（`mainJs`，`#979`）：登录能力写在脚本里 —— `loginUi` + `loginAction` 成对声明
 *    ⇒ `ui`；只有 `login()` ⇒ `js`；都没有 ⇒ `none`（这类源没有 `loginUrl` 字段）。
 */
export function computeLoginKind(raw: Record<string, unknown>): { kind: string; needBrowser: boolean } {
  const mainJs = str(raw, 'mainJs');
  if (!mainJs) {
    const plan = classifyLoginUrl(str(raw, 'loginUrl'), str(raw, 'loginUi'));
    return { kind: plan.kind, needBrowser: plan.needBrowser };
  }
  const fns = new Set(
    [...mainJs.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ').matchAll(
      /(?:^|[;\n])\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
    )].map((m) => m[1]!),
  );
  const hasUi = fns.has('loginUi') && fns.has('loginAction');
  return { kind: hasUi ? 'ui' : fns.has('login') ? 'js' : 'none', needBrowser: false };
}

/**
 * R123（F-25 二期）：**写库时要落列的全部能力事实**。
 *
 * 接线点：`app.ts` 的 `SourceDb.open({ …, facts: deriveSourceFacts })`。
 * 之后 `raw_boot` 只剥 4 个键（`jsLib`/`ruleContent`/`exploreUrl`/`loginUrl`），
 * 启动读表从列里拿这四个事实 —— 发现页/登录按钮**不再依赖补水路径**。
 *
 * ⚠️ 只在这里汇总，判据本身一行都不重写（逐个转调上面的唯一实现）。
 */
export function deriveSourceFacts(kind: string, raw: unknown): SourceCapsFacts {
  const r = (raw ?? {}) as Record<string, unknown>;
  const login = computeLoginKind(r);
  return {
    hasExplore: computeHasExplore(kind, r),
    loginKind: login.kind,
    loginNeedBrowser: login.needBrowser,
    hasContentRule: computeHasContentRule(kind, r),
  };
}

/**
 * `#293` / `#310` **是否具备搜索能力**（源列表「搜索」滑块、🔍 按钮、发现页 ⌕、
 * 聚合搜索与换源搜索的源列表，全部以它为准 —— 没有搜索规则的源点了也没结果，入口不该出现）。
 *
 * ## 各 kind 的判据（逐字对齐引擎取模板的表达式，不另立标准）
 *  · **`legado`**：`tpl = rule.searchUrl || rule.ruleSearch?.searchUrl || ''`
 *    —— 引擎就是这么取搜索请求模板的（`engine-legado/src/engine.ts:1986`），空模板 ⇒ 搜不出东西。
 *  · **`rss`**（`#310` 补上）：`rule.searchUrl`（上游 `RssSource.searchUrl`，`RssSource.kt:116`）。
 *    ⚠️ 此前这一支落到 `else → true` ⇒ **没有 `searchUrl` 的订阅源被当成「能搜」**：
 *    它出现在聚合搜索/换源搜索的源列表里、发现页也给它搜索按钮，点下去只拿到
 *    `UNSUPPORTED_ACTION · 该订阅源未配置 searchUrl，不支持搜索`（`engine-rss/src/engine.ts:271`）。
 *  · **`maccms` / `demo` 等**：恒可搜 —— 它们的搜索请求由引擎按站点形态拼，不依赖源里的 url。
 */
export function computeHasSearch(kind: string, raw: Record<string, unknown>): boolean {
  if (kind === 'legado') {
    return Boolean(
      (str(raw, 'searchUrl') ?? '').trim()
      || String(((raw['ruleSearch'] ?? {}) as Record<string, unknown>)['searchUrl'] ?? '').trim(),
    );
  }
  if (kind === 'rss') {
    // `RssSource.searchUrl` —— 与 `engine-rss` 取模板的表达式一致（`rule.searchUrl`）
    return Boolean((str(raw, 'searchUrl') ?? '').trim());
  }
  return true;
}

/**
 * **是否具备发现能力** —— 对齐 Legado `BookSourcePart.hasExploreUrl`
 * （`exploreUrl is not null and trim(exploreUrl) <> ''`）与 DAO「发现」查询的
 * `enabledExplore = 1 and hasExploreUrl = 1`。`ruleExplore` 只是解析规则，没有 `exploreUrl`
 * 的源在 Legado 发现页里根本不出现。
 *
 * ⚠️ 与 `exploreEnabled`（**用户开关**）正交，见文件头。
 *
 * ## ★ RSS 恒为 `true`
 * 上游 `RssSource`（`RssSource.kt:15-117`，45 个字段）**没有** `enabledExplore`
 * （那是 `BookSource.kt:52` 的），所以订阅源**没有发现开关** —— 前端因此不为它渲染滑块。
 * 但「没有开关」不等于「不能发现」：订阅源的发现页内容由 `sortUrl` 分类表驱动（`#307`）。
 * 这里返回 `true` 是**事实描述**（订阅源没有「缺少发现能力」这回事），由前端
 * `hasExploreSwitch(kind)` 决定「不给它滑块」。
 */
export function computeHasExplore(kind: string, raw: Record<string, unknown>): boolean {
  if (kind === 'legado') return Boolean((str(raw, 'exploreUrl') ?? '').trim());
  return true;
}

/**
 * `#335` **是不是「网页型订阅源」**（上游走 `loadUrl` / webView 直接把 URL 当一篇文章打开）。
 *
 * ## 判据：只认 `singleUrl === true`，与引擎**逐字同一条**
 * `engine-rss/src/model/rss-source.ts:194` ⇒ `singleUrlOnly: raw.singleUrl === true`；
 * 引擎 `home` 对它不进分类列表（回一个无名分类 = 那个 URL），`category` 对它**恒回 1 篇**
 * （标题 = 源名，link = URL），正文交给 webView 渲染 —— 它**不是**「坏掉的 feed」。
 *
 * ⚠️ **不要**再加「且无 `ruleArticles`」这类第二条件：那会与引擎分岔
 * （`#310`/`#313` 教训：同一判据写两处必然漂移；单边改对 = 造新缺陷）。
 *
 * ## 为什么前端必须知道
 * 这类源点开就是一张网页（全版本汇总 / 源仓库 / XH发布页）。走「分类 → 卡片 → 详情 → 正文」
 * 这条链会在正文处撞上 `UNSUPPORTED`（无内嵌正文且 `ruleContent` 空），用户看到的是报错。
 * 正解是**直接以源地址打开阅读页**（`#335` 的「极简浏览器」通路）。
 */
export function computeWebViewOnly(kind: string, raw: Record<string, unknown>): boolean {
  if (kind !== 'rss') return false;
  return raw['singleUrl'] === true;
}

/**
 * `#1008` **订阅源有没有正文规则**（上游 `ruleContent` 或 `ruleDescription` 非空）。
 *
 * ## 为什么单独一个能力位、不并进 `webViewOnly`
 * `webViewOnly` 还承担「发现页点源行只放一张单卡片、不拉分类」的 `singleUrl` 语义；
 * 把「无正文规则」并进去会让纯 RSS 源（爱范儿 / 中国新闻网等，有 `ruleArticles` 但无正文规则）
 * **丢掉分类列表**。这里只回答「点开文章时该跑规则还是加载原网页」。
 *
 * ## 判据对齐上游
 * `resolveRssReadLoadTarget`（`ReadRssViewModel.kt:46-59`）：
 *   文章 `description` 非空 ⇒ 直接当正文；`ruleContent` 非空 ⇒ 执行正文规则；
 *   否则才 `loadUrl` 加载原网页（`singleUrl` 是同一出口）。
 * 文章级 `description` 由前端按 payload 判；这里只给源级的「有没有正文规则」。
 * 非 rss 恒 `true`（书籍/CMS/TVBox 的正文不靠这两个字段）。
 */
export function computeHasContentRule(kind: string, raw: Record<string, unknown>): boolean {
  if (kind !== 'rss') return true;
  return Boolean((str(raw, 'ruleContent') ?? '').trim() || (str(raw, 'ruleDescription') ?? '').trim());
}

/**
 * `#404` **订阅源有没有「启动页」**（`startHtml`）。
 *
 * ## 判据：静态「`raw.startHtml` 非空」—— 对上游「求值后非空」的**近似**
 * 上游 `RssViewModel.launchRssWithHtml:82-106` 是**求值后**再判空；静态无法预知脚本结果
 * （18AV 的 startHtml 会按登录态返回空串）。所以：
 *  · 本判据只用于**前端是否去请求启动页**（有 `startHtml` 才值得调 `/api/run action=start`）；
 *  · **最终是否真的展示**以引擎 `start` 动作返回的 `html` 是否非空为准（真值源）。
 * ⚠️ 不要把它当能力门控（源带 `startHtml` 也可能永远返回空）——与 `webViewOnly` 同族注记。
 */
export function computeHasStartPage(kind: string, raw: Record<string, unknown>): boolean {
  if (kind !== 'rss') return false;
  return Boolean((str(raw, 'startHtml') ?? '').trim());
}

/**
 * `#893m` **TVBox 音乐源识别**（如「🎵┃库库┃音乐」）。
 *
 * TVBox 站点没有 `bookSourceType`，`sourceTypeOf` 原先对 `tvbox` 恒返回 `video`，
 * 于是音乐源被塞进视频播放器（用户实测：库库的音乐走视频浮层，只能看到黑屏/控件）。
 *
 * 判据取**站点自述**，不猜 `ext`：
 *  · 名称含「音乐」或 `🎵`（这类配置的命名约定，用户原话就是「🎵┃库库┃音乐」）；
 *  · key / api（jar 类名）含 `music`（`csp_KuKuMusic` / `KuKuMusic`）。
 * 不把「视频 / MV」排除进来 —— 名字既写音乐又写 MV 时仍按音乐处理，因为 TVBox
 * 的音乐 spider 常把 MV 当曲目放（播放地址仍是音频直链）。
 */
export function isTvBoxMusicSite(raw: Record<string, unknown> | undefined): boolean {
  if (!raw) return false;
  const name = String(raw['name'] ?? '');
  if (/音乐|🎵/.test(name)) return true;
  const key = String(raw['key'] ?? raw['name'] ?? '');
  const api = String(raw['api'] ?? '');
  return /music/i.test(`${key} ${api}`);
}

/**
 * `#237` 引擎 kind + 上游 `bookSourceType` ⇒ 统一的源类型。
 * 映射与 `engine-legado` 的 `mapKind` 一致（0/缺省=文本、1=音频、2=图片、3=文件、4=视频）。
 *
 * `#891` 补两个引擎级特例：`maccms` 与 `tvbox` 产出的基本是影视内容，
 * 它们的配置里没有 `bookSourceType` 这类字段 —— 落到 `default` 会被判成「文本」，
 * 于是影院页的「视频」筛选点进去 0 条。
 * `#893m`：TVBox 音乐源（见 {@link isTvBoxMusicSite}）例外判成 `audio`。
 */
export function sourceTypeOf(
  engineKind: string,
  bookSourceType: number | undefined,
  raw?: Record<string, unknown>,
): 'text' | 'audio' | 'image' | 'file' | 'video' {
  if (engineKind === 'maccms') return 'video';
  if (engineKind === 'tvbox') return isTvBoxMusicSite(raw) ? 'audio' : 'video';
  switch (bookSourceType) {
    case 1:
      return 'audio';
    case 2:
      return 'image';
    case 3:
      return 'file';
    case 4:
      return 'video';
    default:
      return 'text';
  }
}
