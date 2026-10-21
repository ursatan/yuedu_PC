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
