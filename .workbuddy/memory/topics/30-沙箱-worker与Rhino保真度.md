# 30 · 沙箱、worker 池与 Rhino 保真度

## 沙箱 JS 保真度（Rhino 语义）
- **Rhino 顶层声明是全局属性** → 源脚本大量写 `this.foo()`。直接 eval 下必须显式提升到 globalThis。
- **java.\* 桩缺失 = 静默错值**：Proxy 兜底返回 `''`，会让签名/密钥算错而不报错。
  怀疑某源行为异常时，先 grep 它用到的 `java.xxx` 是否已实现
  （对照 Legado `JsExtensions.kt` / `JsEncodeUtils.kt`）。
- **字节数组类型必须直传**：Legado 的 key/iv 是 ByteArray；用 `String(bytes)` 会拼成 `"12,34,…"`。
- **hutool 语义**：`decryptStr` = `decrypt(SecureUtil.decode(data))`（全 hex 走 hex，否则 base64）。
- **宽容 vs 保真**：loginCheckJs 这类「拦截器」的返回值，宁可宽容（非预期类型忽略）
  也不要照搬严格语义 —— 语料里有大量「探测脚本」会被严格语义打挂
  （曾把 body 替成 `''` → 全源 RULE_PARSE）。

## worker 池路由（Phase 0.1，✅ 已完成）
- 目的：`java.ajax` 在 L1 用 `execFileSync` **同步阻塞事件循环** → 并发雪崩。
  worker 内同步 RPC 用 `Atomics.wait` **只阻塞 worker 线程**，宿主异步回填
  → 把含 HTTP 的脚本送进 worker 即可解放主线程。
- 机制：宿主把不可克隆绑定压成**描述符**（`SOURCE_FIELDS_KEY`/`BOOK_FIELDS_KEY`/`CHAPTER_FIELDS_KEY`/
  `RSS_FIELDS_KEY`/`INFOMAP_ENTRIES_KEY`/`INFOMAP_RAW_KEY`，定义在 `selector/types.ts`），
  worker `__yueduPrepareBindings` 重建成 RPC 活对象。
- **真因两层**：① `DOM_API_RE` 只要命中 `.select(`/`.toArray()`/`.html()` 就**无条件回 L1**，
  而 Legado 主流写法是 `org.jsoup.Jsoup.parse(java.ajax(u)).select(...)`
  → 62 个含 java.ajax 的源里 **25 个（40%）被推回 L1**；② 阻塞来源是 L1 的 `execFileSync('curl')`。
  **修法**：worker 加 `__yueduJsoup`，`Jsoup.parse().select(sel)` 经 RPC 回宿主调 `jsoupSelect`
  （**与 L1 同一份实现**），产出本就是 POJO → 回传无损失；路由改为
  「只有在 `$`/`result`/`src` 等宿主 DOM 绑定上调 DOM 方法才留 L1」。
  结果：curl 阻塞 → **0**；3 并发墙钟 19.8s → **3.1s**；分类数不变。
- 剩余阻塞：`dom-select`（宿主 jsdom 解析页面）**230~470ms/次**，属固有 CPU 成本
  → 换 DOM 后端才有收益（见 `50-DOM后端与内存.md`）。
- 埋点模块：`core/src/diag/block-stats.ts`（`recordBlock`/`blockSamples`/`formatBlocks`/`startLagMonitor`）。
- 改 worker 沙箱 java 绑定时**必须与 `core/selector/js.ts` 的 makeJavaStub 同步**（两处维护）；
  更稳的做法：**同一份源码字符串注入两处**（如 `core/src/net/url-prep.ts` 的 `URL_PREP_SOURCE`），
  别手抄（手抄副本已漂移过两次）。`worker-pool.test.ts` 的「API 面对齐」测试兜底。

## ⚠️ 模板字符串中的源码（改这两个文件后立刻 typecheck）
`WORKER_SRC`（`core/src/sandbox/worker-pool.ts`）与 `URL_PREP_SOURCE`（`core/src/net/url-prep.ts`）
都是**模板字符串里的源码**：注释里出现**反引号**会截断模板 → esbuild 语法错。
2026-09-17 在 `worker-pool.ts` 注释里又犯了两次 → **改这个文件后立刻 `pnpm -C packages/core typecheck`**。

