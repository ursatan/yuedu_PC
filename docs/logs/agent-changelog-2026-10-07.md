# 变更日志 2026-10-07

## 2026-10-07：`#307` 交付 —— RSS 完整链路（分类规则解析 + 正文两通路 + 图标 + 门控核对）

用户指令：「`#212` 先滞后；先处理 RSS，先实现完整链路」。诉求 5 类：① 右侧分类条别默认注入「最新」（Legado
订阅源的分类由规则解析或 JS 动态获取）；② 正文可由 `ruleDescription` 自定义、`ruleContent` 可由用户代码生成；
③ 源管理里「搜索/发现」启用态要看有没有对应规则（无规则不能启用）；④ 订阅源 `sourceIcon` 有值就加载该图标，
失败/未设置回落首字母；⑤ 一长串实测报错（绝大多数 = `SELECTOR_MISS@parse … 列表规则解析为 0 条`）。

### ★ 真根因（本轮最大成果）

`engine.category` 把 `rule.sortUrl` **整段**当 URL 请求 —— 而语料 **174/330**（用户快照 **19/31**）的
`sortUrl` 是**多行分类表**（每行 `分类名::url`，用 `&&` 或换行分隔）⇒ 请求打到含换行的**非法地址**
⇒ 恒 0 条。**这就是绝大多数「列表规则解析为 0 条（ruleArticles=…）」的真因，不是站点问题**，
也不是「源坏了」。修后真站证据：**半月谈 · 分类「今日谈」→ items=30**（修前必 0）。

### 改动

- **新增 `packages/engine-rss/src/sorts.ts`**（对齐上游 `RssSourceExtensions.kt`）：`SORT_SEPARATOR`
  （`&&` / 换行）、`rssSortScript()`（`@js:` 前缀 / `<js>` 块）、`parseRssSortUrls()`、`hasConfiguredSortUrl()`。
  ★ 回落语义**查上游定论**：`RssSortActivity.kt:361` 的 `listOf("", url)` + `RssViewModel.kt:67-71`
  else 分支 ⇒ **非空单 URL 的 `sortUrl` 原样使用，不回落 `sourceUrl`**（此点我先写错，被 3 条既有单测当场拦下）。
- **`engine.ts`**：新增 `sortsCache` + `resolveSorts()` —— `@js:`/`<js>` 动态分类先跑脚本（bindings
  **不传 `java`**，避免遮蔽求值器的 java Proxy；失败 `warnOnce` 后回落）；`home()` 不再硬编码
  `[{name:'最新'}]` ⇒ 回**真分类**；`category()` 消费 `req.filters['explore']` 选中项（值已切分过 ⇒
  `stripSortPrefix:false`，不得再剥一次）。
- **`model/rss-source.ts`**：`webViewOnly` 判据加 `raw.singleUrl === true`（依据上游
  `ReadRssViewModel.initData` 对 `singleUrl` 直接 `loadUrl`）⇒ 这类源（影用仓库 / 24凹凸 / 每日大赛 /
  源仓库(官方纯净) …）不再报**假诊断**「非标准 RSS 2.0」，而是明确 UNSUPPORTED。
- **正文两通路**（补单测锁定）：`ruleDescription` 解析出的 description **直接作正文**（对齐上游
  `CachedContent` 分支，不再去抓内容页）；`ruleContent` 可为 `@js:`，用 `org.jsoup.Jsoup.parse(result)`
  生成正文（语料 153 个 `ruleContent` 里 **62 个是 `@js:`** ⇒ 真实高频需求，jsoup 桥已支持）。
- **图标**：`apps/server/src/index.ts` 的 `publicSource` 加 `icon: str('sourceIcon')`（核实 `BookSource`
  **无**图标字段）⇒ `api.ts` 的 `SourceInfo.icon` ⇒ `DiscoverView` 有值用 `<img class="avatar-img">`
  且 `@error` 回落首字母，无值/失败仍用原首字母样式。
- **分类条不再注入**：`soleUnnamedCat`（只有一条且名字为空）⇒ 整条 `CategoryScroller` 不渲染；
  `activeCatLabel` 无名兜底显示「全部」。
- **RSS 接入自动加载**：发现页 RSS 分支去掉 `if (!isRss)` 门槛（此前切到 RSS 不自动拉列表），空态文案改
  「暂无 RSS 源 —— 去源管理导入订阅源 JSON」。

### 验证（全部真跑过）

