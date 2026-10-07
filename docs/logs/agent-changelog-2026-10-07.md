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
