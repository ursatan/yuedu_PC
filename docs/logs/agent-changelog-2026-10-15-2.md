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
