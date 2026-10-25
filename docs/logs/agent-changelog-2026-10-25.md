# 2026-10-25 变更日志

## 1 · `#611` step2：真源码验收 + 翻默认（worker 侧 = step3，挂账）

**验收做法**（离线、确定性、可复跑）：`tmp/probe-611-real-sources.mts` ——
482 源里 **32 个带内联 jsLib 的真实源**，逐个用真 jsLib 文本跑一段探针代码
（只测本改动的三件事：`this.*` 可见性、`new Map` 双语义、绑定可见），
**对拍 chain 关 / chain 开两条路径 ⇒ 32/32 完全一致**（含源库自带 `function Map` 的晋江，
即 `#601` 那条链）。护栏二：core 全量「开 / 关」两种模式各跑一遍（985 全绿）。

**翻默认**：`YUEDU_JS_CHAINSCOPE=0` 才关（默认开）。jsLib 的顶层声明从此**不再**写真 `globalThis`。

⚠️ **未覆盖**：worker 侧仍是「lib 与 code 同一 eval 作用域」（宿主把 lib 拼进 code）⇒
带 `java.ajax` 的规则走 worker 时仍是旧语义 ⇒ 记 `#611` step3。

## 1b · `#611` step3 + `#624` 一并落地：worker 侧 chainTo 同语义 + `node:vm` 真隔离

**取证升级（为什么必须本轮做）**：worker 线程里 `require` 是 Node **注入**的 ⇒ 书源脚本
`require("os").userInfo().username` 实测返回 `"SATAN"`（`tmp/probe-624-worker-surface.mts`）⇒
`#612` 审计里「缓解＝默认跑 worker」**只对 `process.exit()` DoS 成立，对 RCE 是错的**
⇒ `#624` 从挂账加固项升级为必须落地的安全修复。

**落地形态**（`packages/core/src/sandbox/worker-pool.ts`，宿主侧 `selector/js.ts` 下发开关）：

- **lib 独立作用域工厂**（对齐 L1 `libScopeFactory` + 上游 `ScriptBindings.chainTo`）：
  `var __yueduLibScope={};Object.setPrototypeOf(它,求值 realm 全局)` + lib 文本 + hoist + collect，
  按 lib 文本 Map 缓存（>16 清空）⇒ lib 每 worker 只编译一次（不缓存 = 每次求值重编译 55KB，#509 的坑）。
- **求值 runner**（`(function(__yueduScope,__yueduCode,__yueduPre,__yueduPost){…})`）按 realm 缓存，
  每次求值只 eval code 本身 —— 旧实现把 lib 拼进 `new Function` 源码 ⇒ V8 编译缓存按整段做键 ⇒ 100% miss。
- **chain 模式**：`scopeObj = Object.assign(Object.create(libScope), full)` + lib 函数重绑到求值层；
  collect 名单 = **libFns ∪ libVars**（只收函数会漏 `var HJ_B='https://…'` ⇒ #563 回归，已修）。
- **vm 真隔离**（`__yueduVmRealm`，`YUEDU_JS_VM=0` 可回退）：按 worker 复用 context；
  注入「无害 Web/Node 面」（URL/URLSearchParams/TextEncoder/atob/fetch/计时器…）；
  **坚决不给** Buffer/process/require/module/global。复位 = `getOwnPropertyNames` keep/vals 快照，
  context 内编译 resetFn（删非 keep 键 + 还原内置值）—— 内置是**非枚举**自有属性，`Object.keys` 会漏。

**四个实测坑（都写进代码注释）**：① contextified 对象外部读内置是 undefined ⇒ 必须取**内部全局**
（`runInContext('globalThis', ctx)`）当真全局；② `vm.runInContext(函数表达式源码)` 返回完成值，
`new Function(源码)` 把源码当函数体 ⇒ 必须包 `'return ' + 源码`，否则 runner 恒 undefined；
③ Script 上下文顶层 `return` 非法 ⇒ lib 工厂在 vm 模式必须包 `(function(){…})`；
④ 跨上下文 `e instanceof Error = false` ⇒ 错误信息改鸭子取值（`__yueduErrMsg`）。

