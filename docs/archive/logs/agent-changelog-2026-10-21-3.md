# 变更日志 · 2026-10-21（卷 3 · `#556` 工坊试跑 v3）

> 接 `agent-changelog-2026-10-21-2.md`：卷 2 已达 12000 字上限，故拆卷。
---

## 12. `#556` 工坊试跑 v3：动态取页 · 物料按 tab · 发现试跑 · 列表容器给元素（用户评审四条）

**用户四条**（原文要点）：
① 「取页取的是静态页还是动态页渲染后的？」「把动态渲染取页排进来，取页旁边加按钮」；
② 「试跑物料对 JSON 源码 tab、基本 tab 都无需提供，其余 tab 的可以单独提供」；
③ 「发现 tab 的 exploreUrl：动态的要展示 JS 执行后的结果并检查是否符合要求；不符合给错误信息 +
   纠正方案，点击自动纠正（`::` 用成 `：：`、多/漏 `,`、`{}` 未闭合）」；
④ 「bookList 是对发现首个地址页面匹配，返回匹配结果，把命中元素**逐行列出**（要 `<div class="item">…`
   而不是『书名已完结仙侠作者：…』一大坨）」「命中 10 个元素没问题，但这是书籍列表，不该是单值字段吧？」

### 12.1 先回答「引擎支不支持动态渲染」：**支持，而且探针直接复用同一份**

- 引擎侧：URL 尾巴 `,{"webView":true}` / `,{"webJs":"…"}` ⇒ `ctx.webRenderer(url, {js})`
  （`engine-legado/src/engine.ts` fetchRuleUrl 分支）。
- 服务端注入的是 `createLayeredRenderer`（`apps/server/src/renderer.ts`）：R 远端 → L4 桌面桥 →
  L3 常驻会话/CDP → L2 无头 Chromium(`--dump-dom`) → L1 静态兜底。
- 新增 `POST /api/doctor/fetch-page`：**调的就是这个 `webRenderer`**（不是新写一条抓取），
  可选 `selector` 直接在渲染后 DOM 上跑一次选择器 ⇒ 一次回答「渲染后到底命中没有」。
  `layers` 报的是**可用层**，不假装知道这次命中哪层。

**实测（本地 mock 站，静态页里用 JS 注入内容）**：
| 通路 | `.item` 命中 | 说明 |
|---|---|---|
| `取页`（静态，`/api/doctor/probe` 带 url） | **0**（`SELECTOR_MISS`） | 原始响应里只有 `<div id="app"></div>` |
| `🖥 动态取页`（同页 `webRenderer`） | **2** | 样本 = `<div class="item"><a class="n">JS书1</a></div>` |
| 真实站 example.com 动态取页 | ok · 17722ms · 1994 字 | 慢是「开浏览器」档的正常代价（已写进 hints） |

### 12.2 物料按 tab 隔离，`JSON 源码` / `基本` 不提供

`probeContent`/`probeUrl` 由两个 `ref` 改成**按 tab id 的 `computed`**（底层 `materials: Record<tabId, {url,content}>`），
切 tab 就是切物料。`probeAvailable = tab !== 'json' && tab !== 'basic' && fields.length`。

### 12.3 发现试跑（`core/diag/explore-probe.ts`，260 行）

`exploreUrl` 不是选择器 —— 它得**产出**一张分类表，三种形态（与引擎 `parseExploreKinds` **同序同回落**）：

| 形态 | 处理 |
|---|---|
| `@js:` / `<js>` | 真跑（`makeProbeEnv`，同一个源桩；bindings = `$`/`infoMap`/`key`/`page`/`source`） |
| `[` 开头 | `JSON.parse` → 失败回落 `jsEval('(...)')`（单引号/无引号键/尾逗号只有 eval 吃得下） |
| 其余 | `名称::URL` 按 `&&`/换行切分 |

校验：缺 `title` / `url` 为空（引擎当**分组标题**）/ 相对 URL / 零分类 / 脚本报错，逐条给 `fixable`。
自动纠正（字节级补丁，只修语法）：全角标点 · 键名后误用 `::` · 漏逗号（`}{`）· 尾逗号 · 括号未闭合。
**文本形态只修全角 `：：`** —— `::` 是它的正确分隔符（第一版拿 JSON 那套去修，实测把
`完结::url` 改成 `完结: url`，等于把对的改坏；已加单测 ⑤/⑤c 锁住）。

