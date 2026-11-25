# 2026-10-24 开发日志

## 1. 概览（用户 10-24 实测三项，`#591`~`#593` 当轮闭环）

| 编号 | 用户反馈 | 修法 | 验证 |
|---|---|---|---|
| `#591` | 七猫[官方]v3.9.61 详情页书名三点 | 删提示文案行 · hover 改 `dotted` · 可点区收到文字本身 | web 544/544 |
| `#592` | 书院发现页 📷🔞HentaiCosplay「本话图片加载为空」 | `content` 补 `book.type`（照抄 `BookSource.getBookType()`） | 端到端 0 ⇒ **116 张**；engine-legado 257/257 |
| `#593` | 详情页上部区域（封面等高 · 截断 · 字号） | 封面跟随信息区实高 · 各行不换行截断 + tooltip · 书名 31⇒29 | web 544/544 |

## 2. `#591` 书名可点区域：为什么原来「整条空白都能点」

`#585` 把点击绑定挂在外层 `.det-name` 上，而它是 `flex: 1 1 auto`
（要占满「书名 → 📌 书评按钮」之间的剩余宽度，才能做超长截断）⇒ 点击区 = 整行宽，
连书名与按钮之间的空档都能点。

修法：点击/hover 挪到**内层 `.det-name-text`** —— `display: inline-block` ⇒ 盒宽 =
文字实宽；外层继续 `flex: 1 1 auto` 只管占位与截断。这样「可点 = 看得见的字」，
同时超长截断照旧（`max-width: 100%` + 三件套）。

顺带两点：提示行「💡 点击书名、定制按钮可查看书友评价」按用户要求删除（书名的
hover tooltip 已足够）；hover 下划线从实线改 `dotted`。

## 3. `#592` 取证路径（值得复用：`book.type` 位标记）

### 3.1 病征：图片为空，且**没有任何报错**

用户的形状是「本话图片加载为空」，没有 toast、没有 error——最难分的一类。

### 3.2 定位：从正文规则的分流条件反查

源 `ruleContent.content` 原文：

```js
if (book.type == 64 || book.type == 1088) { …抠 <amp-img> 拼成 <img src="…">… }
else { java.startBrowser(path, book.name); path }
```

`64` = `BookType.image`，`1088` = `image(64) | notShelf(1024)` ⇒ 这个条件就是
「图片书（不管入没入书架）」。而本仓**只有 `detail` 设过 `env.bookData`**，
`content` 从未设过 ⇒ `book.type` 恒 `undefined` ⇒ 恒走 else ⇒ 交回一个
`result.indexOf("source")` 为 -1 时切出来的垃圾串（连 URL 都不是）⇒ 图片全空。

★ 两套编号别混：`bookSourceType`（0 文本/1 音频/2 图片/3 文件/4 视频）是**源**
的属性；`Book.type`（`BookType.kt`：video 4 / text 8 / audio 32 / image 64 /
webFile 128 / notShelf 1024）是**书**的位标记，由 `BookSource.getBookType()`
从前者推出（`BookSourceExtensions.kt:131-139`）：

```
file(3) → text|webFile = 136 · image(2) → 64 · audio(1) → 32 · video(4) → 4 · 其余 → 8
```

### 3.3 端到端验证（真源 + 当日真页）

★ 正文页不是「看书的那个 `/image/...` 页」，而是目录脚本拼出来的
`/story/...`（`source.getKey() + "story" + hexDecodeToString(result).slice(6)`）
—— 第一次取证时我 curl 的是 `/image/` 页（0 个 `amp-img`），差点误判成
「站点改版、源规则已过期」。

真页（`/story/byoru-brazilian-miku-1`，**不带尾斜杠**；带尾斜杠会超时）抓下来
有 **117 个 `<amp-img class="auto-style" src="…">`，而脚本里写死的 `+25` 偏移
正好对上 `<amp-img class="auto-style" src="` 的属性段长度 ⇒ 源规则未过期**。
修复前 paragraphs 是垃圾串 ⇒ 修复后 **116 张图片 URL**（跳步 `+200` 会漏掉个别）。

### 3.4 锁

`content-booktype-592.test.ts` 4/4：图片源 `type=64`（content 与 detail 两条路都读）·
同形态脚本抠图 ⇒ 拿到三张 URL · **防空转对偶**（文本源 `type=8` ⇒ 必须走 else）·
其余类型取值（32 / 4 / 136 / 8）。

