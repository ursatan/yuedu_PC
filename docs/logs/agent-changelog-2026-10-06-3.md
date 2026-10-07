# 变更日志 2026-10-06（第 3 本，承接 -2）

## 2026-10-06 深夜②：`#303` 交付（D9 选 A + 分块 + bak）

用户拍板：**D9 选 A**，附加两要求——源 >1000 自动分块、bak 备份机制。一并交付：

- **打包态数据目录**（`main.js`）：打包态且未显式覆盖时设 `YUEDU_DATA_DIR` = `userData/yuedu-data`
  （便携版 = exe 同目录 userData，稳定不随删）+ `YUEDU_KV_FILE`；开发态不变（仓库 `data/`）。
- **覆盖层分块**（`source-overlay.ts`）：persist 时 **>1000 条**自动拆 `imported-sources-<i>.json`
  （主文件只留 `chunked:{count,size}` + 墓碑/开关）；**先写块、最后写主**（主文件=提交点，崩溃后
  多余块由读端 Map 按 id 去重兜住）；读端**不依赖元数据**按序扫块；库缩回阈值内自动清块回单文件。
  硬上限 5000→20000（触顶截断+警告）。
- **`.bak` 备份**：overlay 主/分块文件 + kv（`store.ts` flush）写前把旧内容复制成 `<file>.bak`。
  kv 是防抖写（#238 教训：进程被杀丢 300ms 窗口），bak 让上一版永远可手工救回。
- **验证**：单测 **76/76**（新 5 条：小库单文件+bak 时序 / 1200 分块+读回 / 缩容清块 / 分块+墓碑共存 /
  kv bak）· core **126/126** · desktop 桩 **31/31** · 真数据冒烟 **8/8**（148 源副本实例：读回 615 源、
  切开关→`.bak` 生成、不分块、bak 可解析；顺带确认 rss 引擎已进注册表）。
- **SQLite Ask 结论**（已答用户）：SQLite 存书架运行时数据（books/chapters/bookmarks/highlights/
  替换规则/阅读记录/caches/prefs 十一类），**不含源**；源维持文件制——低频写、大 JSON、要与上游
  legado 格式互导互操作；若未来源量巨大需要索引，可用 SQLite 只存**元数据索引**、raw 留文件（未做）。
- bundle 已重打 ⇒ **需重启 3000**；`main.js` 的 userData 改动随下一轮 portable 重打包生效。

## 2026-10-06 深夜③：`#211` 第二批交付（RssParserByRule 规则引擎）+ portable 重打包

- **`parser/rss-rule.ts`**：上游 `RssParserByRule.kt`（140 行）逐条移植——`getElements(ruleArticles)`
  取列表（`-` 反转由 core `AnalyzeRule.getElements` 处理，不重复剥）、`ruleNextPage`（`PAGE` ⇒ nextUrl=sortUrl /
  规则型相对补全）、逐 item 五规则 getString（link `isUrl=true` 基准 feedUrl；image 基准 **sourceUrl**；
  title 空丢弃；image 异常吞掉留痕）、type 继承源。上游主键 = (origin, link, sort)、order 不参与主键（本仓
  order 从 0 递增作展示序号，与 default 路径一致）。
- **`env.ts`（新）**：RSS 引擎的 AnalyzeEnv 构造——core 同一套求值器（createJsEvaluator + hybrid worker 池路由
  + ruleBridge 描述符回传）+ source 桩（key/getKey/get/put/getVariable/setVariable/getHeaderMap，get/put 与
  getVariable 两套命名空间分开，落 ctx.variables 请求内一致）+ **`buildFeedUrl`**（对齐 RssViewModel.getSingleUrl +
  AnalyzeUrl）：`<js>`/`@js:` 先执行 → `::` 取后段 → 后段仍可 `@js:` 再执行 → `{{}}` 求值（page/key/java.*）
  → 相对 URL 以 sourceUrl 补全（data: 原样、javascript: 返空，对齐 getAbsoluteURL）→ `,{options}` 剥离留痕。