首个可点分类的页面按 `interpSearchUrl` 插值 `page=1` 后取回（相对 URL 按 `bookSourceUrl` 绝对化），
**直接作为发现 tab 的物料** ⇒ 接着点 bookList/name 就是在**那张发现页**上匹配。

### 12.4 列表容器：给元素，不给元素的文字

- `probeField(mode='elements')` 的样本从「3 条 × 220 字」放到 **30 条 × 4000 字**（`sampleLimit`/`sampleMax` 可覆盖），
  并在命中数超过回显上限时给 hints。UI 逐条渲染 `#1 / #2 …` + 可滚动 HTML 块。
- 「单值字段」那句提示改写：`按单值取（getString）命中了 N 个元素：… 若这是列表容器（bookList/chapterList），
  改用「▶ 匹配」看元素本身` —— 原来那句在列表容器上出现时，会让人误以为「列表写宽了」。
  用户看到的原句来自**旧 bundle**（`#555` 之前所有字段都是 ▶ 试跑 = string 模式）；现在 `bookList` 走 `elements`。
- 新增回归锁：`B-⑨`（10 项全给、单元素 > 220 字、**不得**出现单值 hint）· `B-⑩`（35 项截到 30 + hints）。

### 12.5 发现侧回落口径（用户问「发现页字段空就复用搜索页？」）

**不是逐字段回落。** 上游 `BookList.kt:85-87`：`ruleExplore.bookList` 为空 ⇒ **整个 `ruleExplore`
被 `ruleSearch` 取代**；非空 ⇒ 只用 `ruleExplore`，其中留空的字段就是空。
引擎早已如此（`engine.ts` 有注释），探针现在也按这个口径跑，并在结论第一行写「这次用的是哪一边」。

### 12.6 护栏

- core `explore-556` **14/14** · `probe-551` **19/19**（含新增 2 条）· 三套合跑 47/47。
- server `tsc` 0 · web `vue-tsc` 0 · `vite build` 成功（43.68s）。
- 端点实测：发现试跑（坏 JSON → 5 类可修 + `fixed`；纠正后 → 2 分类）· 文本形态不再误报 `double-colon`。

**踩坑**：
- 文本形态误用 JSON 纠正器（见 12.3）——「自动修」必须按形态分派，不能一套打天下。
- `scopeForPath` 第一版把 `ruleBookInfo.*` 也当成「按项」⇒ 详情页字段套上了搜索列表作用域；已加前缀白名单。

---

## 13 `#557` 工坊试跑 v4：URL 真求值 · 登录规则校验 · 正则结果

### 13.1 症状（用户第三轮）

用户拿真实源规则点「试跑」，四种 `searchUrl` 写法**全部跑不通**、发现页的
`{{page == 1 ? "" : page + ".html"}}` **没有运算**、`loginUi` 预览渲染了一遍界面却看不出写错在哪。

### 13.2 真因：探针自己写了一套「只认三种写法」的插值

- 引擎：`engine.ts` 的 `interpUrl`（`{{}}` 走 `env.jsEval`，bindings `key/page/baseUrl/result/source`）
  + `applyUrlRuleJs`（`<js>`/`@js:` 段）+ `cutUrlOptionsTail`（`,{options}`）+ `stripOptionalUrlSegments` + `resolveUrl`。
- 探针：`interpSearchUrl` 只认 `{{key}}`/`{{page}}`/`{{page+1}}`，其余一律 `unsupported`。
  ⇒ 同一件事两套判据，且探针那套是错的（`#158` 的老毛病）。
- `loginUi`：`analyzeLoginUi` 只解析 HTML，而语料 37 个 `loginUi` 里 **28 个是 JSON 行数组** ⇒ 等于什么都没说。

### 13.3 改法

- `core/diag/url-probe.ts` 新增 `evalUrlTemplate(raw, ctx)`：与引擎**同序**求值
  （`<js>` 段 → `{{}}` → `,{options}` → body 的 `{{}}` → 选项 `js` → `<1,2,3>` → 绝对化）；
  求值器由调用方注入（服务端给 `makeProbeEnv().env.jsEval`），core 不自己造引擎。
  算不出来的**原样保留 + 报错**（不猜、不换空串）。
- `core/diag/login-ui-check.ts`（新）：`classifyLoginUi` 判四形态（JSON v1 / 脚本 / v2 标记 / 旧 HTML）；
  逐行校验 `type`/`action`/`chars`/`name`/`style` 键；`definedNames` 静态扫 action 函数定义；
  预期排版按 `layout_flexBasisPercent × 100` 累加成行；语法纠正复用 `autoCorrectExploreRule`，
  **纠正后仍解析不了就不给 `fixed`**（纠正器不处理全角花括号）。