⚠️ 读 `book.type` 的值**不能让脚本直接返回 `String(book.type)`**：图片源的正文结果
会再走一遍「图片抽取」，纯数字文本会被抽没（实测拿到 `''`）。把值编进
`<img src="t…">` 里才读得到。

## 4. `#593` 详情页上部区域

- **封面高度 = 右栏信息区实高**：`.det-cover` 从钉死 `260px` 改 `height: auto` +
  `min-height` 下限，靠 `.det-top` 的 `align-items: stretch` 跟随（`CoverImage`
  内部 `height:100%` + `object-fit:cover` ⇒ 比例变化由裁切吸收，不会拉变形）。
- **书名 / 信息区每行不换行 + 超长截断 + 原生 tooltip**：书名 · 作者 · 分组 · 分类
  全量补 `title`。分类行原本继承 `.tag-row` 的 `flex-wrap: wrap`，标签多时会挤成
  两行、把右栏撑高（封面跟着变高）⇒ 改 `nowrap` + 裁切，完整分类走容器 `title`。
- 书名字号 -2（31 ⇒ 29）。

## 5. 验证与产物

core 931 · engine-legado **257/257**（253 + 4 新锁）· web **544/544** ·
typecheck 0 · check:docs 0 超标（backlog 压 `#583` 流水行 + 新三行；status 压旧记录）。
提交：`27a079d`（web `#591`/`#593`）· `08ba55a`（engine `#592`）。

⚠️ 网页改动刷新即生效；`#592` 在服务端 ⇒ 需重启 `:3000`（或跑桌面端新 bundle）。

## 6. 终验：server 全量 160/161，唯一失败是 （非回归）

本轮改的是 engine + web，server 源码一行未动；但 server 全量挂了一条
，失败形态是「浏览器未在预期时间内开启调试端口」——
与  修复前**一模一样**。按纪律不直接当抖动放过：单跑该用例 **5/5 全绿**
⇒ 判为**全量并发（真 Chromium + 161 条）下的负载偶发**，非本轮回归。
（该用例是仓库唯一跑真 Chromium 的端到端锁，高负载下偶发此前也见过。
 若后续连续出现，应回到  的「按 profile 收割」思路再查，不要靠重跑掩盖。）

产物：bundle 与 web dist 已重建（bundle 含 、dist 含 ）；
 未跑（桌面打包副本，上轮被沙箱批量删除护栏拦下，本轮同样跳过）。


---

## 10 · 全量基线 2026-10-24（737 源 · 闲时档）

**跑法**：`PROFILE=night TAGPREFIX=bn SEG_START=n MAX_SEG=1 bash scripts/baseline-segmented.sh`，
8 段（100×7 + 37）= **737 源**（内置语料 + 导入）。临时实例端口 3571~3578、
独立 `YUEDU_DATA_DIR=tmp/e2e-bn`（kv/overlay/cookies 副本），**未碰用户 3000**。

**结果**：至少一条链通到正文 **359/737（49%）** · 搜索链四段全通 303/381 · 发现链 263/361；
失败 419 = 引擎侧 133 · 站点侧 104 · 非故障 182。
文档 → `docs/live/baseline-2026-10-24.md`（新脚本 `scripts/baseline-report.mjs`）。

**脚本改造（`#594`）**：链 `auto` 按源能力选 · 发现链首分类无卡片就依次再试（最多 6 个）·
两档护栏 `day/night` · 每批 100 · `SEG_START/MAX_SEG` 跨调用续跑 · 护栏读数改读服务端 `/api/diag`
（原来读脚本自己的 env，恒打印默认值假象）。

**引擎侧 Top3**：
- `#595` NULL_DEREF **65 源**：`source` 在脚本作用域为 undefined。已在 L1 `full` /
  jsLib 预编译 `scope` / worker `full` **三处**加兜底；core **935/935**、engine-legado **257/257**、
  4 条回归锁。⚠️ **实机复跑 65 源：全通 3 · 仍同错 55 · 其它 7 ⇒ 未结案**，还有第四条路径没定位。
- `#596` 影视源 `content` → `play`（`engine-maccms` 只有 `play`，前端 `stores/player.ts` 同源）⇒ **33 → 0** ✅。
- `#597` `result.toArray()`（Java List 语义，宿主 + worker 同判据）✅。
- `#598` 顶层 `return`、`#599` `doc.createElement` 挂账（后者属 document 白名单有意不实现）。