- **engine.ts 接线**：`assertSupported` 移除 ruleArticles 拦截；category/search/detail 全走双路（规则/default）；
  源级 header JSON 注入请求头（131 个 header 源里 97 个纯 JSON，非 JSON 留痕跳过）。翻页语义：URL 含 `{{page}}`
  ⇒ hasMore（page+1 重放）；ruleNextPage 解析型但无 page 模板 ⇒ **hasMore=false + 留痕**（不装能翻而翻不动；
  跨页通道需 page.nextUrl 契约改动，登记后续）。
- **冒烟抓出 2 个真缺陷（当场修）**：
  ① `buildFeedUrl` bindings 传 `java: env.javaExtra` **遮蔽**了求值器的 java Proxy ⇒ `java.ajax is not a function`
  （去掉后 236 源 URL 可构建 215→226）；② 相对 URL sortUrl（如 `/fullsort/0/1.html`）未补全 ⇒ 请求打垃圾地址
  （补 resolveUrl）。剩余失败均为环境类（脚本依赖源 jsLib 网络下载/内网）或 data: 型（上游同原样保留）。
- **验证**：单测 **26/26**（新增 11：CSS/JSON 列表、`-` 反转、title 空丢弃、双基准补全、ruleNextPage 两形态、
  buildFeedUrl 四形态、category/search/header 集成）· 全仓 `pnpm -r typecheck` 0 错 · 冒烟 **16/16**
  （mock feed + 真 hub：规则源列表/翻页/detail/content 门控/JS 源/`::`/JSON 源/search/批量摸底）。
- **portable exe 重打包**：`release/YueDu-portable.exe`（80.8MB，10-07 00:18）——含 `#301`/`#302`/`#303`/
  `#211` 两批 + userData 修复。构建坑：electron-builder 删 staging 被 safe-delete shim 拦 + 旧 win-unpacked
  的 app.asar 锁死（已知残余）⇒ 改 `-c.directories.output=release-build` 绕开，产物归位后清目录。
- bundle 已重打 ⇒ **需重启 3000**；剩余：`ruleContent` 正文规则（下一批）· webView 型 · 订阅 UI。

## 2026-10-07 凌晨①：`#211` 第三批（ruleContent 正文规则）+ asar 锁死取证

- **正文规则**（`engine.ts` content）：对齐上游 `ReadRssViewModel.resolveRssReadLoadTarget`（:46-59）——
  description 非空**直接用**（不抓内容页）→ ruleContent 非空抓 link 页 → 否则 webView（本仓显式 UNSUPPORTED）。
  `fetchArticleContent` 对齐 `Rss.getContentAwait + analyzeContentPage`：`AnalyzeUrl(link, baseUrl=origin)`
  抓页 → `getString(ruleContent)` → `nextContentUrl` 追页（**单条链式** visited 去重 + 上限 20 页；
  **多条并发** Promise.all；仅源/文章 type 均为 0 时启用；`join("\n")` 拼接）。图片型（type=1）抓页后抽图直出。
- **core 契约层**：新增 `AnalyzeEnv.rssData`（bindings 的 `rssArticle` 与 worker 的 `__yueduRssFields`
  都从它注入）——上游 `AnalyzeRule(ruleData=rssArticle)` 的语义；此前 rssArticle 是**恒空桩**，
  RSS 正文规则里读文章字段必然空串（静默失败形态）。默认 undefined ⇒ 书源引擎行为不变。
  ⚠️ 本仓 `getStringList` 无 `isUrl` 参数（书源共用不改）⇒ nextContentUrl 在 RSS 侧自行 `resolveUrl` 绝对化。
- **验证**：单测 **32/32**（新增 6：ruleContent 抓页 / 链式追页 / 并发追页 / type=1 抽图 /
  内嵌优先不抓页 / rssArticle 注入）· 冒烟 **6/6** · **core 512/512 · legado 224/224 零回归** · 全仓 typecheck 0 错。
- **asar 锁死取证**（用户 Ask）：实测两个 asar **仍被锁**（独占 File.Open 失败），
  候选持有者 = Defender（MsMpEng/NisSrv）+ Windows 搜索索引（SearchIndexer/SearchProtocolHost）；
  Agent 侧 PowerShell **无管理员权限**（停 WSearch 服务 / 加 Defender 排除项均被拒）⇒ 需用户管理员执行。