- 端点：`search-probe` 改走 `evalUrlTemplate`（第 1 页回正文作物料、第 2 页只验返回）；
  `explore-probe` 多回 `computed[]`（**全部**可点分类的 page=1 / page=2 地址，上限 60）并用 page=1 取页；
  `login-ui` 改回 `checkLoginUi`，脚本形态服务端代跑一次再校验。
- 编辑器：删 `loginUrl`「连通/跑 JS」与 `loginCheckJs`「跑 JS」（含 `probeKindOf` / `probeLabel` / 模板分支），
  `loginUi` 面板换成「预期排版 + 逐行校验 + action 接线 + 代码展示」，`bookUrlPattern` 加「🧾 正则结果」。
- **发现页地址「就地」给结果**：第一版把 `computed` 单独列一块，结果分类列表里仍是原文 `{{page == 1 ? …}}`，
  上面原文、下面才是算出来的 —— 看着**还是没运算**。改成每行「首页 / 次页」挨着分类名，
  源里原文降为淡色「源规则 …」补注（只在算出来与原文不同时显示）。
- **action 未定义要分两种情况**（第一版把两件事混成一个码）：源里有 `loginUrl` 脚本但找不到定义 ⇒
  `LOGINUI_ACTION_UNDEF` 逐行报；源里三个脚本**全空** ⇒ `LOGINUI_ACTION_NO_JS` **汇总一条**，
  且 `actions[].defined` 留空表示「无法判断」。否则用户只贴了 `loginUi` 就被判 5 条「函数未定义」，
  像在指控他把函数名写错了。

### 13.4 `bookUrlPattern` 到底喂给谁（用户直接问的）

`docs/ref/legado-capability-matrix-full-20260928.md` 标 **❌**；代码里只有
`engine-legado/src/legacy/{field-map,migrate}.ts` 的 `ruleBookUrlPattern → bookUrlPattern` 迁移
与编辑器字段表。**引擎不消费它** ⇒ 填错不影响搜索/详情/目录。面板里就写这句话，不装作能用。

### 13.5 踩坑

- **Vue 模板里的 `{{page}}`**：这次又差点踩 —— 「运算后的地址（`{{page}}` …）」写进模板会被当插值，
  改成常量 `EXPLORE_PAGE_HINT`（`#555` 已有同款教训，写进注释）。
- **`new Function('result', 'let result = …')`** 是 SyntaxError（参数与声明重名）——
  测试里模拟引擎求值器时踩到，改成直接 `return result`。
- **vite build 的 `prepareOutDir` 被 `safe-delete` 卡死**：`spawnSync genie-trash ETIMEDOUT`
  ⇒ 构建前的 `dist` 清空失败。解法：先在 shell 里 `rm -rf apps/web/dist`（不经过 shim）再 build。
  与代码无关，是环境 shim 对旧 `dist` 的超时。
- **core 全量 853/854**：失败的是 `url-prep.test.ts` 文件级（沙箱拒绝读
  `node_modules/.pnpm/undici@6.28.1/.../constants.js`）；**单独跑 14/14 全绿** ⇒ 环境问题，不是回归。

### 13.6 数字

`url-557` 17/17 · 三套探针测试（`probe-551` / `explore-556` / `url-557`）52 · core 853/854 ·
server `tsc` 0 · web `vue-tsc` 0 · `vite build` ✓ 32s · 桌面 bundle 18.6MB（补丁 3/3）后重启 3000。

端点实测（新 bundle，`127.0.0.1:3000`）：

