# `#675` 切章 abort / `java.webView` 三参签名（宿主实现待做）/ 菠萝猫验证窗兜底

> 2026-10-29 晚 · 用户三件：① 菠萝猫「浏览器起来了但 Web 没反应」；② 加「切走后 abort」；
> ③ 做 `java.webView` 的 `navigate → setDocumentContent → evaluate` 通道。

---

## 1. 切走即 abort（已完成）

上一轮 `#674` 只做了「结果不采用」（代次守卫），请求仍在飞、服务端还在真抓（慢源跑到 60s）。
现在：

- `utils/book-fetch.ts`：`fetchBookContent` 收 `opts.signal` 并透传给 `runAction`；
- `stores/reader.ts`：`openChapter` 开头 `contentAbort?.abort()` 再建新的 `AbortController`；
  `loadDetail`（换书）也 abort。
- **顺序必须是「先 `++chapterSeq` 再 abort`」**：被 abort 的那次在 `catch` 里看到 `stale()` 为真直接 return，
  不会把 `AbortError` 当成「正文加载失败」弹给用户。

---

## 2. `java.webView` 的签名是错的（真 bug，已修签名）

上游 `JsExtensions.kt:279-304`：

```kotlin
fun webView(html: String?, url: String?, js: String?, cacheFirst: Boolean): String?  // 返回 js 的结果
```

本仓此前是 **1 个参数**：`webView: (url) => renderOrFetch(String(url), ...)`。
爱看吧正文写 `java.webView(html, baseUrl, script)` ⇒ **整段 HTML 被当成 URL** 交给渲染器
⇒ 实测 `webView res len=41 head=<html><head></head><body></body></html>`（空壳）⇒ 正文恒空。

已修：三参形态进「HTML + 脚本」通道（hooks 新增 `renderHtmlJs`），**宿主没提供该通道时明确报错**
`WEBVIEW_UNSUPPORTED: …`，不再假装成功返回空壳。

### 仍未做：宿主实现（这是让爱看吧真能读的最后一段）

需要的实现（接口已留好 `hooks.renderHtmlJs`）：

```
Page.navigate(baseUrl)                       // ① 先拿到站点 origin（相对 /conapi.php 才发得出去）
Page.setDocumentContent(frameId, html)       // ② 用源给的 html 覆盖文档
Runtime.evaluate(js, { returnByValue: true, awaitPromise: true })   // ③ 取脚本返回值
```

**关键约束：`java.webView` 在脚本里是同步调用**，所以只能走 worker 的同步 RPC
（`hostRpc` + `Atomics.wait`，宿主异步执行后回填）—— 与 `java.ajax` 同一条机制：

1. `sandbox/worker-pool.ts`：`webView` 支持三参 ⇒ `rpc('renderHtmlJs', { html, base, js })`；
2. `selector/js.ts`：RPC 分发加 `method === 'renderHtmlJs'`（宿主处理函数已是 `async`，可直接 await）；
3. `HybridEvalOptions` / `EngineContext` 加 `renderHtmlJsAsync`；
4. `engine.ts` 注入：调 server 的新函数 `renderHtmlWithScript(html, baseUrl, js, sourceId)`；
5. `browser-session.ts` 实现上面三段 CDP（含 `Page.getFrameTree` 拿 frameId、超时与失败留痕）；
6. 混合求值器的**路由判据**要保证含 `java.webView(` 的脚本进 worker（否则留在 L1 → 只能拿到
   `WEBVIEW_UNSUPPORTED`）。

本轮**没有**改 1~6（跨 4 个包、且要用真浏览器实测），所以爱看吧正文现在会明确报
`WEBVIEW_UNSUPPORTED`，而不是空壳。

---

## 3. 菠萝猫：验证窗开了但前端没收到 sessionId

用户现象：点分类 ⇒ 浏览器起来了、状态栏能看到验证码页面 ⇒ **Web 界面毫无反应**。
本机能复现到的只是 `NETWORK@request`（直连超时，不是挑战页），所以按**链路结构**补了两处：

1. 反爬重放开窗后记一笔 `lastOpenedVerify`（sourceId → 会话）；
2. `needVerification()` 在 `verificationForSource()` 为 null 时**回落到这条记录**
   （只要会话不是 `closed`）—— 原来只查 `bySource` 索引，会话一进 `failed`/索引没写进去，
   前端就只能看到一句 `NETWORK@request`，没人告诉他要过验证；
3. 命中时打一行 `[run] needVerification → 会话 <id>（phase）· <源>`，
   下次「浏览器起来了但界面没反应」时，这一行能直接说明前端到底有没有拿到会话。

---

## 4. 回归

- 63书阁（`216808`）：**四段全通** —— 30 卡片 · 59 章 · `content[0] 54 段/1244 字` · `content[1] 72 段/1463 字`；
- `hybrid-worker-source` 2/2；
- `tsc`（core/engine-legado/server）干净；`vue-tsc` 干净；
- bundle 18.9MB；web dist **16:59**。

## 5. 现状与下一步

| 项 | 状态 |
|-|-|
| 切走即 abort | ✅ 完成 |
| `java.webView` 三参 | ✅ 签名 + 明确报错 |
| `java.webView` 宿主执行通道 | ⬜ 未做（上面 1~6 步，需单独一轮 + 真浏览器实测） |
| 菠萝猫验证窗兜底 | ✅ 加了兜底与诊断，待用户重跑确认 |
| 爱看吧发现页 | 需 `ruleExplore.bookList = class.box@tag.dl`（站点改版；当前库里是 `class.box@tag.li`） |