**真源码验收**（`tmp/probe-611-step3-real.mts`）：32 个带内联 jsLib 的真实源，
worker（vm+chain）与 L1（chain）语义字段（`this.*`/`java`/`source`/`new Map`/`typeof Map`/`globalThis`）
**32/32 一致**；其中 **23 个真跑 worker+vm 且 `require`/`process`/`Buffer` 全 undefined**；
**7 个被路由守卫留在 L1**（document 名单外用法可达 / Java 桥 —— `#523`/`#536b`/`#108` 的既有设计，
用 `typeof globalThis.global` 判定 vm 是否真跑，已实证这 7 个无 `[hybrid]` 日志）；2 个 lib 自身
重复声明（`Identifier 'sourceUrl'/'key' has already been declared`）⇒ worker/L1/旧路径三方同错（既有，非本轮引入）。

**护栏**：core 默认配置 999/999；engine-legado 262/262；`YUEDU_JS_VM=0` / `YUEDU_JS_CHAINSCOPE=0` /
双关三种回退配置各跑一遍 core 全量（见下方测试小节）；5 包 typecheck 干净；
新锁 `vm-isolate-624.test.ts`（6 例）+ `chain-scope-worker-611.test.ts`（6 例）全绿。


## 1c · `#624` 收尾：`YUEDU_JS_VM=0` 暴露的真 bug（测试 780）—— `with(g)` var 提升污染跨求值留存

**现象**：回退配置 `YUEDU_JS_VM=0` 下测试 780（`source-lib-map-shim-601.test.ts` 的
「worker：同一条（名单由宿主下发，不得漂移）」）红：第二条求值 `new Proxy(...)` 报
`Proxy is not a constructor`。**默认配置（vm 开）全绿 ⇒ 同一个 bug 被 vm 掩盖**
（污染只进 realm 全局且 `reset()` 每次还原）。

**根因**（取证：手动重演 + TEMPDBG 逐层，调试标记已全部清除）：runner 是
`with(g){eval(code)}` 结构，直接 eval 的 `var Proxy = "1,2,3"`：
① 声明**提升到 runner 作用域**留下空绑定；② 赋值**经 with 写进求值全局**（非 vm = worker 全局）
⇒ 污染**跨求值留存**。而 `__post`（顶层 var 回写）是**独立 eval**，裸名 `typeof Proxy`
解析到 runner 作用域的空绑定 = `undefined` ⇒ 内置名还原段被跳过 ⇒ 污染无人还原。

**修复三件**（`packages/core/src/sandbox/worker-pool.ts`）：

| # | 改动 | 理由 |
|---|---|---|
| ① | `runEval` finally（非 vm 分支）加**内置全局原生复位**（natives 快照写回求值全局） | 对齐宿主 L1 的不变量（L1 求值从不持久改写内置全局：chain 写 libScope、legacy 无 with）；归纳得每步开始都是真原生 ⇒ shim 不链式嵌套 |
| ② | `__yueduHoist(names, natives, post)` 加 post 形参：**回写位对内置名显式跳过** | 旧代码靠空绑定让分支「恰好」跳过是 bug 形态不是设计；L1 同位置（`hoistStmts(codeVars)` 在 `new Function` 体内）对内置名同样因空绑定不可达 |
| ③ | java 桩改用模块加载期捕获的 `__yueduHostProxy` | 宿主基础设施不依赖可被脚本污染的全局（桩构造失败 = 整个 worker 报废，最坏故障形态） |

**附带修**：`__yueduHoist` 内置名分支的 `__N` 取值在 TEMPDBG 期间被写成死值 `["Proxy"]`
（会让所有内置名的 new 分支都构造 Proxy）—— 已恢复 `[' + key + ']`。

**测试处置**：回退配置下「锁新行为的测试按设计不成立」改**显式 skip**（不留红、不删）：
`vm-isolate-624.test.ts` ①②④（`VM_OFF` 守卫）；`chain-scope-worker-611.test.ts` ①②④对拍、
`source-binding-594.test.ts` worker 条、`source-lib-map-shim-601.test.ts` worker 条（`CHAIN_OFF` 守卫）。
默认配置照常全跑；各守卫处注释写清了「锁的是默认行为 + 回退配置按设计不成立」的定性。

**验证**：core 默认 **999/999**；`VM=0` 996 pass + 3 skip；`CHAIN=0` 994 + 5 skip；
双关 991 + 8 skip；engine-legado **246/246**；5 包 typecheck 干净；
真源码探针（32 源）语义对拍 **32/32 不变**（23 真跑 vm / 7 守卫 L1）。
**正收益证据**：`#624 ⑤ 跨求值复位`（内置被覆盖可恢复）在 `VM=0` 下**由红转绿** —— 修复①的直接证据。


## 2 · `#613` / `#615`：java 文件面补齐（getFile/readFile/getTxtInFolder + zip）