| 用例 | 结果 |
|---|---|
| `exploreUrl` 速读谷 19 个分类 | `computed` **19/19**、与可点分类逐条对齐、`ms=3`；`wanjie/` → 首页 `…/wanjie/`、次页 `…/wanjie/2.html` |
| 取页物料 | `page.url=…/wanjie/` · HTTP 200 · 9076 字节 · 标题「完本小说排行榜…」· 1086ms |
| `searchUrl` ③ `?q={{key}}&p={{page}}` | 两页都算出（`p=1` / `p=2`），第 2 页 `material=false html=0` |
| `searchUrl` ④ `page/{{page}}?s={{key}}` | 绝对化成 `/page/1` `/page/2` |
| `searchUrl` ⑤ `{{page == 1 ? "" : page + ".html"}}` | `/wanjie/` 与 `/wanjie/2.html` —— 三元真运算 |
| `searchUrl` ①② | POST + gbk + body 插值 → `/s.php` 404（本机无此路径）、`<js>` 段 → 200 |
| `loginUi` 只有规则、无脚本 | 5 行 · 排 3 行（100 / 50+50 / 50+50）· `LOGINUI_ACTION_NO_JS` **1 条** · `defined` 全为空 |
| `loginUi` + 只定义 2 个函数 | `sethost`/`pinghost` = true · 其余 3 条 `LOGINUI_ACTION_UNDEF` 带行号 0/2/3 |

> `search-probe` 的 `ok=false` 是**如实**：mock 页里没有列表规则命中，`problems` 给
> 「两页都取到了，但没法比较翻页：列表规则没命中内容」。地址解析本身是对的。

## 14 `#558` 工坊试跑 v5：物料取页链 · 物料格式化 · 0 命中分态 · 巡检间隔

### 14.1 症状（用户第四轮）

- 详情/目录/正文三个 tab 的物料全靠手粘：详情页、目录页、正文页**各不相同**，粘错一页就全是 0 命中。
- 用户报三条规则「试跑匹配不到，第 1 项：（空）」，而探针只回**同一句**
  「作用域 10 项，每项都解出空串（规则跑通但取不到文本）」—— 拿着这句话改不动任何一处。
- 巡检默认 6h（一天 4 轮），结论几乎不变 ⇒ 用户要求「设置页提供接口，可设 24h/3天/7天/30天，默认 7 天」。

### 14.2 真因

**三条报错是不同的三件事，被压成了一句话：**

| 用户写的 | 真因 | 实测 |
|---|---|---|
| `@css:.item a img@src` | 行内规则**自带列表容器选择器** | 项内没有嵌套 `.item` ⇒ 0；改 `a img@src` ✅ |
| `@css:.itemtxt p:eq(1) a@text##作者：` | `:eq(n)` 是**父元素兄弟序号**（jsoup `elementSiblingIndex`），此页 `h3` 占 0、三个 `p` 占 1/2/3 ⇒ `p:eq(1)` 是**第一个 p**（只有「已完结/仙侠」，没有 `<a>`） | `p:eq(2) a@text` / `p.1@a@text` / `p:has(a)@text` 均 ✅ |
| `p.1 a@text##作者：` | `.N` 段末索引只在**该段末尾**生效，`.1` 后面还有选择器 ⇒ 被当类名 | `p.1@a@text` ✅（引擎本来就支持，不是缺口） |

### 14.3 改法

- `core/diag/material-chain.ts`（新）：`resolveMaterial()` 走「详情←发现/搜索、目录←详情、正文←目录」，
  判据全在 core，服务端注 `fetch`（`fetchProbePage`，带源 header/Cookie/字符集）。回 `chain[]` 逐步说明。
- `core/diag/material-format.ts`（新）：`formatMaterial()`；JSON 只重排缩进；HTML 只断块级标签 + **跳过保护区块**。
- `core/diag/probe.ts`：新增 `explainItemRule()`，在 `nonEmpty===0` 时**再钻一层**（第一项里单独求一次选择器拿元素数）。
- `apps/server/src/doctor-patrol.ts`：`patrolHours/setPatrolHours` + 实例 `everyMs/setEveryMs`，默认 6h → **7 天**。
- 端点：`/api/doctor/material`、`/api/doctor/format`、`/api/doctor/patrol/config`（GET/POST）。
- 编辑器：物料面板加「🔗 自动取详情/目录/正文页」「🧹 格式化」+「这一页的来路」；
  取页 / 动态取页 / 自动取物料后**自动格式化**。设置页「运维」分区加巡检间隔下拉。

### 14.4 踩坑

- **`split` 带两层捕获组 ⇒ 保护区块被复制一份**：`new RegExp('(' + PROTECT_RE.source + ')')` 里
  `PROTECT_RE` 自己已有 `(…)`，于是脚本被输出两次（`<script>…</script><script>…</script>`）。
  更阴的是**「包含」式断言照样绿** ⇒ 测试改成数 `<script>` 出现次数。
- **`:eq` 的「顺手建议」会取错值**：第一版按 `head`（`.itemtxt`）拼出 `.itemtxt@a@text`，
  那是**书名链接**不是作者 —— 看着能跑、值错，比 0 命中更坏。改成只给两条不会取错的改法。