**踩坑**：① 段计数变量 `n` 被就绪循环里的 `n=$(curl…)` 覆盖 ⇒ 段预算失效（改名 `cnt`）；
② 一次调用跑 2 段会被 10 分钟上限截断，改每段一次调用；
③ `new Function` **允许**顶层 return ⇒「编译预检再包 IIFE」的写法判不出 `Illegal return statement`。


---

## 11 · `#595` 结案：真因是「源库 jsLib 顶掉宿主内置 `Map`」

**之前的判断是错的**：三处 `source` 兜底只让「不崩」，实机 65 源只转好 3 个。这次换成
**最小复现**（拿真实远端 jsLib 直接喂 L1/worker 两条求值器），一次定案：

```text
at new Map (js.ts …)              ← 宿主桩里的 new Map([['账号','u1']])
at Object.getLoginInfoMap (宿主桩)
at Map (jsLib)                    ← 源库自己实现的 function Map(e)
```

- 聚合类源（qyyuapi 系）的 jsLib 普遍自带 `function Map(e){ const {source}=this; … }`；
- L1 为仿真 Rhino「函数声明即全局」把 jsLib 每个函数 `globalThis[n]=n` ⇒ **Node 内置 `Map` 被顶掉**；
- 求值**期间**宿主的桩被回调，桩里 `new Map([...])` 调到源库版（`this` 是新实例、没有 `source`）
  ⇒ `undefined.getLoginInfoMap`。`finally` 的还原救不了（污染发生在求值中）。
- 同一段 jsLib 在 **worker** 里正常 —— 因为 worker 的 `__yueduAttachJsonMap` 不用 `new Map`，
  所以「脏目录/单发」和「干净目录/并发」表现不同，把排查带偏过一轮。

**修法**：`hoistStmts`（宿主 `selector/js.ts`）与 `__yueduHoist`（worker）**跳过内置全局名**
（`BUILTIN_GLOBAL_NAMES` 68 个：`Map/Set/Date/String/Number/JSON/Math/…`）。
语义不退化：jsLib 函数本来就在求值作用域里可见（`with(__yueduScope)` / `fn` 作用域）。
**放行口**：源真写 `this.<内置名>(` 时仍照旧 hoist —— 语料里只有晋江文学 1 例（`this.Map("fl")`），
不为治 65 源而打挂它。

**复验**（新 bundle + 干净数据目录，`PROFILE=night`）：
| 指标 | 修复前 | 修复后 |
|---|---|---|
| 65 源「至少一条链通到正文」 | 2 | **25** |
| 其中 `RULE_PARSE:NULL_DEREF` | 57 | **2** |
| 晋江文学 | `toArray` 报错（第 1 步） | 前进到 `getHeaderMap`（既有缺陷 `#601`） |

测试：`source-binding-594.test.ts` **7/7**（新增「jsLib 的 `function Map` 不得覆盖宿主 Map」L1+worker 两条，
以及「`this.Map()` 放行」反向守卫）；core **938/938**、typecheck 0。

**新挂账**：`#600` qyyuapi 系 9 源 `source.getVariable()` 空 ⇒ `JSON.parse('')`（`loginUrl` 从未执行，
源变量没初始化）；`#601` 晋江 `this.getHeaderMap` 缺失。

**方法论**：这类「求值器污染宿主」的问题，**服务端日志抓不到栈**（Error 跨 worker 后只剩宿主帧），
可用的三条路：① 拿真实 jsLib 写最小复现（本次决定性的那条）；② `YUEDU_DEBUG_JS_FAIL=1` 落 L1 现场；
③ 临时给 bundle 的 catch 打 `e.stack`（记得跑完还原）。


---

## 12 · `#598` 顶层 `return` + `#600` RSS 源变量 + 第二轮全量

### `#598` 顶层 `return`（可乐小说 / 得奇小说，2 源）

真因：code 是 `eval(...)` 执行的，**eval 是 Script 上下文 ⇒ 顶层 `return` 非法**
（`Illegal return statement｜运行期 3:16 | return {`）。
之前判「无法修」是因为用 `new Function(src)` 做编译预检 —— 那是**函数体**上下文，允许顶层 return，
所以永远判不出来（已实测）。

