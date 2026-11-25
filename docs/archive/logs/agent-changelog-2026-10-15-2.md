# agent-changelog-2026-10-15-2（第六十九批）

> 接 agent-changelog-2026-10-15.md（第六十七~六十八批 · #460~#461）。★ 口径：只追加，不改历史。

## 第六十九批（`#462`）· **portable 包漏带文件致启动崩溃（用户不可用，最高优先）** · 看门狗抓到 V6 真现场 · dock 写明

用户报 4 件：① 出现离线（附 `[stall]` 日志）；② web 端阅读界面点「导入」唤起的是 **exe 桌面端**导入；
③ `D14` → **A**（保持现状 + dock 写明）；④ 启动很慢无提示 + **桌面端打不开**（`error: can't find module './lib-webview-pool'`）。

**(A) ★★ 最高优先：portable 包缺 `lib-webview-pool.js` ⇒ 打出来的 exe 一启动就崩**

· **用户不可用**，且是我上一批引入的（`#453` 往 `main.js` 加了 `require('./lib-webview-pool')`，
  `package.json` 的 `build.files` **没跟着加**）⇒ electron-builder 不把它放进 asar ⇒
  `Error: Cannot find module './lib-webview-pool'`（用户给的报错原文即此）。
· 为什么既有的 `main-smoke.test.mjs`（用 Electron 桩真跑 main.js）**抓不到**：开发树里那个 require
  当然解析得到 —— 桩测「调用序列」，测不到「**打包清单**漏没漏」。
· 修：`build.files` 补 `lib-webview-pool.js`；**并加锁** `apps/desktop/tests/packaging-files.test.mjs`：
  解析 `main.js`/`preload.js` 里所有 `require('./x')` 的**本仓库文件**，逐个断言「存在 + 被 `build.files` 覆盖」
  （支持 `*.js` / `dir/**/*` 这类 glob）。⇒ 以后再加 `require` 而忘了清单，测试直接红。
· 交付纪律（写死）：**exe 打出来必须验证 asar 里真的有那些文件**（本次用 `asar list` 核对），
  并把「重打 = dist + bundle + exe 三件」当口径。

**(B) V6「出现离线」= **同步阻塞**（看门狗给出决定性现场）**

用户贴来的日志（真机）：
```
[stall] stall ms=5235 / 5045 / 5256 / 5076 / 5089 …      ← 多次整秒级停摆
[stall] stall ms=5256 inflight=src:https___www.nnao.cc_ category@1s, src:https___www.11mmzz.com category@0s
[stall] recover ms=47015                                  ← ★ 主线程连停 47 秒
```
· 判据：**心跳由独立线程量**，它停了 ⇒ **主线程被同步阻塞**（不是异步饿死）。
  在飞的全是 `24凹凸/凹凸/七猫高清/麻豆` 那批「`@js:` 里会发同步 HTTP」的 RSS 源
  ⇒ 阻塞源 = L1 的 `java.ajax`（`Atomics.wait`，单次最多 15s+5s）。
· 47s 的成因：`SYNC_BUDGET_MS` 的**重置回调每调一次就排一个 `setImmediate`** ⇒ 阻塞结束后
  排队回调一次性把预算清零 ⇒ **下一条源又能整段阻塞**，N 条源首尾相接 ⇒ N×20s。
· ⚠️ **本轮刻意没动预算/超时**（advisor 建议的「止血：20s→2s」我评估后**不采用**）：这些源**依赖**
  `java.ajax` 真返回数据（如七猫的 AES 加密 API），预算耗尽时 `syncHttp` 是**静默返回空串**
  ⇒ 会把「慢」换成「列表永远空」，比停摆更糟。⇒ **治本**（把 RSS 引擎的 `@js:` 求值挪进 worker 池，
  让 `java.ajax` 走 RPC 回宿主异步 fetch——engine-legado 已有这条路）**记 `#463` 等开工**。
