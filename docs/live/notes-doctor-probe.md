# 源医生 · 试跑手册（按字段形态）：发现 / 搜索 / 列表容器 / 登录

> 从 [`notes-doctor.md`](notes-doctor.md) §4.2 拆出（`#556`，理由同 `#263` 拆册：单文件到上限）。
> 总纲、三条不变量、内联诊断见母文件；本文只讲**点哪个按钮、跑出什么、判据在哪**。
> 判据源码：`packages/core/src/diag/{probe,url-probe,explore-probe,material-chain,material-format}.ts` · `apps/server/src/renderer.ts`。

## 1 发现试跑：`exploreUrl` 不是选择器，它要「产出」分类表

Legado 的 `exploreUrl` 有**三种形态**（判据 `classifyExploreRule`，与引擎 `parseExploreKinds` 同序）：

| 形态 | 长什么样 | 怎么跑 |
|---|---|---|
| **脚本** | `@js: …` / `<js>…</js>` | 真跑一次（同一个源桩、同一套 `java.*` 桩），把返回值摊开 |
| **JSON / 对象数组** | `[{"title":"都市","url":"/dushi/"}]` | 先 `JSON.parse`，失败回落按 JS 字面量求值（单引号、无引号键都合法） |
| **文本** | `完结::/wanjie/&&都市::/dushi/` | 按 `&&`/换行切分，每行「名称::URL」 |

三种形态的语料实测（原 `data/sources/book-482`，现 `data/seed/bookSource.json`；364 个有发现页的源）：**json 151 · js 96 · text 117** ——
所以不能只支持一种。

结果面板给：**形态 · 分类 N 个（可点 M 个）· 每个 title → 首页 / 次页 · 问题 · 可自动纠正项**。

### 1.1 分类地址是**求值**出来的，不是原样显示的

分类 url 里照样能写表达式，最典型的是速读谷那种「首页没有页码、次页才有」的写法：

```
https://www.suduguu.com/wanjie/{{page == 1 ? "" : page + ".html"}}
```

`{{…}}` 里是**一段 JS**（三元、`+`、`page` 都能用），不是占位符替换。`#557` 起每个可点分类
都按引擎同一条链（`evalUrlTemplate`）算 page=1 / page=2 两个地址，**就地**写在分类名后面：

| 分类 | 首页（page=1） | 次页（page=2） |
|---|---|---|
| 完结小说 | `https://www.suduguu.com/wanjie/` | `https://www.suduguu.com/wanjie/2.html` |

源里的原文会以淡色「源规则 …」补在后面（原文与算出来的不同才显示）—— 这样既能确认「算对了」，
又随时能看回原文核对自己写了什么。**算不出来的会当场报错**（`NEED_REAL_RUN`），不会静默留一个带
`{{…}}` 的地址让你去点。

**问题分两类**，只有语法类的给「🛠 自动纠正并复跑」（字节级补丁，不重排格式）：

| 能自动修 | 只说明、不代改 |
|---|---|
| 全角标点（`：` `，` `“ ”` `‘ ’`）· 键名后误用 `::` · 漏逗号（`}{`）· 尾逗号（`,]`）· 括号未闭合（末尾补齐） | 缺 `title` · `url` 为空（引擎会当**分组标题**，不可点）· url 是相对路径 · 脚本报错（如 `host is not defined`） |

> ⚠️ 文本形态**只修全角 `：：`**：`::` 是它的正确分隔符，全角逗号在标题里很常见 —— 用 JSON 那套去修
> 会把对的改坏（实测 `完结::url` 被改成 `完结: url`）。脚本报 `host is not defined` 是**真错**：
> Legado 的 `exploreUrl` 脚本里没有 `host`（绑定只有 `$` / `infoMap` / `key` / `page` / `source`），真跑同样报。

**首个可点分类的页面会被取回来当「发现 tab 的物料」**（引擎就是拿 `clickable[0].url` 去取页），
所以紧接着点「书籍列表 / 书籍名」就是在**那张发现页**上匹配；发现页是懒加载/SPA 时勾上「首个分类动态取页」。

## 2 搜索试跑：URL 是**求值**出来的，不是替换出来的

`#557` 起 `searchUrl` 走 `evalUrlTemplate`（引擎同一条构造链），四种以前跑不了的写法现在都能跑：