新增 `packages/core/src/selector/java-file.ts`（上游 `JsExtensions.kt:802-925` 文件组、
`:877-995` zip 组）。三条上游硬语义照做：

- **越界路径抛「非法路径」**（上游 `SecurityException`）—— 不给书源脚本任意读文件的能力，
  与 `#612` 的 ClassShutter 同一立场；安全目录 = `YUEDU_JAVA_FILE_DIR`（默认 `<DATA_DIR>/java-files`）。
- **缺失语义**：`readFile` → `null`（上游 `ByteArray?`），`readTxtFile` → 空串。
- **读顺序**：① 文件层（`downloadFile`/`importScript`/`cacheFile` 的落点，既有行为不回退）
  → ② 真文件系统（安全目录内）⇒ PC 端的本地书 txt/epub 走 ②。

有意偏离（都写进注释）：`getTxtInFolder` **不删目录**（上游读完 `FileUtils.delete`，源脚本触发的删除不可控）；
7z/rar **无解码器**（上游靠 `LibArchiveUtils`）⇒ 留痕返回空，不静默假装成功；
zip 的 URL 分支受「同步传输只有文本面」限制 ⇒ 留痕 warn（hex 分支无损，是语料主要形态）。
另外顺手挡了 **zip slip**（上游没挡）。

worker 侧：新增 9 个 rpc 方法搬运到宿主（判据全在宿主）；`getFile` 的 File 形态对象
**不可结构化克隆** ⇒ worker 路径退化成绝对路径字符串（等价 `String(f)`），已写明。

语料复查：`java.getFile/readFile/getTxtInFolder/unzipFile/getZip*` 在 482 源里 **0 命中**
（`imported-sources.json` 里 3 处 `getFile` + 2 处 `readFile` 全是 try/catch 兜底用法），
所以这是**补齐上游 API 面**，不是修故障。

## 3 · `#624` 真隔离（`node:vm`）：**已随 `#611` step3 一并落地**

审计 `docs/live/vm-isolate-audit-2026-10-25.md` + 落地细节见 §1b：

- ✅ 隔离**成立且干净**：`process`/`globalThis.process`/`require`/`Buffer` 全 `undefined`；
  `({}).constructor('return …')()` 逃逸直接 THROW；宿主函数**可以**穿过上下文边界（java.* 活路在）。
- ✅ 两个 blocker 都已解：① `createContext` 2.27ms/次 ⇒ **按 worker 复用 context**（不是按求值）；
  ② 跨上下文 `instanceof` 失效 ⇒ 错误链路改鸭子取值（`__yueduErrMsg`），数组判据本来就用 `Array.isArray`。
- 真源码验收：32 源里 23 个真跑 vm 且安全三元组成立；7 个被路由守卫留 L1（既有设计，已实证）。
- 回退开关 `YUEDU_JS_VM=0`（与 `YUEDU_JS_CHAINSCOPE` 双独立开关 ⇒ 四种组合可二分归因）。

## 4 · `#617` 精确搜索 / 详情页直出（引擎）+ `#618` 聚合去重分级（web）

### 4.1 `#617`：上游两条语义，都按原样移植

上游 `model/webBook/BookList.kt` 里 `bookUrlPattern` 出现在两个**互补**分支：

```kotlin
if (isSearch) bookSource.bookUrlPattern?.let {                    // :62-78
    if (baseUrl.matches(it.toRegex())) { getInfoItem(...); return bookList }
}
...
if (collections.isEmpty() && bookSource.bookUrlPattern.isNullOrEmpty()) {  // :100-110
    getInfoItem(...)                                               // 列表空 ⇒ 当详情页试
}
```

落点 `packages/engine-legado/src/engine.ts`：

- 新增 `parseDetailPageAsItem()`（= 上游 `getInfoItem`）：**复用已抓到的 body**
  走 `ruleBookInfo`（`init` 先行、String 包装对象取字符串、name/author 不隔离、
  其余字段各自 try/catch + `warnOnce` 留痕；`wordCount` 只为副作用求值）。
  ⚠️ **不能转调 `detail()`**：搜索 URL 大量是 POST（`/search.html,{"method":"POST","body":…}`），
  GET 重抓拿不到同一份内容，还白多一次请求。
- `runList` 搜索分支：命中 ⇒ 单本直出（1 条）；命中但解不出书名 ⇒ **空列表 + hint**
  （**不**回落列表规则，否则把详情页当列表页解出垃圾条目）。