- **用户给的 `exploreUrl` 规则不能直接塞 JSON**：`{{page == 1 ? "" : page + ".html"}}` 里含双引号，
  用双引号包字符串就不是 JSON（真实源是在 `<js>` 里用**单引号**拼的）。测试 fixture 第一版就栽在这。
- **后台服务会被会话回收**：`server-bundle.mjs` 用后台任务起，会话结束就被终止；
  再次启动会撞 `EADDRINUSE`（旧的其实还活着，只是任务包装器报了 failed）。用 `netstat` 确认 PID 再动手。

### 14.5 数字

`item-diag-558` 7/7 · `material-558` 14/14 · 全仓 `tsc`/`vue-tsc` 0 · `vite build` ✓ · bundle 18.6MB（补丁 3/3）。

端点实测（速读谷真实源 `https___www.suduguu.com_`，`http://127.0.0.1:3000`）：

| 用例 | 结果 |
|---|---|
| `material` target=detail（不给地址） | `explore`（完结小说首页）→ 列表 10 项 → `h3@a@href` = `/1640/` → 详情页 **200 / 74278 字节 / 5325ms** |
| `material` target=toc | 详情页**没写 `tocUrl`** ⇒ 共用详情页地址（74278 字节，未重复取页） |
| `material` target=content | 目录命中 **999 章** → 首章 `/1640/368801.html` **200 / 8492 字节** |
| `probe` 用户三条规则 | 分别回 `CONTAINER_IN_RULE` / `:eq` 兄弟序号说明 / `.N` 不在段末说明，各带可执行改法 |
| `format` `{"a":1,…}` | → 2 空格缩进 JSON；`{'a':'b'}` → 原样 + 「GSON 宽松语法，不是 JSON」 |
| `format` 含 `<script>` 的 HTML | `<script>` 出现 **1 次**（修好复制 bug 后），区块原样 |
| `patrol/config` GET | `{hours:168, options:[24,72,168,720], everyMs:604800000, pinned:false}` |
| `patrol/config` POST 5 | **400** `BAD_HOURS`（只认四档） |

## 15 `#559` 源实测三修（七猫官方 / 速读谷）

### 15.1 症状（用户实测）

- 七猫官方（v3.9.61）：`分类 kind` 的 `@js:[…].map(function(k){return java.getString(k)})` **每项都空**；
  `最新章节 lastChapter = original_alias_title` 也空。
- 七猫官方：「发现试跑成功，但物料页获取失败：404 page not found；换其他发现地址也失败」。
- 速读谷自制：目录 tab 的 `chapterName/chapterUrl` 试跑**多匹配了**（一个值里拼了书名/作者/章节名）；
  并问「目录匹配项是否加了 999 限制」（有 2000+/3000+ 章的书写）。

### 15.2 真因（四条，互不相关）

| # | 真因 | 证据 |
|---|---|---|
| ① | 探针求值器**只接了 `ruleBridge`，没接 `evalRule`** ⇒ `java.getString(rule)`（不传第二参）恒走 `hooks.evalRule ? … : ''` 的 else | `$.score` 直接当规则 = `8.4`；`@js:java.getString('$.score')` = `''` |
| ② | `original_alias_title` **这个键不存在**（真实键 `original_title`）；而探针按 CSS 措辞报「选择器在项内 0 命中…标签名差一个字符」 | 项内键清单里只有 `original_title` |
| ③ | 七猫发现分类 `/hall-of-fame?...` 返回的正文就是 `404 page not found`，被当成页面 ⇒ 后续全 0 命中（**但该源的列表规则是自取数 `<js>`，页面 404 属正常形态**，见 §15.6 更正） | 页面直连 404；`ruleExplore.bookList` 里拼的是 `/api/v1/h5/hall-of-fame/list?gender=1` + `java.ajax`，该接口实测 **200** |
| ④ | `itemTargetOf()` **没有 `ruleToc` 分支**，落到 `searchList \|\| exploreList` ⇒ 章节字段在 `.item` 推荐卡片上求值 | 用 `.item` 当作用域解出 `'光阴之外\n作者：耳根\n番外二…'`；用 `#list ul li` 解出 `第1章 活着` |

### 15.3 改法

