# 2026-10-17 changelog 卷 2（`#488` `#482`/`#483` 真机缺陷修复）

> 卷 1 同日期；本卷是 138阅读网复测暴露缺陷的修复记录。

# 2026-10-17（`#488` `#482`/`#483` 真机缺陷修复）—— 138阅读网复测暴露

用户复测反馈 4 个现象：① 仍弹独立 Chrome 且不关、留多个 about:blank；② 「不是拿到 cookie 了么，
为什么每次都弹验证」；③ 浮层报 `VERIFY_NAV_FAILED` + 画面空白；④ 发现页 chromium 与 screencast 并行弹出。

## 根因（4 个，都在「少传一个参数」）
| 现象 | 真因 |
|---|---|
| 弹 Chrome / 空标签 | antibot 的 `acquireSession()` **没传 `extraArgs`** ⇒ 窗口不在屏幕外（`#482` 只给验证窗传了）；且**没传 `url`** ⇒ `finishAcquire` 不建/不导航 pageTarget ⇒ 只剩 about:blank |
| 每次都要过验证 | antibot 的 acquire **没传 `pinned:true`** ⇒ 闲置 5min 被 `idleReap` 杀进程；`cf_clearance` 是**会话级** cookie，进程一退就丢 ⇒ 下次重新过 CF。（cookie 确实回收了 4 条落盘，但**渲染通路复用的是浏览器进程内的会话**，磁盘那份对渲染没用；http 直连又因 UA/TLS 指纹绑定不可用） |
| 窗口被带到前台 | `finishAcquire` 里**无条件 `Page.bringToFront`** + antibot 渲染的 `activate: !warm` |
| 浮层 `VERIFY_NAV_FAILED` | 前端在 boot 完成前（浏览器 3~8s 才拉起）就点「刷新」⇒ `navigateVerification` 见 `live.cdp` 还是 undefined 立即 false |

## 修法（`#488`）
1. antibot acquire：`extraArgs: ['--window-position=-3200,-2400']` + `pinned: true` + `bringToFront: false` + `url`；
   接管旧进程（修复前拉起的可见窗口）后立刻 `moveWindowOffscreen` 兜底挪一次。
2. 渲染第一次也 **不 activate**（反节流三件套让后台 tab 跑得动 CF timer）；只有兜底重试才抢前台。
3. `AcquireOptions.bringToFront`（默认 true ⇒ 登录窗行为不变），`finishAcquire` 按它决定是否 `bringToFront`。
4. 验证窗加 **boot 完成门**（`live.ready` / `markReady`，成功失败都开门）：`navigate`/`input` 先等它。
5. `moveWindowOffscreen` 从 verification.ts 抽到 **browser-session.ts 唯一实现**（两处会漂移）。

## 实测（隔离实例 3892，13txt.net）
- 连续 4 次 category：**13.6s → 4.4s → 2.7s → 2.6s**（首次冷启动等 CF，之后热会话 1.2s 短等待）
- CDP 直查：`window bounds.left=-3200 top=-2400` ⇒ **✅ 真在屏幕外**；标签页只剩 **1 个内容页**（不再有 about:blank）
- boot 未完成就 navigate ⇒ **ok**（ready 门生效）；帧流/输入/harvest 全 OK（回收 4 条含 cf_clearance）
- bundle 已重打（含 `bringToFront`/`moveWindowOffscreen`/`markReady`）⇒ **需重启 3000**

## 回答用户的三个问题
- **「不是拿到 cookie 了么，为什么还每次都要过验证」**：cookie 拿到了（4 条落盘），但**渲染通路不读那份**——
  它复用的是浏览器进程内的会话 cookie，而进程被 idleReap 杀掉后会话级 `cf_clearance` 随之消失；
  把进程钉住（`pinned`）后才是「第一次过、后续静默」。
- **「不是有 CDP screencast，为什么还弹 Chromium 窗口」**：screencast 只负责「把画面推给前端」，
  **不负责「窗口别出来」**——后者靠启动参数把窗口生在屏幕外（`#482` 漏给了 antibot 那条通路，本轮补上）。
- **「目前 Web 端是 chromium 和 screencast 并行么」**：是同一只 Chromium 的两件事——渲染抓内容（antibot-replay）
  与 screencast 推画面（验证窗）共用同一只浏览器；修好后窗口在屏幕外，用户只看到 screencast 浮层。
