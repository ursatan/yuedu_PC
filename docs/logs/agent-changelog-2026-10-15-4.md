# Agent 变更日志 · 2026-10-15（卷 4）

> 卷 1（`-`）/ 卷 2（`-2`）/ 卷 3（`-3`）已封存（单卷 ≤8000 非空白字符即开新卷）。本卷从「第七十二批」开始。

## 第七十二批：`#467` 源 header 求值抽 core 单一实现 · `#463①` RSS `@js:` header 挪 worker 池（V6 治本）

本批只做两条挂账（高风险并发/求值改动，刻意不与 `#466` 大特性同批）：把散在四处的「源 `header`
规则求值」收敛成 core 一份；并把 RSS 侧脚本型 header 的**同步**预求值挪到 hybrid worker 池
——第七十批留下的 V6 看门狗真现场（`recover ms=47015`，主线程被 header 脚本阻塞 47s、UI 停摆）治本。

### (A) `#467`：core 唯一实现 `packages/core/src/net/source-headers.ts`
· 对齐上游 `BaseSource.getHeaderMap`：`extractInlineJs(header)?.let { evalJS(it) } ?: header`
  再按 JSON 对象解析、归一 `Record<string,string>`；失败**不阻断请求**（runCatching），只留痕。
· 导出：`SOURCE_HEADERS_VAR_KEY` / `SOURCE_HEADERS_RUNNING_KEY`（memo 与防重入标志的落点）、
  `normalizeHeaderMap`（非对象/数组 → null，null/undefined 值丢弃）、`parseStaticSourceHeader`
  （脚本包裹/非 JSON 对象 → null）、`isScriptSourceHeader`（复用 core `extractInlineJs`，**大小写不敏感**）、
  `evaluateSourceHeaderRule`（同步）/ `evaluateSourceHeaderRuleAsync`（await Promise 结果）、
  `readSourceHeaderMemo` / `writeSourceHeaderMemo`、`createSourceHeaderResolver()`。
· resolver 四方法语义：
  - `get()`：memo 优先 → RUNNING 防重入返回 `{}` → 同步求值落 memo；
  - `readStatic()`：memo 或纯静态解析，**绝不跑脚本**（请求出口安全：header 脚本里的
    `java.ajax` 会回调取头 ⇒ 跑脚本即无限递归）；
  - `prime(evalAsync)`：memo 优先 → RUNNING 返回 `{}` → 静态不设标志直接解析 →
    脚本设标志后走异步求值，**失败也落空头 memo**（同请求不重试），finally 清标志；
  - `hasMemo()`。
· 留痕三通道 `warn('shape'|'eval'|'static', detail, cause?)`：core 无源概念，文案只放细节
  （如「header 脚本求值失败：boom」），源身份由各调用方拼；`eval` 带原始 cause（legado 取首栈帧）。
· 类型收窄：memo 存放器不用 `Map`，用 core 契约 `VariableStore`（get/set/has/delete 子集；
  `createVariableStore` 并非完整 Map，首版 tsc 即报此错）。

### (B) 四处副本删改
· **engine-rss `env.ts`**：删本地 `SRC_HEADERS_KEY`/`normalizeHeaderMap`/`parseHeaderRule`/
  `resolveSourceHeaders`；`parseHeaderRule` = core 同步求值薄封装；`parseSourceHeaders` 改用
  `parseStaticSourceHeader`（脚本形态无 memo 时保留旧留痕口径）；私有 `makeHeaderResolver`
  用 core resolver；`sourceHeadersFromCtx` = memo ?? 静态解析。`headerWarn(rule)` 三通道拼源身份。
· **engine-legado `engine.ts`**：`makeEnv` 内 ~70 行自造 memo/重入整段换成 core resolver
  （保留 BN 缺陷注释：同步求值**必须绑 source**；保留「shape 静默、eval/static 留痕 + 首栈帧」口径；
  `getSourceHeaders()` = UA 基底 + resolver.get() + `__loginHeader` 覆盖）。
  **还找到并替换了第四份副本**：模块级 `resolveHeaders(header, env)`（主抓取通路 L2320，异步 hybrid
  求值、每次重算不读 memo）重写为 `evaluateSourceHeaderRuleAsync` + base UA + cleanHeaders，
  登录头仍在 fetchRuleUrl 既有位置单独合并（刻意与 java.ajax 同步面保留差异）。
· **apps/server `/api/proxy` `sourceProxyHeaders`**：脚本型判定从本地 `/^@js:|^<js>/` 改为
  `isScriptSourceHeader`（**修掉大写 `<JS>` 不认的漂移**）；静态解析改 `parseStaticSourceHeader`；
  脚本型在代理侧仍跳过（无求值器）并保留每源一次告警。
