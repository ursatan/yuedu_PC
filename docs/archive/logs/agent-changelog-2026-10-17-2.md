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

---

# 2026-10-17（`#489` 用户新增三条）—— 验证窗可见性 · 目录云朵 · 非书架小窗口缓存

用户真机复测又提了三条（截图显示任务栏里那只 Chrome 仍在）。

## ① 验证/重放窗口「用完即消失」（承接 `#488`）
`#488` 修掉了「弹出来」，但用户看到「过了验证窗口也不关、一直存在」。根因：**兜底那次渲染
仍然 `activate: true`**（会把屏幕外的窗口带到前台），且验证收尾只关 tab、不动窗口本身。
- 修：兜底渲染也 `activate: false`（人工要看画面看 screencast 浮层，不是看这只窗口；
  浮层里点「刷新」即可推动页面继续跑）；
- 新增 `minimizeWindow()`（browser-session）：`closeVerification` 收尾时把窗口最小化
  ⇒ 即便 `--window-position` / `moveWindowOffscreen` 都没生效（复用时序差），最小化通常还能成。
- **实测（3893）**：antibot 后 `left=-3200`；验证窗期间 `left=-3200`；close 后 `state=minimized` ⇒ 不占屏幕。

## ② 目录「未缓存」云朵标记
- 判据复用 `utils/chapter-cache.ts` 的 `cachedChapterKeys(sourceId)`（一次 IndexedDB 游标扫出
  key 集合）——**与「全书搜索只搜已缓存章」同一份判据**，不新写第二处。
- 刷新时机：详情/目录章数变化 ⇒ 全量刷；当前章变化 ⇒ 增量补（`openChapter` 刚写过缓存）。
- 渲染：两处目录视图（详情页目录 + 正文侧边抽屉）都加 line 风格云朵 SVG + `.ic-cloud` 样式
  （13px、`--muted` 弱色，不抢标题）；卷标题行不加（无正文页）。
- 缓存不可用（隐私模式/配额满）时静默不显示，不卡目录。

## ③ 未进书架的书：3 章小窗口预缓存
- 口径：书架书仍按用户设置（默认 20 章）；**没进书架、只是点开阅读的**按 3 章跟随
  ⇒ 顺读时后面几章已在了，又不白占空间。
- 实现：`prefetchWindow()` 原来第一行就 `return`（非书架不跑）⇒ 改为按 `hasInShelf(key)`
  分流取窗口大小（**复用现成判据**，它还负责排除 `notShelf` 的观影历史行）；
  用户在设置里关掉预缓存（0）时两者都不跑。

---

# 2026-10-17（`#490` 用户新增两条）—— 反爬浏览器长 TTL 回收 · 退出未进书架的书问一句

## ① 过完验证还一直开着那只浏览器（用户口径）

用户原话：「过了验证，需要的 cookie 等信息已经拿到，后续获取内容都不会再触发验证，就可以关闭了。
留着有什么作用？要是还是一直会触发验证，那我们过验证的目的不就没实现么？我都转到其他源开始浏览阅读了，
这个 chromium 都还在。」

**技术现实（已向用户说明）**：CF 放行绑 **UA + TLS 指纹** ⇒ `cf_clearance` 对 http 直连无效
（实测 403 / 404+挑战页），所以过了验证之后这个站**仍然要走浏览器渲染**。留着它的唯一价值就是
「同一只浏览器 + 同一份会话 ⇒ 后续渲染不再人工过验证」——`#488` 实测 13.6s→4.4s→2.7s→2.6s，
**目的确实达到了**（首次人工、之后自动），只是仍走渲染而非直连。

但「用户切走后还开着」不合理 ⇒ 折中：
- 新增 `idleReapPinned(ttl = 3min)`：**连 `pinned` 一起收**（`idleReap` 原来跳过 pinned），
  到点 `release`（杀进程、**保留 profile** ⇒ 重新拉起时持久 cookie/登录态还在）。
- antibot 每次重放前 `touchSession` 续期（重放不经过 `acquire`，不续期的话**连着读书也会被误回收**）。
- 3min 的取值逻辑：够覆盖「过完验证后紧接着的几次抓取」，又不会在用户切走后还占着进程；
   真被收了，下次重新拉 + 重新过验证（用户接受：「验证过期了，再重新拉取验证」）。