| 写法 | 以前 | 现在 |
|---|---|---|
| `/s.php,{"charset":"gbk","method":"post","body":"…s={{key}}"}` | 只切尾巴、body 不插值 | 切尾巴 + **body 也插值**，charset/method 生效 |
| `<js>result = getServerHost() + "/i/sor.aspx?key=" + encodeURIComponent(key)</js>` | 直接「需真跑」 | **真跑 JS 段**（`jsLib` 里的函数可见） |
| `/search.php?q={{key}}&p={{page}}` | 能算，但第 2 页没人验 | 能算，且**第 2 页真发一次** |
| `page/{{page}}?s={{key}}` | 相对地址原样发出 | 按 `bookSourceUrl` **绝对化** |

`{{…}}` 里是 **JS 表达式**（不是占位符）：`{{page == 1 ? "" : page + ".html"}}` 这类由求值器算，
bindings 与引擎 `AnalyzeUrl.evalJS` 同一组（`key`/`page`/`baseUrl`/`result`/`source`）。
算不出来的（`{{$.id}}`）**原样留在 URL 里并报错** —— 不猜、也不悄悄换成空串（那会请求假 URL，再被误读成「站点 404」）。

两页分工是硬规矩：

- **第 1 页**：取页 + 跑 `bookList` 数命中 + 首项书名 ⇒ **正文自动成为后续试跑物料**；
- **第 2 页**：只验「能不能正常返回」（状态 / 字节 / 列表命中 / 首项是否与第 1 页不同）⇒ **不回正文**。
- **翻页判据 = 第 2 页首项是否与第 1 页不同**，不是「HTML 是否相同」——很多站两页 HTML 结构全同。
- 「实际请求」把 method / URL / body / charset 逐页列出来：规则算错了要能一眼看见错在哪。

## 3 列表容器与行内字段：给「元素」，不给「元素的文字」

- `bookList` / `chapterList` 走 **▶ 匹配**：给命中数 + **每个命中元素的完整 HTML**（逐条可滚动，默认前 30 条）。
  Legado 里它本来就是**元素列表**（`getElements`），「命中 10 个」是正常的 —— 以前按单值跑，
  `getString` 会把 10 个卡片的文字用 `\n` 拼成「书名已完结仙侠作者：…」一大坨。
- `name`/`author`/`chapterName`… 走 **▶ 试跑（按项）**：先取列表项，再**在项内**求值。
- 作用域**按引擎口径算**，不按字段名猜（`BookList.kt:85-87`）：搜索取 `ruleSearch.bookList || ruleExplore.bookList`；
  发现侧 **`ruleExplore.bookList` 为空 ⇒ 整个 `ruleExplore` 被 `ruleSearch` 取代**（不是逐字段回落），
  非空则只用 `ruleExplore`，留空字段就是空。探针按这条跑，并在结论第一行注明用的是哪一边。

## 4 登录界面 `loginUi`：只校验规则，不渲染界面（`#557` 起）

用户 2026-10-21 定的口径：预览**只给代码 + 校验**。渲染一遍只能告诉你「长这样」，说不出「为什么长这样」；
要改规则得看「行 / 宽度 / action / 定义」这四列。

四种形态（判据 `classifyLoginUi`）：

| 形态 | 长什么样 | 怎么处理 |
|---|---|---|
| **JSON 行数组**（主流：语料 37 个 loginUi 里 28 个） | `[{"name":"⚡ 智能换源","type":"button","action":"smartswitch()","style":{"layout_flexBasisPercent":1.0}},…]` | 真解析（**GSON 宽松**：`flase`、单引号都能读）→ 逐行校验 |
| **脚本** | `@js:` / `<js>` 返回数组文本 | 服务端**代跑一次**（同一份源桩）再校验 |
| **LoginUiV2** | `{"version":2}` | 只是标记：行由 `loginUrl` 的 `loginUi(state)` 产出，静态只能确认标记写对 |
| **旧 HTML** | `<button action="…">` | 结构解析（非标准形态，会提示改 JSON） |

给什么：

- **预期排版**：按 `style.layout_flexBasisPercent × 100` **累加成行**（1.0 独占一行、两个 0.5 并排）。
  这是「按规则算出来的**预期**」，不是渲染结果 —— 但改规则要的正是这个。
- **逐行校验**：`type` 只认 `text/password/button/label/toggle/select`；`button`/`toggle` 必须有 `action`；
  `select` 要有 `chars`；v1 用 `name` 当键（重名会互相覆盖）；`style` 只认两个 `layout_*`。
- **action 接线**：`fn()` 形态去 `loginUrl`/`loginCheckJs`/`jsLib` 里**静态查函数定义**，查不到就直说
  「点了会报 `xxx is not defined`」；绝对 URL 的 action 标注「点了直接打开页面」。
  两件事**必须分开**说，否则会冤枉用户：
  - 源里**有**登录脚本、但确实找不到这个函数 ⇒ `LOGINUI_ACTION_UNDEF`（逐行报，带行号）
  - 源里**根本没有**登录脚本（三个都空）⇒ `LOGINUI_ACTION_NO_JS`（**汇总成一条**，`actions[].defined` 留空 = 无法判断）。
    这不是「函数名写错了」，是「还没写 loginUrl」 —— 5 个按钮不该刷 5 条「未定义」。
