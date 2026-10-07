# Agent 变更日志 · 2026-10-07（第三批）

> ★ 承接 [`agent-changelog-2026-10-07.md`](./agent-changelog-2026-10-07.md)（该文件已达 **6167** 非空白字符，
> 再加本批会越 8000 ⇒ 按 logs 铁律「到 8000 即新建下一个」，本批另起一文件。命名沿用同日 `-2` 惯例）。

---

## 2026-10-07（第三批）：`#312` / `#313` 交付 + RSS 登录链路 `#314` → 回到主线 `#212`

> 起点 = 用户同日三条追问：① Ask「上游已定论实现的逻辑/代码/功能，我们实现时为什么会有大量未同步/不一致？」
> ② Ask「`getElements` 是 DOM 原生吧？引擎对 DOM/ECMAScript 原生方法都支持吗？能否默认引入 jQuery？」
> ③ Bug「RSS 登录：切换下拉列表项 → 保存并登录 ⇒『引擎 rss 不支持登录』；关掉登录界面刷新分类，
> **没有加载新源站（登录页下拉对应）的分类**；报 `SELECTOR_MISS@parse: $.data||$.list · 列表规则解析为 0 条`」。
> 用户明确指令「**进行 `#312`/`#313`**」，`#314` 由报障 ③ 归因得出。
> ★ 本批**反转了第二批的两条旧锁**：`packages/core/src/__tests__/java-rule-bridge.test.ts` 里
> 「`java.getElement` 偏离上游、故意保留以维持 L1/worker 一致」，与 `engine-rss/src/engine.test.ts` 里
> 「capabilities 第一批不含 `login`」。★ **「两侧一致地错」≠「对」**——这是 `#309` 的同族坑。

### 改动

1. **`#312` 导入判据下沉（唯一实现）** —— 上游唯一判据 = `BookSourceImport.kt:122-126 requireBookSourceUrl()`
   （`bookSourceUrl.isNullOrBlank()` ⇒「不是书源」，**其余字段一概不看**）；本仓却**自造**「必须有搜索侧规则
   `searchUrl||ruleSearch||ruleBookInfo||ruleToc`」⇒ 纯发现源被判「不是 Legado 书源」、导入失败。
   ⇒ 新建 `packages/core/src/contract/source-kind.ts` 的 `isLegadoBookSource()`（零 import 纯函数）作**唯一实现**，
   `engine-legado/src/model/book-source.ts` 与 `facade/src/importer.ts`（`looksLegado`）两处**已漂移**的实现改薄包装。
2. **`#313` `java.getElement` 两形态** —— 逐行核 `AnalyzeRule.kt:384-414`：`Json`→`getObject(rule)`（**原值**，
   对象/标量/数组都算命中）· `XPath`/`Default`→`getElements(rule)`（**整个列表**）· `Regex`/`WebJs`/`Js`→单值。
   旧实现**一律取 `[0]`** ⇒ **错两处**（Json 该给原值、Default 该给整个列表）。⇒ 新增
   `getElementTyped()` / `syncGetElementTyped()` 回 `{list, value}` 显式标记形态；`ruleBridge` 加第三 op
   `'object'` 回 `{kind:'nodes'|'value'}`，**交给 `bridgeDom` 分派**（它已实现三种语义，不自己再判一次）。
   ★ 三处 `ruleBridge` / `describeRuleNode` 重复（engine-legado / engine-rss / core 测试桩）收敛到
   `packages/core/src/selector/rule-bridge.ts`。