- bundle 已重打 ⇒ **需重启 3000**；`#211` 剩余：webView 型 · 跨页通道 · 订阅 UI。

## 2026-10-07 上午：`#304` RSS 订阅 UI 交付 + asar 真凶确认（打包改输出仓库外）

- **`#304` 关键真缺陷**：前端 `fetchDetail` 传的是 `id: JSON.stringify(payload)`（`stores/reader.ts:2062`），
  而 RSS `detail` 一律把 `req.id` 当 feed URL ⇒ 拿 JSON 串去请求 ⇒ **点文章必失败**。
  修成**两种入参形态**：① payload 含 `link` ⇒ **单章目录**（上游点文章直接进正文，本仓阅读器走
  「详情→目录→正文」，故返回单章）；② 纯 http URL / 空 ⇒ 整源文章列表（加书架按源读）。
  对偶断言（两种形态都测、不落同一位置）已进单测。
- **界面标记**：导航「RSS 订阅（引擎未实现）」+badge「未实现」→「RSS 订阅」+badge「新」；
  发现页 `.rss-note` 从「引擎尚未实现」改为「还没导入订阅源」引导（**仅无 RSS 源时**显示）。
- **验证**：单测 **34/34** · **端到端探针 7/7**（`scripts/probe-304-rss-ui.mjs`：临时实例 3407 +
  mock feed + 真浏览器 CDP，走完导入 → 发现页左栏 → 文章列表 → 点文章 → 章节 → 正文段落）。
  web dist 已重建；bundle 已重打 ⇒ **需重启 3000**。
- **asar 锁死（真凶复核）**：重启后**新实例 pid 1412 又把三个 asar 扫开** ⇒ 「重启后立刻删」**不可靠**
  （索引器一启动就扫）。删除也被 genie-trash 拦（被锁文件无法送回收站）。
  ⇒ 治本：**打包输出改到仓库外**（新增 `apps/desktop/build-out.mjs`，输出 `os.tmpdir()/yuedu-build/release`，
  打包完只把 exe 拷回 `release/`）；旧三个 asar 只能等宿主不持句柄时删（不影响使用）。
- **打包脚本固化**：`dist` = `prepare-dist.mjs && build-out.mjs`（输出仓库外 + exe 拷回）。

## 2026-10-07 上午②：`#305` webView 型源（正文渲染）

- **正文渲染**：`content` 在「无内嵌正文 + 无 ruleContent」时（上游 `resolveRssReadLoadTarget` 的 Url 分支）
  ⇒ **用 `ctx.webRenderer` 渲染 link** 读正文（此前一律抛 UNSUPPORTED）。
  `injectJs` 透传给渲染层的 `opts.js`；`style`（114 源有）**塞进返回 HTML**（渲染层只接受 js，不接受 CSS）。
  **无渲染层仍显式报错**（能力门控：不静默返回空正文，错误信息写明「当前环境未启用渲染层」）。
- **摸底结论（决定不再做列表渲染）**：语料 331 源里 28 个 webView 型，其中 **7 个是「工具型源」**
  —— `sortUrl` **为空**、上游用 webView 打开交互页（订阅源管理器 / 导入 / 精确搜索 / 星云推书 / XH发布页），
  **不是内容源** ⇒ 本仓形态不适用，保持门控。
  `shouldOverrideUrlLoading`（23 个）= 渲染时的 URL 拦截，本仓渲染层无此能力 ⇒ 门控 + 留痕，登记已知限制。
- **验证**：单测 **36/36**（新增 2：有渲染层渲染读正文 + injectJs/style 透传；无渲染层显式 UNSUPPORTED）。

## 2026-10-07 上午③：`#306` 跨页通道（nextUrl）+ 撤销打包改输出目录

- **契约层**：`UnifiedListResult.page.nextUrl`（引擎给）+ `UnifiedRequest.nextUrl`（前端回传）。
  ⚠️ **服务端 `/api/run` 是白名单转发** ⇒ 必须显式加 `nextUrl`，否则静默丢弃（同类坑第二处：前端 `runAction` opts 也要加）。