- `packages/engine-rss` 单测 **48/48**（新增 `sorts.test.ts` 8 条 + `rss-rule.test.ts` 2 条）；
  `pnpm -r typecheck` **8 包全绿**；`pnpm -r test` 无失败。
- `scripts/probe-307-rss-link.mjs` **13/13**（真语料端到端：`home` 分类条逐条对源规则 + `GET /api/sources`
  的 `icon` 透出 + **真站真数据「半月谈 · 今日谈 → items=30」**）。
- `scripts/probe-307-rss-ui.mjs` **11/11**（本地 mock feed + CDP 真页面：自动选源 / 自动选分类 / 自动拉内容、
  分类条 chip 文本、**不含 `feed` 注入**、无 `sortUrl` 源不渲染分类条）。
- `sh apps/desktop/build-server.sh` → bundle 17.3MB · 补丁 3/3；`pnpm --filter @yuedu/web build` → `index-Cs-Zzr4s.js`。

### 语料事实（330 个 RSS 源盘点 · `scripts/_probe-rss-inventory.mjs`）

`sortUrl`：空 118 / JS 动态 18 / 多分类 174 / 单 URL 20；`searchUrl` 27 · `sourceIcon` 294 ·
`ruleArticles` 236 · `ruleDescription` 38 · `ruleContent` 153（`@js:` 62）· `ruleNextPage` 185 ·
`startHtml` 6 · `shouldOverrideUrlLoading` 23 · `enabled=false` 3。`preloadJs` **0 个用到** ⇒ 不做。

⇒ 改了 `engine-rss` / `apps/server` / 前端 ⇒ **3000 需重启**。回到主线：**`#212`（本地书）**。

### ★ 踩坑

探针脚本内嵌模板串的 JS 注释里写了**反引号** ⇒ `SyntaxError: Unexpected identifier`（MEMORY 已记，
本次同类第 8 次）⇒ **注释里禁反引号**。

---

## 2026-10-07（第二批）：用户实测 5 条 —— `#308`~`#311` 交付，`#312`/`#313` 登记

用户指令原话（5 条）：① RSS 订阅源**没有「发现」概念** ⇒ 源管理页 RSS 源后的发现滑块**取消**；② 发现页/聚合搜索页
门控：**源管理禁用的源不入发现页**；**禁用搜索的源 / 没有搜索规则的源** ⇒ 发现页不提供搜索按钮、也不入聚合搜索页；
③ 源管理页启用/禁用语义（最长的一段）：禁用 ⇒ 源不可用、发现与搜索都不可用**且不可更改设置**；无规则 ⇒ 滑块
**自动禁用态**；**禁用搜索** ⇒ 聚合/换源搜索都不出现、发现页不提供搜索按钮，**但源管理页单源「更多」按钮还提供**
（可对该源发起搜索），若发现未禁用则仍出现在发现页；**禁用发现** ⇒ 不出现在发现页，若搜索未禁用则仍可搜索；
④ 订阅源 `ruleContent` **也可以是完整 HTML 页面**（贴出「影视聚合(资源站)」的完整播放器页：`<head>`/`<style>`/
hls.js `<script src>`/`<video>`/线路选择/播放列表）并问「legado 订阅源的正文不是简单的文本加载；是组装的 web_view？
完整的 html 支持？**查看 legado 上游，关于订阅源的所有实现**」；⑤ 两处实测报错（`SELECTOR_MISS@parse: $.data||$.list`
列表 0 条 + 登录页下拉未展开；24凹凸吧正文含 `{{@@h1@all}}` 与 `atob()` 拼 `<img>` 的 HTML 没被正确处理）。

### ★ 上游取证（④ 的答案：是，正文就是完整 HTML 交给 WebView 执行）

`ReadRssActivity.initLiveData`（`:400-413`）→ `clHtml(content, rssSource.style)` → `loadDataWithBaseURL(baseUrl, html,
"text/html", "utf-8", url)`。`clHtml`（`ReadRssViewModel.kt:258-287`）只做三件事：有 `hasPreloadJs` 时在 `<head>` 后插
`JS_URL`；找**第一个** `</style>` 在其后插 `<style>$style</style>`；没有则找 `</head>` 插在其前；都没有则插最前。
**不做文本→段落转换**。⇒ 页面里的 `<script>`（hls.js、`atob()` 拼图）**必须真的执行** ⇒ 前端只能用
`<iframe srcdoc>`，`v-html` 只插 DOM、**不执行** `<script>`。