修法改成**失败后重试**：首次照常执行，只有真抛 `Illegal return statement` 才把整段包一层 IIFE 重跑
（L1 `l1Eval(code, bindings, retried)` + worker `runEval(msg, retried)` 两处同一判据）。
⇒ 能跑的脚本零额外开销，也不会误伤函数体内部的 `return`。core **941/941**、3 条回归锁。

### `#600` RSS 源变量（qyyuapi 系 9 源）

两层原因叠在一起：
1. **RSS 引擎根本没有源变量的持久层** —— `source-var:<id>` 的 prime/persist 只写在 `engine-legado`
   里（包内私有）。所以 `source.getVariable()` **恒为空串**，磁盘上有值也读不到；
2. 源变量的唯一初始化入口是 `loginUrl`（`eval(String(Reload('.../loginUrl.js')))` 里的 `put($$$)`），
   而它从来没被自动跑过。⇒ `JSON.parse('')` ⇒ header/sortUrl 全崩。

修法（`engine-rss/env.ts` 新增 `primeSourceVariable`，`prepare` 里 await，并与 header prime 串行）：
① 读持久层 `source-var:<id>`（与 legado **同一个键**，两引擎共用数据）→ ② 仍空且 `loginUrl` 是
**语句**形态才跑一次（定义 `function login()` 的表单式**不自动跑**，那要用户填的账号密码）→
③ 拿到值就**落盘**。3 条回归锁（含「已有值不重跑」「表单式不跑」两条对偶）。

实机验证：剧迷源的 `source-var:___js____Get__url_____` 已写入 `$$$`（`original` 对象含 url）。

### 第二轮全量（8 段 · 737 源 · `PROFILE=night`）

| 指标 | 首轮 `bn` | 二轮 `r2` |
|---|---|---|
| 至少一条链通到正文 | 359（49%） | **395（54%）** |
| NULL_DEREF | 61 | **2** |
| ILLEGAL_RETURN | 3 | **0** |
| 逐源 | — | 变好 69 / 变差 33 / 不变 635 |

变差 33 里 **26 是 60s 网络超时**（跑批期间本机 DNS 抖过）；抽 4 个变差源单发复跑（`wk1.json`）
**3 个恢复全通**，只剩 qyyuapi 系的「影视聚合(资源站)」仍 12s 超时 —— 那是 `#600` 首次初始化
（下载 loginUrl + put）的一次性成本，落盘后第二次就快。

### 挂账（本轮不动）

- `#599` `document.createElement`（话本小说，1 源）：属 document **成员白名单有意不实现**
  （那段代码在 WebView 里跑，我方 evaluator 不碰），给了显式留痕，不是缺陷。
- `#601` `this.getHeaderMap is not a function`（晋江/剧迷/得奇等）：**既有缺陷被前进暴露**
  （以前卡在更早的 `toArray` / `source` 缺失）。本轮试过「内置名 shim（`new.target` 分流）」方案，
  能修 `this.Map()` 但**修不了 lib 内部自己 `new Map(...)`**（源库自身 bug），故回滚，留待单独取证。


---

## 13 · `#595`/`#597`/`#601` 结案：先对照上游 legado，再定修法

用户要求先查上游（`F://legado`，已更新到今日）再动手。对照结论如下（**上游实现与本仓的差异点**）：

| 主题 | 上游 legado（`F://legado`） | 本仓此前 | 结论 |
|---|---|---|---|
| jsLib 注入 | `SharedJsScope.getScope()`：把 jsLib 求值进**独立 `ScriptBindings`**（`RhinoScriptEngine.getRuntimeScope`），再 `preventExtensions(scope.globalThis)`；每次规则求值 `bindings.chainTo(sharedScope)` ⇒ **本作用域独立 + jsLib 走原型链**（`modules/rhino/.../ScriptBindings.kt:32`） | L1 把 jsLib 的**每个顶层函数直接挂到真 `globalThis`** | ★ 架构差异的根源：上游每次求值都是**新 isolate**，本仓改的是进程全局 |
| 自定义 `Map` | jsLib 里 `function Map(e)` 与 JS 内置 `Map` **同名共存**（qyyuapi 系、晋江都是）；上游靠 isolate 隔离，规则里 `new Map` 拿到的是 jsLib 版 | 直接覆盖 `globalThis.Map` ⇒ **宿主自己的 `new Map` 也被劫持** | 见下（`#595`/`#601` 真因） |
| `this` 的成员 | `getHeaderMap` 属于 **`source`**（`RuntimeObjectCompletionLanguage.kt:122` 的 source 成员表），`this` 上没有 | 本仓 `makeThisScope` 给了 `this.getHeaderMap`（比上游更宽） | 晋江 jsLib 写 `this.getHeaderMap()` 属源缺陷（见下） |
| `document` | **Rhino 规则环境里没有 `document`**（全仓 grep 零注入；只有 webView/webJs 载荷里的 HTML 会引用） | 本仓给了只读成员白名单 | `#599` 的「有意不实现」有了上游依据 |
| Java List | 真 `java.util.ArrayList` ⇒ `toArray()` 是 Java 方法 | 复刻 List 语义（`attachJsonMapMethods` 补 `toArray`） | `#597` 与上游一致 |