- **语法自动纠正**：全角标点 / 漏·尾逗号 / 括号未闭合（与发现试跑同一份纠正器）。
  ⚠️ 纠正后**仍解析不了就不给 `fixed`**（纠正器不处理全角花括号 `｛｝`、缺引号）——
  给一个「点一下更坏」的补丁比不给更糟。

> ⚠️ **预览不执行这些函数**（用户问的「能执行相应位置的 JS 吗」）：action 里多是 `java.post`（发请求）、
> `java.startBrowserAwait`（拉浏览器）或依赖源 Cookie 的东西，代跑会给**假结论**（少一步就报错，
> 你会以为规则写错了）。真执行走头部 **「登录」** 按钮。
>
> ⚠️ `loginUrl` / `loginCheckJs` **不单独给按钮**（`#557` 移除）：没登录态时连通与「能不能跑通」
> 都没意义；它们的源码在这里只当 action 的**定义来源**。

## 5 书籍 URL 正则 `bookUrlPattern`：匹配的是**一个 URL 串**

- Legado 里它是「详情页 URL 正则」，用来判断**某个书籍详情页 URL 是否属于本源**；
- **本仓引擎当前不消费它**（能力矩阵标 ❌，代码里只有 legacy 迁移 `ruleBookUrlPattern → bookUrlPattern`
  与编辑器字段表）⇒ 填错**不影响**搜索/详情/目录解析；
- 所以「🧾 正则结果」只做一件事：拿样本 URL 试这次编译与命中（含分组），看**正则本身写对没写对**。
  编译失败要留意 Java 专有语法（占有量词 `*+`、`\p{IsHan}`）——浏览器与运行期可能都不认。

## 6 详情 / 目录 / 正文：不给地址就**顺着链往上找**（`#558`）

三个 tab 的物料本来各有来路，以前全靠人手动粘。「🔗 自动取详情/目录/正文页」按下面的顺序走，
**每一步都记进「这一页的来路」**（自动取错了，光看页面是看不出来的）：

| 目标 | ① 用户给了地址 | ② 没给，往上找 | ③ 兜底 |
|---|---|---|---|
| **详情** | 直接取 | 发现页**首个有地址的分类**的首页 → 首个 `bookUrl` → 取详情页 | 没有发现规则 ⇒ **自动搜一次**（默认 key `的`，取第 1 页）→ 首个 `bookUrl` |
| **目录** | 直接取 | 详情页的 `tocUrl` → 取 | `tocUrl` 为空 ⇒ **与详情页共用同一地址**（引擎同口径，不重复取页） |
| **正文** | 直接取 | 目录页里**首章**的 `chapterUrl` → 取 | 取不到首章 ⇒ 退回目录页并说明 |

判据在 core `resolveMaterial`（`diag/material-chain.ts`），服务端只做 IO（`fetchProbePage`，带源 header/Cookie/字符集）。
**相对地址一律补全**（`resolveUrl` 按 `bookSourceUrl`），所以 `h3@a@href` 解出 `/1640/` 也能直接取。

> ⚠️ 两处「退一步」必须看得见：列表页取不到 `bookUrl` ⇒ 退回**列表页**当物料；正文取不到首章 ⇒
> 退回**目录页**。这两种情况下 `errors` 里一定有话，不能让列表页冒充详情页。

格式（`#558` 起取回的物料**自动格式化**，另有「🧹 格式化」按钮处理粘贴内容）：

| 形态 | 怎么处理 | 不许做的事 |
|---|---|---|
| JSON | `JSON.parse` → `stringify(…, 2)` | 删键 / 换顺序 / 补默认值 |
| HTML | 只在**块级标签**前断行 | 动文本节点；**碰 `<script>/<style>/<pre>/<textarea>` 区块**（往里插换行会打断 JS 字符串，是真的改坏） |
| 文本 | 折叠 3+ 连续空行 | 动行内单换行 |

「看着像 JSON 但解析不了」（GSON 宽松语法：单引号 / 裸标识符）⇒ **原样不动并说明**，
否则点一下「格式化」什么都不会发生，用户以为按钮坏了。

> **「跑出来是空」怎么读**（0 命中的四种成因、JSON 键名诊断、4xx 错误页/作用域串项）
> 已拆到 [`notes-doctor-probe-miss.md`](notes-doctor-probe-miss.md)。