**实测（3894）**：跑完 antibot 后不再访问 ⇒ **t+215s chrome 全部退出、日志出现「已回收」**
（3min TTL + 60s reaper 周期 ⇒ 4 分钟左右，符合预期）。

## ② 退出「读过正文但未进书架」的书：问一句要不要加入书架

- 入口复用唯一的关闭路径 `closeTopLayer`（关闭按钮 + Esc 两个入口都经过它）；
- 三条判据全满足才问：**读过正文**（`r.chapter` 在，只是翻目录的不问）+ **不在书架**
  （复用 store 的 `hasInShelf`，它已排除 `notShelf` 的观影历史行）+ **本次会话没问过**
  （`askedShelfKeys`，否则「返回详情再关」会问第二次）；
- 「确定」= `addToShelf()`（默认分组）后关闭；「否」= 直接关闭。

## 过程坑（值得记）
1. **`vue-tsc` 不报模板结构错**：确认浮层第一次被插到 `</template>` **之后** ⇒ `vue-tsc --noEmit`
   静静通过，是 `vite build` 报的 `Invalid end tag`。**模板改动后必须跑一次 `vite build`。**
2. **`git checkout --` 恢复的是「最新提交版」**：#489 的改动当时已提交 ⇒ 恢复后又重打一遍
   ⇒ `Identifier 'cachedChapterKeys' has already been declared`。**重打补丁前先 `git log`/`git diff`
   确认哪些改动已在提交里**，脚本只补增量。
3. `s.indexOf('</template>')` 命中**内部** `<template v-for>` 的闭合 ⇒ 要用 `lastIndexOf`。

---

# 2026-10-17（`#495`/`#496` 反爬触发的来源取证与后台不弹窗）

## 现象与排查
用户：「没开发现页/搜索，重启 3000 后不久任务栏弹起 Chromium（预览是 138阅读网）」+
「服务端还有 chromium？」。日志片段：`antibot-replay → 13txt /418/418068/`（**详情页**）与
`__js___js_ category` 并发、`/api/proxy` 在拉影视封面。

排查（都已排除或核实）：
1. **服务端没有抓源的定时任务** —— 唯一的 `setInterval` 是内存采样（`unref`）。
2. **前端没有「重启后自动重拉」** —— `server-sync` 只做可达性标记。
3. 服务端内部只有 **两处** 会调 `hub.run`：`/api/run` 端点与 `ShelfUpdater`（`#210 定时更新书架`）。
4. ★ **一度把 `ShelfUpdater` 当成真凶，后被推翻**：查 `yuedu.db` 的 books 表（52 本）**没有一本属于 13txt**
   ⇒ 书架更新不可能请求 `/418/418068/`。**结论作废，已修正**（教训：先验证「触发者有没有可能碰这个源」）。

## `#495` 反爬触发来源留痕
- `/api/run` 记 `lastClientOf`（sourceId → ua/referer/action，上限 300 条）；
- antibot 撞 CF 时打印 `[hub] antibot 触发来源：… ua=… ref=…`（**低频**，只在撞 WAF 时输出）。
- **实测可用**（本机 4002）：`ua=ProbeTest/1.0 · ref=http://127.0.0.1:4002/#/reader` —— `ref` 就是发请求的页面 URL。
- 用户上次没看到这行 ⇒ 最可能是**那次重启用的是 22:11 之前的 bundle**（取证是 22:11 才重打的）。

## `#496` 后台任务撞 WAF 不再弹有头
- `hub.run` 的 `external` 增加 `background?: boolean`；`antibotReplay(url, sourceId, { background })` 透传到实现方。
- 服务端 hook：`ctx.background === true` ⇒ **不起有头、直接返回 null**（日志「后台任务撞 WAF ⇒ 跳过（不起有头）」）。
- `ShelfUpdater.fetchDetail` 标 `background: true` ⇒ 书架定时更新撞 CF 时静默跳过，用户主动访问时才起有头。
- 冒烟：跑一轮书架更新（151s）全程 **顶层 chrome = 0**；但该轮**没撞到 CF**，所以这轮不能证明 #496 生效
  （真正的证明要等下次书架里有 CF 站的书时看日志）。