· 本轮做的**安全那一半**（对症「出现离线」这个可见症状，不动引擎）：
  `utils/server-sync.ts` 的翻面判据由「连续失败 3 次」改为**双条**「3 次 **且** 首失至今 ≥30s」
  —— 5xxx ms 级停摆里心跳连失 3 次是常态（当天十余次），只按次数判就会反复闪现「服务离线」；
  真掉线（持续打不通）照样翻。测试：`sync-reachability.test.ts` 加「短停摆不许翻面 / 持续够久照样翻」。
· 取证补全：`/api/proxy`（GET+POST）与 `/api/aggregate/search` 也挂 `trackStart`
  —— 用户第一条 stall **没有 inflight**，就是因为此前只登记了 `/api/run`。

**(C) `D14` = A 落地：播放器页线路在 dock 写明**

· 用户拍板 A（保持现状 + 写明）。实现：`ReaderOverlay` 的嗅探 dock 增一条
  `ⓘ 该线路为播放器页，仅列当前播放`（`sniffIsPlayerPage`：URL 无扩展名且不含 `m3u8|hls|.mp4|/video/`），
  `title` 里写明「同线路其它集请在页面里的线路/选集处点」。**判据 `MEDIA_EXT_RE` 不动**。

**(D) 登记（未做，用户已提）**
· **`#463`**：① RSS `@js:` 求值挪 worker 池（V6 治本）· ② 启动欢迎界面（splash：加载信息 + 进度，
  用户报「启动很慢且无任何提示」）· ③ web 端「阅读界面点导入」误唤起 exe：发布页里的
  `legado://`/`yuedu://` 被浏览器交给 **OS 协议处理器** ⇒ 应在壳层页内导航桥里拦下自定义协议、
  转 `SchemeImportHost` 应用内导入。

**验证**：web **527**（+1）· server **134** · desktop **48**（+2）· `tsc` 零错误 · docs-size 超标 **0**；
dist + bundle + **exe** 三件已重打（exe 以 `asar list` 核对含 `lib-webview-pool.js`）。
**未做（明说）**：`#463` 三项（治本 + splash + 协议拦截）；V7/V8 仍待复测；B1/B2 排队。

## 第七十批（`#464`，用户 4 条报障）：`@js:` 源 header 求值（修正文 403）· toast 一批只留最后一条 · 内嵌浏览器不再逃出到标签页 · 登录窗同键串行

用户报（web 端 RSS 源 ˃̶͈ ꇴ ˂̶͈）：① 登录界面点「发布页」一下弹**多条** toast；页内链接**跳到浏览器新标签页**；
② 发现页「书源发布页」卡片点开 ⇒ `NETWORK@request · 正文页 HTTP 403`，而 **App 端能正常浏览**（用户的对照）；
③ 点「打开登录窗口」提示失败、**多次尝试**才行。另问一句：不是有常驻 CDP 了，登录为什么还要起 Chrome 窗口？

### (A) 正文 403 的**真因**：RSS 引擎把 `@js:` 形态的源 `header` 整条丢了

· 证据链：① curl 对照（同 URL、同 UA，只差一个头）：**不带 `Authorization` → 403「访问被拒绝」(4087B)；
带 `Bearer <token>` → 200 / 46186B**；② 该源 `header` 正是 `@js:` 型（`'Authorization': "Bearer "+token`，
`token` 来自 jsLib、`getUrl()` 走 AES 解 `variableComment`）；③ `engine-rss/src/env.ts:parseSourceHeaders`
**只认纯 JSON**，脚本形态直接 `warnOnce` 后返回 `{}`（同文件头注写着「本批不解析」）。
· 判据：`engine-legado` **早有这条**（`getSourceHeaders` 用 `jsEvalSync` 求值 + `ajax-source-headers.test.ts`
锁着 `@js:` 形态）⇒ 这是「同一判据只做一条路径」的老缺陷类（与 `#341`/`#419` 同族）。
· 修（`packages/engine-rss/src/env.ts`）：`parseHeaderRule`（`extractInlineJs` → 求值 → 字符串 `JSON.parse` /
对象直接用）+ `resolveSourceHeaders`（结果落 `ctx.variables['__srcHeaders']`，**每请求一次** + 防重入）
+ `sourceHeadersFromCtx`（请求出口同步读 memo）；`makeRssEnv` 建 env 时**先解析一次**（请求出口在规则求值前就要用）。
真源实测：求值出完整 5 个头（含 Authorization），耗时 **888ms**（`Thread.sleep` 在 L1 被截断到 200ms）。
· 锁 5 条（`source-header.test.ts`）：`@js:` 求值成头 · 纯 JSON 不受影响 · 求值失败降级空头不抛 · 每请求只求一次 · `source.getVariable()` 可用。