### `#595` + `#601` 是**同一条链**（一个真因、两种表现）

源库 jsLib 普遍自带 `function Map(e){ … }`，本仓 L1 把它挂到真 `globalThis.Map` ⇒ 宿主内置 `Map` 被顶掉。
求值**期间**宿主被回调（`source.getLoginInfoMap()` 桩里 `new Map([...])`）就调到源库版：

- 源库版里 `const {source}=this` ⇒ `undefined.getLoginInfoMap`（**`#595`**，61 源）
- 源库版里 `this.getHeaderMap()` ⇒ `new` 出来的实例没有这方法（**`#601`**，晋江/剧迷/得奇）

决定性栈：`at new Map (jsLib 定义处) ← at Object.getLoginInfoMap (宿主桩)`。

### 修法（三处配套，缺一不可）

1. **`new.target` 双语义 shim**（宿主 `hoistStmts` + worker `__yueduHoist`）：
   `new Map(x)` ⇒ 原生（`NATIVE_GLOBALS` 加载时快照）；`Map(x)` / `this.Map(x)` ⇒ 源库版。
2. **`libScopeFactory` 的 `collect` 对内置名收 `globalThis[n]`（= shim），不再 `bind(原函数)`**：
   否则 `with(scope)` 里 `new Map(...)` 拿到的还是源库版（这条是第一次尝试失败的原因）。
3. **worker 额外把本作用域绑定回指 shim**（`Map = globalThis["Map"]`）：worker 里 lib 与 code
   在**同一个 eval 作用域**，`new Map` 会走 lib 的函数声明（词法），绕过 globalThis。

### 复验

| 源 | 修前 | 修后 |
|---|---|---|
| ⚡📂得奇小说 | `Illegal return` / `this.getHeaderMap is not a function` | **全链路通**（search 15 / detail 474 / toc 474 / content 72） |
| 🏷晋江文学 | `this.getHeaderMap is not a function` | search/detail/toc **全通**，发现页 **566** 条（content 0 → 见下） |
| 18 源专项复跑 | `NOT_A_FUNCTION` 若干 | **`NOT_A_FUNCTION` 归零**，变好 5（七猫·API / Hi歌曲 / 麻豆 / PO18 / 九九藏书），变差 3 全是网络超时 |

测试：新增 `source-lib-map-shim-601.test.ts`（L1+worker，断言「桩里的 `new Map` 不被劫持 + `this.Map()` 仍走源库」），
并把 `#595` 的旧断言从「`String(Map)` 是 native」改成**行为**判据（`new Map()` 得到原生）——
因为修好后 `globalThis.Map` 是 shim 而非原生对象本身，**判据必须看行为**。core **943/943**。

### `#599` 为什么「有意不实现」

1. **上游的规则求值环境里没有 `document`**（见上表）；它只存在于 webView/webJs 的页面上下文。
2. 本仓为了兼容「读 `document.title` / `document.body`」这类源，做了**只读成员白名单**
   （`documentElement/body/head/title/getElementsByTagName/getElementById/querySelector(All)`），
   数据来自已 parse 的 jsoup 树 —— **造不出可渲染/可插入的节点**。
3. `createElement` 需要「可变 DOM + 渲染」；给它假实现只会把「本该在 WebView 里跑的 UI 代码」
   搬到服务端跑，产出**看起来成功、实际不可用**的结果（本仓明令禁止的假通过形态）。
   ⇒ 保持白名单不扩，留痕提示用户在浏览器侧完成。

### 残留（不是缺陷）