3. **`#314` RSS 登录链路整块缺失**（用户报障 ③，四层）——
   ① `packages/core/src/source-login.ts`：登录信息族下沉（**合并规则 / JS 可见形态 / L1-与-worker 同形，三处由一处决定**；
   方括号与 `.get()` 都能用、方法**非枚举**；空表落盘必须 `delete`，否则旧值复活）；
   ② `packages/core/src/login-model.ts`：`loginUrl` 判定下沉（两引擎共用；`engine-legado/src/model/login.ts` 改成 12 行兼容壳）；
   ③ `engine-rss`：`capabilities` 补 `login` + 实现 `async login()`（形态 `ui`/`url`/`config-url`；`uiV2` 显式不支持 + `warnOnce`；
   「只有表单没脚本」⇒ 保存即完成）；
   ④ `resolveSorts` **缓存键加登录指纹** + `prepare()` prime 登录态 + `loginHeaders()` 注入请求 +
   `RssSourceRule` 补 `loginUrl`/`loginUi`。
   ★ 真根因（探针真跑，非推断）：`makeRssSourceStub` 暴露 43 键**无 `getLoginInfoMap`** ⇒ 分类脚本第一行
   `source.getLoginInfoMap()` 抛 `is not a function` ⇒ **整脚本崩** ⇒ 分类退化 ⇒ 后续
   `SELECTOR_MISS: $.data||$.list` 只是**同一条链的第二段**。★ 上游这是**一等功能、非书源专有**：
   `BaseSource.kt:257`（BookSource/RssSource/HttpTTS **公共父类**）· `RssSource.kt:40-44` · `RssSourceDao.kt:85` ·
   `RssAdapter.kt:68` · `RssSortActivity.kt:303`（**分类/排序界面**也按 `loginUrl` 出登录入口）。
   隐藏缺陷之二：L1 侧曾返回 JS `Map` ⇒ `loginInfo["选择影视源站"]` 恒 `undefined`（worker 侧反而对）⇒ L1/worker 分岔。

### 验证（全部真跑过）

- 探针 `tmp/probe-rss-login.mts` **修复前 → 修复后**：`has getLoginInfoMap ? NO → YES`；
  `bracket`/`viaGet` 都为 `2-豪华资源`；`home` **不带**登录 **44 分类**（首条 `hongniuzy2.com`）/
  **带**登录 **48 分类**（首条 `hhzyapi.com`）⇒ **源站真的换了**，第二次（探缓存）仍正确
  ⇒ 用户「没加载新源站的分类」**实证修复**。
- `pnpm -r typecheck` **8 包全绿**（跑 3 轮，每次修完重跑）· core **537/537** · engine-rss **62/62** ·
  engine-legado **225/225**；`pnpm -r test` 仅 `apps/server` `webdav-sync.test.ts` **1 条并行顺序抖动**
  （单独跑 **12/12** ⇒ 判为与本轮无关、已登记 `#316`）。
- `pnpm --filter @yuedu/web build` ✓ built in 38.25s · `sh apps/desktop/build-server.sh` → bundle
  **18,225,677 字节**（10-07 12:52），「bundle 补丁完成 3/3 处」。
  ★ bundle 核查：新符号在位（`loginFingerprint` · `makeSourceLoginStub` · `getElementTyped` ·
  `isLegadoBookSource`）、`capabilities` 含 `login`、旧串「引擎 rss 不支持登录」**已消失**（两种形态都查过）。
- `pnpm check:docs` **超标 0** · `pnpm check:probes` 通过。

### ★ 踩坑（本轮新增 5 条）

1. ★★ **验 bundle 里的中文文案必须按 `\uXXXX` 形式搜**：esbuild 把**运行时字符串**转义（`\u8BE5\u6E90\u672A…`），
   **只有注释保留原文** ⇒ 用原文中文 `grep` 得到假 MISS（`该订阅源未配置登录` 计 0），极易误判「代码没进 bundle」。
   正解：node `indexOf` + **转义形态**（大写十六进制）双查。
2. ★★ **本机 shell 读中文不可靠**（`#263` 家族）：`grep -c` 得 0 而文件里明明有 ⇒ 一律 Read 工具 / node。
3. ★★ **`RuleMode` 里 CSS 叫 `'Default'`，没有 `'Css'`** —— 照上游 `Mode.Css` 猜会写出**永不命中**的分支（4 处 `TS2367`）。
4. ★★ **有兜底的函数不能反推判据**：`detectImportFormat()` 末尾有 `return 'legado'` ⇒ 拿它断言「两处一致」必然
   假通过；改断**可观测后果**（`parseImportText` 的 `rows`/`errors`）。即「防空转断言」。