（顺带核实：`AnalyzeByJSoup` 的 `"html"` 分支**主动 `select("script").remove()` + `select("style").remove()`**
（`:260-269`），`"all"` 分支 = `outerHtml()` **不删** ⇒ 取含 `<script>` 的 HTML 必须用 `@all`；本仓实现与上游逐字一致。）

### 修法

- **`#308`**：契约 `UnifiedContent` 加 `html?`/`htmlBaseUrl?`（与 `paragraphs` 互斥）→ `engine-rss.content()` 四处正文出口
  下发原文 + `injectSourceStyle(html, style)`（导出，按上游 `clHtml` 位置注入；★ **有意偏离上游一处**：style 值自带
  `<style>` 时不重复包 —— 「饭团动漫」的值自带标签，照抄会 `<style><style>` 导致整段 CSS 失效）→ 前端
  `ReaderOverlay.vue` 新增 `isHtmlChapter`/`htmlDoc`（补 `<meta charset>`/viewport/`<base>`/兜底样式/高度回报脚本）
  + `<iframe :srcdoc sandbox="allow-scripts allow-popups allow-forms allow-presentation">`（**不给 `allow-same-origin`**
  ⇒ 源站内容拿不到本仓存储/父窗口）+ `postMessage` 高度闭环。
- **`#309`**：`jsonGetList` 收紧为「**只认数组**」；同时按上游拆第二条路径 `getElement` → **`getObject`**
  （`AnalyzeRule.kt:384-414`；`BookInfo.kt:58-62` 说明 `ruleBookInfo.init` 的上游入口就是 `getElement`）。
- **`#310`**：新增 `apps/web/src/utils/source-gate.ts` 作门控**唯一实现**，5 个调用点全部改用它；服务端
  `apps/server/src/source-caps.ts` 按引擎同表达式算 `hasSearch`/`hasExplore`。
- **`#311`**：`SourceLoginDialog.vue` 的 `<option>` 改读 `f.chars ?? f.options`（`f.options` 全仓无赋值）。

### 验证

`probe-308-html.mjs` **23/23** · `probe-310-gate.mjs` **42/42** · 全仓 `pnpm -r typecheck` 8 包全绿 ·
`pnpm -r test` 无失败（core **524/524**，新增 `get-element-vs-elements` / `jsonpath-list-alt` / `inject-style` /
`source-gate` / `source-caps` 五组用例）· `pnpm check:probes` 通过。
★ 改了 `core`/`engine-rss`/`apps/server` ⇒ bundle 已重打 ⇒ **3000 需重启**。回到主线：**`#212`（本地书）**。

### ★ 踩坑（本轮新增 4 条）

1. ★★ **探针的「诊断数字」自己会被截断成假象**：页面侧 `msgs.slice(-8)` 之后我再用它统计，于是打出「共 8 条」
   —— 而**最早那条（源码脚本报的 1357）正好被截掉**，我得出了「源码脚本没发消息」的错误归因。诊断数据**宁全量**。
2. ★★ **别用假值去验真机制**：mock 里手写 `parent.postMessage({yueduHtmlH:1357})`，而注入的高度回报脚本量到的
   **真值**是 720（正文只有 ~200px 高，`documentElement.scrollHeight` 在内容不足时返回 iframe 视口高）⇒ 下一个 tick
   就把假值覆盖了，那条断言**绿不绿都说明不了任何事**。正解：让内容**真的**变高（加 1500px 占位）再断言被撑开。
3. ★ **对照实验的判据不能跨源写属性**：`sandbox` 不带 `allow-same-origin` 时 iframe 是 **opaque origin**，
   `window.parent.__probeRan = 42` 是**跨源写**、必被浏览器拦 ⇒ `ran:0` 只说明「写不进去」。改用
   「子页 `postMessage` → 父页监听」后 4 种 sandbox 组合全绿。
4. ★ **判「空列表」要用 `size()`，不是 `.length`**：`bridgeDom` 对空数组返回 `bridgeList([])`，它的 `length` 是
   **`undefined`** —— 拿 `.length` 断言会得到 `NaN` 的假失败（我的 `#313` 锁第一版就踩了）。
5. ⚠️ **改共享求值能力前先 `grep` 全部调用点**（含**另一条执行路径**）：`jsonGetList` 收紧打断了 `#73` 的
   `ruleBookInfo.init`；`java.getElement` 桥若只改同步侧会与 **worker 路径**（`ruleBridge` 只有 `elements`/`strings`）
   分岔 —— 于是 `#313` 选择「两侧都不动 + 用测试把偏离钉住」，而不是单边改对。