- 列表求值后：`items0` 为空 **且** 源没配 pattern ⇒ 走同一条详情页解析（上游 :100）。
- `matchBookUrlPattern()`：**Kotlin `String.matches` = 整串匹配** ⇒ JS 侧必须 `^(?:…)$`，
  否则 `…/book/\d+` 会把 `…/book/123/extra` 也判命中（上游不会）。正则写坏 ⇒ `invalid`
  （上游会让 `PatternSyntaxException` 冒泡打挂搜索；我们退化成普通搜索 + 留痕）。
- 模型层 `BookSource.bookUrlPattern` 显式声明（原先只靠索引签名，旧键 `ruleBookUrlPattern` 由 legacy 迁移）。
- `makeListItem()` 抽出来给两条路径共用 ⇒ `payload.name` 等语义不再两处漂移（`#588` 的教训）。
- 排障开关 `YUEDU_DEBUG_BOOKURLPATTERN=1` 打 `[bup] <源> <判定> pattern=… resp=<实际响应 URL>`
  ——「配了 pattern 却没走精确搜索」只看源文件**判断不了**（判据是响应 URL，跳转后与源里的搜索 URL 不同）。

### 4.2 真源对照数据（`tmp/probe-617-hitrate.mts`，真网络）

语料 `data/sources/book-482`：**106/485 源带 `bookUrlPattern`**（文本 91 / 图片 15）。
逐个真跑一次关键词搜索（`checkKeyWord`），判定口径与引擎同一份：

| 指标 | 数 |
|---|---|
| 带 pattern 的源 | 106 |
| 可编译且带 `searchUrl` | 106 |
| 真跑未抛错 | 91 |
| **响应 URL 命中 pattern** | **0** |
| 未命中但原列表规则有结果 | 26 |
| pattern 非法 | 0 |

**结论（重要）**：**关键词搜索的响应 URL 从不等于详情页 URL**（0/106）⇒
`BookList.kt:62` 这条分支在实际语料里是**安全网**，不是主路径。`bookUrlPattern` 的真实价值在
上游另一处用法 —— **粘贴 URL 时反查书源**（`BookshelfViewModel.kt:70-98` /
`AddToBookshelfDialog.kt:134`：遍历启用源做整串匹配）。本仓缺这条能力，已登记 **`#625`**。

⚠️ 度量口径的坑（第一版探针踩过）：**不能用「首个请求的响应 URL」代替搜索响应 URL** ——
源脚本常先取登录页/首页（实测 `⚡📂清风小说网` 首个请求是 `/login.html`），会让命中率系统性偏低；
必须用引擎内部留痕。

### 4.3 `#618`：`aggregatePerSrc` 去重键 + 四档分级

上游 `SearchModel.mergeItems`（:127-224）三件事，逐条对齐 `apps/web/src/utils/search-merge.ts`：

1. **去重键 = `name + author`**（不是标题相似度）⇒ 聚合视图与源内搜索对话框都传
   `authorAware: true`。此前只有换源对话框开，聚合视图把「同名不同作者」并成一张卡。
2. **四档分级**：`name==key || author==key` → `kind.contains(key)` → `name/author.contains(key)`
   → 其余。排序改 **档位优先** → 档内 `#511` relevance ↓ → 来源数 ↓ → 更新时间 ↓。
   上游「档位先于来源数」与 `#511`（最佳匹配置顶）同向，两者只是粒度不同，不冲突。
3. **`precision`**（上游「精确搜索」偏好）⇒ 丢末档（完全不沾关键词的条目）。
   ⚠️ 开关值本身未接 UI（上游是 `PreferKey.precisionSearch`）；纯函数已就位、有测试。

`#619` 经核查 **已由 `#146` 实现**（store `runBookSearch` + `utils/book-search.ts` + 阅读器「搜索」tab，
含正则与跳章），本轮只更新文档状态，未改代码。

### 4.4 验收

- engine-legado **256/256**（新增 `search-bookurlpattern-617.test.ts` 10 条：①命中直出且只发 1 次请求 /
  ②未命中走列表 / ③整串匹配 / ④非法正则退化+留痕 / ⑤命中无书名 ⇒ 空列表+hint / ⑥只搜索生效 /
  ⑦NONE 视为未配置 / ①b 三条）
- web **550/550**（`search-merge.test.ts` 16 条，新增 6 条含「同名不同作者不合并」）
- 5 包 `tsc --noEmit` + `vue-tsc --noEmit` 全干净