## java.* 桥的进展与剩余差距
- **`java.ajax`**：
  ① 已携带**源级请求头**（`JsEvalOptions.getSourceHeaders` ← `engine.makeEnv`：
  源 `header` 规则 ⊕ 登录头 ⊕ 默认 UA，惰性+memo+防重入；core 再叠 CookieStore 的 Cookie），L1 与 worker 都覆盖；
  优先级 **源级默认头 < 调用方/URL 自带头**（Legado `UrlOption` 语义）。
  ② `JsEvalOptions.syncFetch` = **可插拔同步传输**（缺省 `curlSyncFetch` 已导出）→ 测试可打桩。
  ③ 同步路径的 `Set-Cookie` **回写源 CookieStore**（`Max-Age=0` 视为删除）。
  ④ worker 路径走注入的 HttpClient（`HybridEvalOptions.http` ← `ctx.http` + harvestCookies）
  → 代理/超时/UA/mock 全生效。
  ⑤ **L1 进程内同步路径仍用 curl**（`HttpClient.request` 是 Promise，进程内无干净的「同步等 Promise」）——暂不做。
  ⚠️ **写测试注意**：`execFileSync` 阻塞事件循环 → 回显 HTTP 服务**必须 spawn 到独立进程**
  （同进程 server 永远 accept 不到，curl exit 28）。
- **`java.toast`/`longToast`**（已修）：从前是空实现，而源常用它做**按钮/过程的唯一反馈**
  （禁漫天堂 `log()`）。修法：`onToast` 回调 → `makeEnv(..., toastSink)` 收集 →
  `UnifiedLoginResult.toasts` → 前端 `toast.ts`/`ToastHost.vue`。
  ⚠️ **hybrid 求值器也要传 onToast**。
- **按钮动作（loginUi 的 button/toggle）不走「登录态是否变化」判成功**：它们多半只改源变量，
  应按「脚本跑通即成功」（`actionOk`）。

## 待补的 Java 类互操作（Task #77，10 源正文不可用）
语料实测：`JavaImporter` 10 源、`Packages.` 32 源、`Cipher` 10 源、`SecretKeySpec` 7 源、
`java.security` 4 源、`MessageDigest` 2 源、`importPackage` 8 源。
需要：① `Packages.java.lang/java.util/javax.crypto/javax.crypto.spec/java.security` 命名空间对象；
② `JavaImporter` + `importPackage`（把类挂到 importer 自身，`with` 才能见到裸类名）；
③ 类实现：`String`（字节数组↔utf8）、`String.prototype.getBytes()`、`Arrays.copyOfRange`、
`Base64.getDecoder().decode/encodeToString`、`SecretKeySpec`、`IvParameterSpec`、
`Cipher.getInstance/init/doFinal`（AES-CBC→Node crypto）、`MessageDigest`。
⚠️ 这些脚本必须留在 L1 执行（类桩依赖 Node crypto）→ 路由判定需加 `JavaImporter|Packages.` 守卫；
且不能让类桩污染宿主全局（临时挂载/用完摘除或作用域隔离）。

## JS 硬超时 = 纯计算预算（2026-09-18，#90）
- worker eval 的 10s 上限**只在 RPC 等待时暂停计时**：Legado 无 CPU 上限，`java.ajax`/`startBrowserAwait`
  慢是正常的（语料 await 版 66 次/18 源）；上限唯一目的是打断死循环，而死循环不会发起 RPC。
- 宿主侧实现：`deadline += Date.now()-pausedAt` 后重排 timer；`beginHostWork/endHostWork` 挂在 rpc 分发处。
- `java.startBrowser` 是 **fire-and-forget**（`startActivity`，`SourceVerificationHelp.kt:348-373`）——
  L1 只登记 `onBrowserOpen` 立即返回 ''；worker 走 `rpcNoWait`（宿主执行不回包）。等结果的是 `startBrowserAwait`
  （返回 StrResponse，语料一律 `.body()` 访问 11/11）。
- ⚠️ WORKER_SRC 模板串里的注释**不能有反引号**（本次又踩一次，typecheck 直接语法错）。

## Java 类桥（#77，2026-09-19）：单一实现 + 路由判 `lib + code`
- 桥在 `core/src/selector/java-bridge.ts`（`makeJavaPackages` / `makeJavaImporterCtor`），
  L1 全局与 `attachExtendedJavaApi` 共用同一实例（防两处漂移）。
- **路由守卫 `JAVA_BRIDGE_RE.test(lib + code)`**：语料 11 源（四合一/聚合）把 `JavaImporter`、`Packages.javax.*`
  写在 **jsLib**，规则代码只有 `qmXxx.call(this,…)` 零字面量 → 只判 `code` 判不中 → 落 worker → 类桩缺 → **静默空**。
- 为什么**不窄化**成「只判 worker 缺的类」：语料同批 17 源还混用 `java.lang.Thread.sleep` /
  `cn.hutool.core.codec.Base64` / `io.legado.app.help.http.StrResponse` 等 worker 桩没有的名字，
  窄化会把它们从「L1 可用」变成「worker 静默返回 ''」。彻底解法（挂账）= 把桥也送进 worker。
- 代价：L1 的 `java.ajax` 是 `execFileSync` curl（阻塞事件循环）；jsLib 内同时有 java.ajax 的 3 源因此变慢，
  但它们在 worker 里本来就是失败的。worker 侧已有 `require('node:crypto')`
  （`worker-pool.ts:37-38` 解构 createCipheriv/createHash），「worker 没有这批绑定」的旧注释是错的。