晋江 `content` 仍 0（search/detail/toc 都通）：其正文规则用 `java.startBrowserAwait` 过闸页，
属**渲染层能力**范畴，与本次三条无关，已在下轮观察名单。


---

## 14 · 引擎侧欠账盘点（按新纪律：先查上游）+ `#602`/`#603` 修复

用户确立纪律：**引擎侧问题先查 `F:\legado` 对应实现，按移植做，不自己发明方案**（已写入项目约定）。
本轮按此执行，并做了一次系统性盘点。

### 盘点方法（可复用）

1. **失败面分类**：r2 基线 737 源 / 395 通 → 342 未通，按 `detail.input` 原文分「网络 / 解析 0 条 / 规则异常 / 不支持」；
2. **抽证**：对非网络类按类别抽样 30 源，逐源打 `/api/run` 拿**真实异常原文**（`tmp/gaps-probe.json`）；
3. **上游求差**：以 `JsExtensions.kt`(77) + `JsEncodeUtils.kt`(28) 去重 **104 个 `java.*`** 为基准，
   用真实求值器 `Object.keys(java)` 探测本仓（74 个）⇒ **缺口 41 个**，再按语料频次排序。

> 坑：只看 `JsExtensions.kt` 会把 `md5Encode`/`aesEncode*` 等**已对齐**的函数误判成「自有扩展」（它们在 `JsEncodeUtils.kt`）⇒ 基准必须取全。

### 本轮修掉的两个（都是引擎侧）

- **`#602` 内置名清单漂移**（4 源）：worker 侧手写了 28 个内置名、宿主 68 个，**漏了 `Proxy`** ⇒
  🎨热辣/包子/MYCOMIC/再漫画 的 header 脚本 `var Proxy = Map('代理：')` 被当普通变量 hoist 成字符串 ⇒
  后续 `new Proxy(...)` 报「Proxy is not a constructor」。修法：**名单由宿主下发**（`__yueduNativeNames`，
  字符串数组可克隆），worker 按名单就地建快照 —— **单一来源，杜绝漂移**。
- **`#603` `MessageDigest` 只实现 `digest()`**（2 源）：番茄系 jsLib 写 `getInstance('MD5').update(bytes).digest()`
  ⇒ `d.update is not a function`。上游是真 Java 类，整组方法都在；按 JDK 契约补齐
  `update(b)/update(byte[],off,len)/digest()/digest(byte[])/reset()/getAlgorithm()/getDigestLength()/clone()/isEqual()`，
  并守住两条 Java 语义：**`digest()` 后自动 reset**、**`digest(input)` = 先 update 再 digest**（宿主 + worker 两侧同步）。

实机：番茄短剧·漫剧 发现链全通、番茄漫画 search 10 条；`Proxy is not a constructor` 已消失。

### 未解决（详见 `docs/live/engine-gaps-2026-10-24.md`）

| # | 引擎侧缺口 | 影响 | 上游落点 |
|---|---|---|---|
| `#604` | `java.*` 缺 41 个 API（7 项有语料：`openUrl` 28 / `getVerificationCode` 22 / `downloadFile` 6 / `openVideoPlayer`·`toURL`·`webViewGetOverrideUrl` 各 4 / `ajaxTestAll` 2） | — | `JsExtensions.kt` |
| `#605` | Java **类方法**缺失（`new Packages.java.net.URL(u).openConnection()` ⇒ `.openConnection is not a function`） | 番茄漫画 1+ | 真 Java 类 |
| `#606` | `java.importScript` 拉远端 js 失败（`qyyuapi.com/sy/js/… 内容获取失败或者为空`） | MYCOMIC / 包子漫画 | `importScript` + okHttp/ACache |
| `#607` | jsLib 未就绪即用（`data is not defined`） | 包子漫画 | `getShareScope()` 先于规则求值 |
| `#599` | `document.createElement` | 话本小说 1 | 上游无 `document` ⇒ 不实现 |

非引擎侧（不计欠账）：网络 144、解析 0 条 141（**需抽样分类**，混合了站点改版/规则不匹配/渲染层）、响应错误页 4。

### 下一步顺序（按「一处修复带多个源」）

`#606`（可能一处带 MYCOMIC/包子等 qyyuapi 系）→ `#604` 的 `openUrl`/`downloadFile`/`ajaxTestAll` → `#605` 类桥批量补
→ 解析 0 条 141 抽样分类（不分类就修会白干）。