5. ★★ **fixtures 快照 ≠ 真语料**：`engine-rss/tests/fixtures` 里只有 **1** 个 select 行，而
   `data/imported-sources.json` 有 **3** 个 ⇒ 拿 fixtures 数量当真语料数量断言会假失败。断言写**下限** + 宽松正则。

> ★ 同轮**只登记未修** 2 条：**`#315`**（登录**执行流程** `login()` 主体在 legado/rss 仍各一份 ⇒ 应抽 core 共享；
> 本轮只共享了判据与信息族）、**`#316`**（`webdav-sync` 并行顺序抖动）。**回到主线：`#212`**。

## 2026-10-07 第三批：12 源报障按能力位归因（`#317`~`#328`）→ 回到主线 `#212`

### 做了什么

- **`#318`**：废掉自我发明的 `webViewOnly` 判据（`!ruleArticles && (singleUrl||startHtml||shouldOverrideUrlLoading)`
  ⇒ 整源 UNSUPPORTED，**误杀 7 个 singleUrl 源**）。上游真相：`singleUrl` = 整源只开一篇文章（WebView 渲染），
  `startHtml`/`shouldOverrideUrlLoading` 只影响**渲染层**，均无「整源不支持」语义；`ruleArticles` 空 → 回落
  `RssParserDefault`。改为 `singleUrlOnly`（home 回 1 项合成分类 + category 本地合成 1 条 article）+
  `webViewFeatures` 只注记不设闸。**旧测试锁反转**（sorts.test.ts）。
- **`#319`**：source 桩缺 **bean 属性 `variable`**（只有 `getVariable()` 方法）⇒ 源脚本
  `String(source.variable)||"default"` 防空写法失效。对齐上游 Rhino bean 语义：两桩补 `get variable()`（legado 经
  `makeSourceLoginStub`，rss 独立补），另补 env.test.ts **4 例锁**（corpus：`source.variable` 6 处 / `source.key` 41 处）。
- **能力位清点机器化**：`scripts/check-capabilities.mjs`（`pnpm check:caps`）扫上游 Kotlin 主构造器 vs 本仓契约，
  对不上 exit 1 ⇒ 首跑即抓到 `#321`（`concurrentRate` 缺失）；清单落 `docs/live/capability-inventory.md`（含
  jsoup 支持面取证：6 个 jsoup 专属伪类 **486 源 0 使用** ⇒ 不做，登记 `#327`）。

### 验证（全部真跑过）

- 冒烟 `tmp/smoke-318-bundle.mjs`（临时实例 3199 + 数据副本，**新 bundle 18:26**）：**10/10** —— 语料
  singleUrl 源 7 个，抽测 3 个（24凹凸 · 每日大赛-视频 · 91吃瓜-视频）home 均回 1 项分类、
  category 均**本地合成 1 条 article**（无网络依赖 = 决定性）。
- 全仓测试 **1377 条全绿 0 失败**（desktop 31 · core 537 · maccms 40 · rss 69 · legado 225 · facade 68 ·
  web 325 · server 82）· `pnpm -r typecheck` 8 包无输出 · `pnpm check:docs`/`check:probes` 通过。
- bundle **18,229,386 字节**（10-07 18:26），5 个新符号在位（`singleUrlOnly`/`webViewFeatures`/
  `get variable()`/`loginFingerprint`/`getElementTyped`）。**3000 需重启**。

### ★ 踩坑（本轮新增 2 条）

1. ★★ **「bundle 12:52 已重打」≠「含最新改动」**：源码 14:08~14:32 还在改 ⇒ 拿**本轮新符号** grep 产物
   （0 ⇒ 产物旧）——交接文档 §2.1「产物新鲜度」条目的实证，本轮 bundle 就是这么抓出来的。
2. ★★ **冒烟挑源别按名字猜**：`24凹凸` 有**两个同名源**（一多分类一 singleUrl）⇒ 按
   `raw.singleUrl === true`（rss-source.ts:194）精确挑，名字匹配会抽到错的那个。

> 同轮登记未修：`#315`/`#316`（上轮）· `#321`~`#326`（站点侧/前端/待取证各判类）· `#328`（Lofter 复测）。
> **回到主线：`#212`（本地书增强）**。