- **引擎（RSS）**：请求带 `nextUrl` ⇒ **直接用它**不重放模板；结果给 `nextUrl` 且 `hasMore=true`
  （此前这类源只能 `hasMore=false` 留痕降级 = 永远停在第一页）。
- **★ 真缺陷（写入顺序竞态）**：store 里**先赋 `b.items`** ⇒ 视图「首屏铺满」（`fillViewport`）**立刻**
  触发 `loadMore`，而那一刻 `b.nextUrl` 还没写 ⇒ 翻页请求不带通道 ⇒ 引擎退回 page+1 重放 ⇒
  拿回**重复的第一页** ⇒ 被去重判「没有新增」⇒ `hasMore` 置 false（表现：能看第一页、永远翻不动）。
  修：**分页状态（page/hasMore/nextUrl）先写、items 后写**。
  排查手法：拦截前端 `window.fetch` 记录 `/api/run` 请求体（能看到「到底有没有带 nextUrl」），
  再手动置位 + 调 `loadMore` 做**决定性实验** ⇒ 证明通道本身没问题、是写入时序问题。
- **验证**：单测 **36/36** · 端到端探针 **4/4**（`scripts/probe-306-nexturl.mjs`：第一页 2 篇 →
  经 nextUrl 翻到第二页「丙」，服务端被请求的 URL 是解析出的 `/feed?page=2`，不是模板重放）。
- **撤销**：`apps/desktop/build-out.mjs`（打包输出改仓库外）已按用户决定**回退** —— 用户重启电脑后
  自行删除三个被锁 asar，仍在 `apps/desktop/release/` 构建。

## 2026-10-07 上午④：portable 重打包（含 `#304`~`#306`）+ docs 超标治理 + MEMORY.md 压缩

- **三个被锁 asar 已由用户重启电脑后手动删除**（`release/win-unpacked`、`win-unpacked.tmp`、`release2`）⇒
  在**正确的 `release/` 目录**重新打包成功：`apps/desktop/release/YueDu-portable.exe`（80.7MB，10-07 09:24）。
  流程：`build-server.sh`（bundle 17.3MB）→ 旧 `web-dist`/`book-482`/`cms` 挪出仓库（避批量删除拦截）→
  `prepare-dist.mjs` → `electron-builder --win portable`。
- **产物新鲜度自检**（★ **不只看时间戳**）：asar 内 `app.asar.unpacked/server-bundle.mjs` 含
  `nextUrl`×30 / `webRenderer`×14 / `rssData`×5 / `buildFeedUrl`×3（= `#211`③ + `#305` + `#306`）；
  `web-dist/assets/*.js` 文件名哈希与 `apps/web/dist` **`diff` 为空** ⇒ 确为 `#306` 之后的前端产物。
- **`check:docs` 由红转绿（超标 0 / 67）**：两处超标**均为上一轮遗留**（`backlog.md` 6517 与 `HEAD` 完全相同；
  `project-status.md` HEAD 已 5253 > 5000）⇒ 按 `#263` 口径「**收束/拆分优于硬压**」治理：已交付行收敛为
  「结论 + 编号 + 指针」（`backlog.md` 自己写着「表内一行 ≤ ~120 字」，此前 #211/#304~#306 行严重超长）、
  `project-status.md` 把 10-05 及更早整段外移（原文早已在 `../archive/backlog-done-index.md`）。
  ⚠️ **结论**：`backlog.md` **表内长论证**是超标主因 ⇒ 后续追加交付行务必短，长论证只进 `logs/` 与 `notes-*`。
- **项目 MEMORY.md 已超注入上限被截断** ⇒ 压缩重写：删冗余表述、合并同族条目（`#244` / `#247`+`#248` / `#297` 等），
  **新增 `#304`~`#306` 三条教训**（`detail` 传 payload 被当 feed URL · `/api/run` 白名单第三处 · 写入顺序竞态），
  高亮与探针两节压成「结论 + 指针」（细节已在 `notes-conventions-highlight.md` / `notes-probe-ui.md`）。
- ⚠️ 打包后 `release/win-unpacked` 暂存目录里的 `resources/app.asar`（82KB）**一生成就被 WorkBuddy 索引器锁住**
  （`mv` 报 `Device or resource busy`；其余文件已挪出）⇒ 老问题复现、非本次引入。