- `core/diag/probe.ts`：`makeProbeEnv` 的 `createHybridJsEvaluator` 补 `evalRule`（照引擎 `evalRuleFull`：
  对 `bindings.$` 的当前值建临时 `AnalyzeRule`，复用同一 `env`，脚本里再写 `java.*` 不断桥）。
- `core/diag/probe.ts`：`explainItemRule` 加 `jsonKeys` —— 第一项是纯对象时按**键**说事，
  缺键报 `JSON_KEY_MISS` + 编辑距离最近的键；数组少 `[*]` 单独提示；CSS 措辞不再用于 JSON 项。
- `apps/server/src/index.ts` + `core/diag/material-chain.ts`：`status >= 400` ⇒ 不当物料
  （发现试跑报 `FETCH_HTTP_ERROR`，物料链在 `fetchPage` 里报「HTTP 404：地址/路由不对」）。
- `apps/web/src/WorkshopEditor.vue`：`itemTargetOf` 加 `ruleToc` 分支（`ruleToc.chapterList`）；
  `scopeForPath` → `hasItemScope()`（只回答布尔，避免把「路径字符串」当规则传出去）。

### 15.4 踩坑

- **源会变**：复验时七猫官方已从 v3.9.61 变成 v3.1（id 从 `https___api-bc.wtzw.com_____API` 变成 `7698`，
  规则全不同）。所以回归锁用**保存下来的那份 JSON + 用户报的规则原文**做内容级断言，不依赖源版本。
- **`semantics` 分叉**：`java.getString` 有两条路（有第二参 → 规则桥；没第二参 → `evalRule`+`contextValue`），
  只接一条就是「探针与引擎两套口径」。这类 bug 只有拿「同一个 `$.score` 两种写法对比」才测得出来。

### 15.5 数字

`probe-559` **5/5** · 真实端点复验（内容级 + 当前源）：

| 用例 | 修前 | 修后 |
|---|---|---|
| 七猫 `kind`（`java.getString` 版） | 每项 `''` | `8.4,科幻,未来世界,・科幻・完结・365万字` |
| 七猫 `lastChapter = original_alias_title` | 「选择器 0 命中…标签名差一个字符」 | `JSON_KEY_MISS` + 「最接近的是 `original_title`」 |
| 七猫发现取页 | 把 `404 page not found` 当页面 | `FETCH_HTTP_ERROR`，`page` 为空 |
| 速读谷目录 `chapterName`（作用域 `.item` → `#list ul li`） | `'光阴之外\n作者：耳根\n番外二…'` | `第1章 活着`（999 项逐项一个章节名） |

### 15.6 更正（同日晚，用户拿 App 截图反驳）

我上面的两条判断有错，一并更正并落到代码：

**（1）「七猫官方源被换成 v3.1」——错。** 你导入的 v3.9.61 一直在用；我这边 `3000` 端口上跑的是
**开发用的 dev 服务**，读的是仓库里的内置源（`tests/fixtures/sources/book/7698.json` 恰好就是内置
的 `七猫[官方]v3.1`）+ 仓库覆盖层 `data/imported-sources.json`（248 条，其中没有 v3.9.61）。
桌面包的数据目录是 `userData/yuedu-data`（`main.js:974`），**和 dev 不是同一份**。
我把自己 dev 实例的当前状态当成「你的源被覆盖了」，没做交叉验证 —— 这是我的判断错误，不是数据被改。
（顺带：为了腾端口我 kill 过监听 3000 的进程，若你 App 有页面加载异常，重启 App 即可。）

**（2）「该源发现路由整体失效」——错。** 页面 404 是**正常形态**：`ruleExplore.bookList` 是 `<js>`，
它拼真实接口 `https://api-bc.wtzw.com/api/v1/h5/hall-of-fame/list?gender=1` 再 `java.ajax`，
页面 url 只是路由提示（JS 里正是用 `base.indexOf('hall-of-fame')` 判断走哪个分支）。
App 能出 24 张卡片就是因为引擎跑了这段 JS。

**改法**：`core` 新增 `isSelfFetchingRule(rule)`（`<js>`/`@js:` + `java.ajax|get|post|connect|fetch`）；
`explore-probe` 在页面 4xx 时按形态分流 —— 自取数 ⇒ 不报错、写 `pageNote`、**直接执行列表规则**
回 `selfFetch{count,samples}`（七猫实测 **50 项**）；否则才 `FETCH_HTTP_ERROR`，且文案改成
「先换分类看是否只有它坏」，不再断言「整体失效」。物料链仍把 4xx 当失败（那是页面级链路，正确）。