### (B) toast：一批只弹**最后一条**（对齐上游 `ToastUtils.toastOnUi` 的 `toast?.cancel()`）

· 真因：该源 `getUrl()` 的校验段（藏在 `variableComment` 里，AES 解出）会在**一次运行里连打 3~4 条** toast
（`java.toast`/`longToast`）；服务端把它们一次性收进 `toasts` 回传，前端旧实现**逐条 push** ⇒ 右上角同屏挂 3~4 张卡片。
· 上游语义：`toast?.cancel()` 先取消上一条 ⇒ **同屏永远只有一条**（最终可见 = 最后一条）。
· 修：`apps/web/src/api.ts:showRunToasts` 与 `SourceLoginDialog.post` 都改成**只弹最后一条**（`said.at(-1)`）。
SSE 通路（聚合搜索）保持逐条（它**带时序**，与上游一致）。

### (C) 内嵌浏览器不再把用户甩到浏览器标签页

· 真因：web 端回落通路的 `src` iframe 带着 `allow-popups` + **`allow-popups-to-escape-sandbox`** ⇒
站点的 `<a target="_blank">` / `window.open` 直接开在用户的日常浏览器标签页（跨域 iframe 的 DOM 读不到，
我们**无法**接管点击 —— 这是浏览器安全模型）。
· 修（`InAppBrowser.vue`）：`sandbox` 去掉 `allow-popups` / `allow-popups-to-escape-sandbox`（保留 scripts / forms /
same-origin / downloads / modals）⇒ 新窗口链接被浏览器拦下、**留在 Web 内**；提示区写明并要求真浏览器时用「本机 ↗」。
· 代价（明说）：这类链接**点了没反应**。真正「页内跳转」需把 http(s) 改成**同源壳层渲染**（`html-shell` 导航桥），
但那会牺牲站点的原生 JS/接口环境（GitHub 这类重 JS 站退化）⇒ 记 **`#465`** 等用户拍板，不在本轮改。

### (D) 「打开登录窗口失败、多次才成功」＝ 同键 `acquire` 并发抢同一个 profile

· 真因：`#453` 起登录窗与内容页渲染**共用同一只浏览器/同一份 profile**（同会话键）⇒ 两个并发 `acquire` 同时
走到 `getSession() === null` ⇒ **双双 `spawnBrowser` 同一个 `--user-data-dir`** ⇒ Chromium profile 单例锁把后来者顶掉
（新进程立刻退出 / 调试端口不就绪）⇒ `waitForDevToolsPort` 20s 超时 ⇒ 报失败；第二次点第一只已起来 ⇒ 表现为「多试几次才行」。
· 修（`apps/server/src/browser-session.ts`）：`acquire` 按会话键**串行**（`acquireLocks`）+ 真实实现搬进 `acquireLocked`
+ `spawnBrowser` 失败**复查一次** `getSession`（别人已拉起来就直接复用）。锁 1 条（源码层，真起浏览器证不了并发）。
**验证**：engine-rss **124/124** · server **135/136**（唯一失败例 = `login-window.test.ts`，**单跑必过**的已知环境抖动）·
web `vue-tsc` 零错误 · `tsc`（server/engine-rss）零错误 · docs-size 超标 **0**。
**未做（明说）**：`#465`（内嵌浏览器真正页内跳转 + `/api/proxy` 支持脚本型源 header）· `#463` 三条仍挂（RSS `@js:` 挪 worker ·
启动欢迎界面 · web 端自定义协议转应用内导入）· V7/V8 待用户复测。