· engine-rss `index.ts` 导出去掉 `resolveSourceHeaders`。

### (C) `#463①`：RSS 脚本型 header prime → worker 池
· `env.ts` 模块级 `headerPrimes = new WeakMap<EngineContext, Promise<void>>()`：
  `trackHeaderPrime(ctx, run)` 把同 ctx 多次 `makeRssEnv`（resolveSingleUrl 等）的 prime
  **串成 promise 链**（后一个等前一个落地再读 memo，不会把「别人求值中」误判成重入）；
  `whenSourceHeadersPrimed(ctx)` 无链时立即过。
· `makeRssEnv` 末尾不再**同步首调**，改为
  `trackHeaderPrime(ctx, headerResolver.prime(code => env.jsEval(code,{baseUrl, source})))`
  ——`env.jsEval` 本就是 hybrid 求值器（worker 池；不可用自动回落 L1，语义与 `#464` 一致，只换时机）。
  L1 同步求值器保留为延迟创建的**安全网**（规则脚本内同步 `source.getHeaderMap()` 在 prime 落地前取用）。
· `engine.ts` 三个请求/渲染出口 `await whenSourceHeadersPrimed(ctx)`：
  `fetchText` 的 `doRequest()` 前（buildHeaders 在闭包调用时才执行，确认在 await 之后）、
  列表 SPA 渲染层回落、`renderArticle`（后两者兜「首请求失败/短路、独立 getContent」边界，
  memo 已落地时成本仅一次微任务）。
· 测试适配：`source-header.test.ts` ①②④⑤ 原为同步断言（makeRssEnv 后 memo 必在），
  prime 改异步后改为 async + `await whenSourceHeadersPrimed(ctx)`；③ 直接调
  `parseHeaderRule(jsRule, ()=>{throw})` 签名不变。

### (D) 关键设计约束（踩坑前置）
· memo 必须落 `ctx.variables`（VariableStore），不能用闭包变量：hybrid worker 与宿主共享同一份，
  worker 里脚本 `source.getHeaderMap()` 经 RPC 回宿主读 memo 两边要看到同一态。
· 请求出口绝不能同步跑 header 脚本（脚本内 `java.ajax` → 取头 → 无限递归），故 `readStatic` 只读 memo/静态。
· 两条 legado 头通路刻意保留差异：`getSourceHeaders`（java.ajax 同步面，memo + UA + 登录头）
  与 `resolveHeaders`（主抓取异步面，每次重算、不读 memo）。
· core 警告文案不含源身份；RSS 三通道全留痕，legado shape 静默。

**验证**：core **733/733**（新增 `source-headers.test.ts` 13 条：静态解析/大小写脚本识别/同步异步求值/
三通道留痕/memo/防重入/readStatic 不跑脚本/prime 落 memo/prime 失败落空头/静态 prime 不碰求值器）·
engine-rss **125/125** · engine-legado **236/236**（`ajax-source-headers` spawn echo server 4 条）·
engine-maccms **40/40** · facade **78/78** · web **527/527** · desktop **48/48** ·
server **136/136**（login-window 真 Chromium 例在高并发负载下两次卡在「关窗→复开」等调试端口，
零负载单独复跑 17s 通过＝既知负载敏感抖动例，非本批回归）· `tsc --noEmit`（core/rss/legado/server）零错误。

### ★ `#463①` **V6 复测：未闭环**（本批新增判据，登记为 `#473`）

`#463①` 只把**源 header 脚本**的求值挪出了主线程；**category 链路的同步阻塞依旧**。两轮探针（对 11 个
「脚本型 header」RSS 源打 `category`，250ms 探针量 `/api/sources`）：
· 并发轮：`[stall] stall ms≈5.1s` / `recover ms=11986`（主线程冻结约 12s）；
· **顺序轮**（一次一个源，贴近真实点击）：**18 条新 `[stall]`**，`recover` 最长 **26s**，
  且每条的 `inflight` 都只有**一个** `src:<X> category@0s`。

真因（代码实锤）：`core/selector/js.ts` 的 `needsJavaBridgeL1` —— **脚本里出现 `Packages.`/`JavaImporter`
（含 `javax.crypto`）就被强制留 L1**，而 L1 的 `java.ajax` 走 `execFileSync('curl')` **同步阻塞事件循环**。
语料里「Cipher 解密 + java.ajax」组合的源正是这一批 ⇒ 单源即冻结数秒到数十秒。
方向（`#473`）：缩小 L1 强制面（`Packages` 里的 crypto/spec 已在 worker RPC 有桩）或让 L1 同步 HTTP 走 worker。

> 第七十三批（`#468`~`#474`）已移至 [卷 5](agent-changelog-2026-10-15-5.md)。
