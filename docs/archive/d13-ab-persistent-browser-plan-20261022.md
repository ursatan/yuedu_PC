# D13 = A+B · 真浏览器常驻会话（PC `WebContentsView` + 服务端 CDP 常驻）实施计划

> **归档说明（2026-11-25）**：2026-10-22 实施计划原文。期 1 / 期 2 已落地
> （`apps/server/src/browser-session.ts`、`apps/desktop/lib-webview-pool.js`），剩余「跳转拦截」见
> [`../ref/roadmap-2026-10-18.md`](../ref/roadmap-2026-10-18.md)。构建命令已变更（现为
> `sh apps/desktop/build-server.sh`），本文只作设计溯源，不再当操作手册。

## Context（为什么做）

**用户拍板**：backlog `D13` 选 **A+B** —— ① 桌面端（Electron）内嵌真 Chromium（`WebContentsView`）承载第三方页面；② 服务端把 CDP 会话**常驻化**（web 端经 `/api/*` 用）。**硬要求：保留现有 web 与 PC 实现。**

**用户诉求（按优先级）**
1. **cookie** —— 现状能拿（`browser-login` 采集 → 请求重放），但要升级成「会话级」。
2. **人机验证 / 验证码要能就地过关** —— 现状只有「登录阶段弹出一只**独立的有头 Chromium 窗口**」，应用内做不到。
3. **千白羽论坛式「启动页 → 各内容页 → 返回 + 各页脚本加载」** 要简单可靠 —— 现状是 srcdoc 沙箱 iframe + `yueduNav` postMessage 桥 + 正文面 `injectJs` + `ajaxAwait` + `back` 栈底判据，全是我们自己模拟出来的。

**现状能力缺口（已核实）**
- 渲染注入点唯一：`EngineContext.webRenderer`（[engine.ts](file:///f:/yuedu_PC/packages/core/src/contract/engine.ts#L239-L242)），但**不带源身份**（`webRenderer(url, opts)`）。
- 服务端分层渲染器 [renderer.ts](file:///f:/yuedu_PC/apps/server/src/renderer.ts#L174-L255)：L4 桌面桥 / L3 CDP **都是「每次现起现停」**；L2 无头 `--dump-dom` 易被无头检测拦。
- 桌面 L4 桥 [main.js](file:///f:/yuedu_PC/apps/desktop/main.js#L581-L622)：**每次渲染新建 `BrowserWindow`**，只回 `outerHTML`，不能内嵌、不能导航。
- 登录会话机器 [browser-login.ts](file:///f:/yuedu_PC/apps/server/src/browser-login.ts)：**已有**手写 CDP 客户端 + `sessions: Map<sourceId>` + `readActivePort()`（`DevToolsActivePort` 接管重启前实例）+ 按源 profile —— 但**只服务登录**、**不展示在应用内**、**不参与内容页**。
- 前端页内浏览一律 iframe（[InAppBrowser.vue](file:///f:/yuedu_PC/apps/web/src/components/InAppBrowser.vue)、[web-doc.ts](file:///f:/yuedu_PC/apps/web/src/utils/web-doc.ts)、`DiscoverView.vue` 启动页沙箱、`SourceLoginDialog.vue`）⇒ 跨域 Cookie / 防盗链 / CSP 过不去。

**预期结果**：cookie 会话级复用；验证码/人机验证可在应用内（PC）按需拉起并就地过关；内容页与启动页跳转/返回/脚本加载走真实浏览器原生能力。

## 非目标（本期不做）
- 不实现 Legado 的 `payAction`（购买页交互）。
- 不删任何现有 iframe 通路（只降级为「无内嵌环境时的回落」）。
- 不改任何**源文件**（内核侧兼容 Legado 写法）。
- `sourceRegex` 的**子资源拦截**语义维持现状（L3/L4 已支持的方式，不新造）。

## 总体设计（三层）

1. **会话层（一处，两端共用键）**：`sessionKey = 'src:' + sourceId`（无源身份的匿名渲染用 `'anon'`）。所有常驻实例按此键隔离：cookie / storage / partition 互不串。
2. **两个后端**
   - **PC**：Electron 进程内 `WebContentsView` 常驻池（`partition: 'persist:src-<id>'`），对外仍是那个 `/render` 口。
   - **web / 纯服务端**：`apps/server` 持有的常驻 Chromium（`--remote-debugging-port=0` + 按源 profile），经 CDP 驱动。
3. **前端接入 + 回落**：能力探测（`window.yuedu?.webviewOpen`）⇒ 有真 view 走 view；否则**原 iframe 通路一行不改**。

### 关键设计：`sourceId` 怎么到渲染层（改动最小）
- `WebRendererHook` 与 `RenderRequest` 各**加可选** `sourceId?: string`（旧调用点零改动）。
- **唯一注入点包一层**（[hub.ts:616](file:///f:/yuedu_PC/packages/facade/src/hub.ts#L608-L624)，`makeContext(sourceId, …)` 里 `sourceId` 本就在作用域）：
  `webRenderer: this.webRenderer ? (url, opts) => this.webRenderer(url, { ...opts, sourceId }) : undefined`
- `HubOptions.webRenderer` 放宽为 `(url, opts?) => Promise<string>`（`(url) => …` 仍可赋值）。
- ⇒ `engine-legado/engine.ts:588/2405`、`engine-rss/env.ts:306`、`engine-rss/engine.ts:884/1034`、`worker-pool.ts:752` **一行不改**，且聚合/换源各 ctx 自带正确 sourceId。

## 分期实施

### 期 1 · 服务端：常驻会话管理器（地基，可独立回归）
**新增** `apps/server/src/browser-session.ts`
- 迁出（从 `browser-login.ts`）：`CdpClient.connect/send/close`、`cdpAlive`、`waitForDevToolsPort`、`readActivePort`、`prepareProfile`、`spawnBrowser`、`targetAlive`、`pickPageTarget`、`killSession`、`browserProfileDir`。
- 新增：`acquire(key, { headless, ttlMs })` / `release(key)` / `idleReap()`（TTL 默认 5min）/ `render(url, { js, sourceRegex, sourceId })`（**常驻 page target 串行复用**，避免并发互踩）。
- 退出钩子**只回收临时会话**，不碰用户正在用的真人登录窗。

**修改** `apps/server/src/browser-login.ts`
- `openLoginWindow` / `loginWindowStatus` / `harvestLoginCookies` / `closeLoginWindow` 改为走 `acquire('src:'+id)` 的薄封装；返回形态与既有踩坑语义（多标签、接管、profile 复用）原样保留 ⇒ `login-window.test.ts` 保持绿。

**修改** `apps/server/src/renderer.ts`
- `loadCdpDriver` 改为「有常驻会话先走 `browser-session.render`，否则沿用 playwright/puppeteer 分支」；**L1/L2 一行不动**；`fn.layer()` 增加 `L3:常驻` 标识。

**路由**（`apps/server/src/index.ts`）
- 新增通用会话 API：`POST /api/sessions/render`、`GET|DELETE /api/sessions/:key`。
- 现有 `POST|GET|DELETE /api/sources/:id/login/window`、`POST .../harvest`、`DELETE .../browser-data` 语义不变。

**复用**：`packages/core/src/net/render.ts` 的 `findFullChromium`。
**风险**：常驻进程泄漏（TTL + 探活 + 退出钩子）；人工登录与渲染抢同一 target（按 `src:` / `anon` 分键）。
**验证**：`pnpm --filter @yuedu/server test`（基线 126，含单跑 `login-window.test.ts`）+ `pnpm --filter @yuedu/core test`（717）；真机重启服务后靠 `DevToolsActivePort` 接管、不重开窗。

### 期 2 · 桌面：`WebContentsView` 常驻池
**新增** `apps/desktop/lib-webview-pool.js`（纯逻辑，可单测：`key → view`、LRU/TTL、bounds 计算），配套 `apps/desktop/tests/webview-pool.test.mjs`（照抄 `desktop-lib.test.mjs` 的 node:test 模式）。

**修改** `apps/desktop/main.js`
- `renderPage`（[581-622](file:///f:/yuedu_PC/apps/desktop/main.js#L581-L622)）→ 按 `sessionKey` 取/建 `WebContentsView`（`partition: 'persist:src-<id>'`），`executeJavaScript` 取 `outerHTML` 的契约不变。
- `startRenderBridge`（[625-651](file:///f:/yuedu_PC/apps/desktop/main.js#L625-L651)）的 `/render` **新增可选 `sessionKey|sourceId` 参数，请求/响应形态不变** ⇒ server/引擎零改动。
- 新增内嵌导航：`contentView.addChildView`（前端给 bounds）+ `nav` / `back` / `forward` / `exec`。
- `will-navigate` + `setWindowOpenHandler` **不自行判同站**：只 `preventDefault()` 并上报 `{ key, url, disposition }` 给渲染进程，由渲染进程用 [source-site.ts](file:///f:/yuedu_PC/apps/web/src/utils/source-site.ts#L40-L45) 的 `sameSite()` 回判 ⇒ **同站判据全仓只有一份**。

**修改** `apps/desktop/preload.js`（白名单，[17-67](file:///f:/yuedu_PC/apps/desktop/preload.js#L17-L67)）
- 新增 `yuedu:webview-open / attach / detach / nav / exec` 与事件 `yuedu:webview-ev`；view 的 `webPreferences` 仅加 `partition`，**`contextIsolation:true` / `nodeIntegration:false` 与现有 IPC 边界不动**。

**风险**：真机 bounds / 焦点 / 输入法需手测；桩测试须扩 `WebContentsView` + `contentView.addChildView`（`tests/main-smoke.test.mjs`）。
**验证**：`pnpm --filter @yuedu/desktop test`（基线 37）；真机跑「千白羽」启动页 → 内容页 → 返回，各页脚本均生效。

### 期 3 · 前端：接入 + 回落
**新增** `apps/web/src/utils/embedded-webview.ts`：能力探测（`window.yuedu?.webviewOpen`）+ 全部 IPC 调用封装；**不得 `import` 任何 Electron API**。

**修改**
- `DiscoverView.vue` 的 `openStartPageUrl`（约 [210](file:///f:/yuedu_PC/apps/web/src/views/DiscoverView.vue#L190-L220)）与 `reader.openWeb`（[stores/reader.ts:2577-2609](file:///f:/yuedu_PC/apps/web/src/stores/reader.ts#L2577-L2609)）加分支：**有 view 走 view，否则维持现状 `webOpen` / `fetchWebDoc`**。
- `InAppBrowser.vue` 增加「render 模式」（原 iframe / srcdoc 双分支**保留** = 回落）。
- 更新 `source-site.ts` 顶部注释（[10-15](file:///f:/yuedu_PC/apps/web/src/utils/source-site.ts#L10-L15)）：精确 URL 判据已由真 view 承接。

**可选增量（明确不进本期基线）**：web 端「应用内」过关 = CDP `Page.startScreencast` 帧 → `<canvas>` + `Input.dispatchMouseEvent / insertText` 回灌。代价：帧率、编码、中文 IME、坐标缩放四类坑，工作量 ≈ 期 2。

**验证**：`pnpm --filter @yuedu/web test`（基线 513）+ 其余基线不动；两种构建各点一遍启动页 / 登录 / 异站外链。

## 验证（端到端）

**单测与静态检查**
- `pnpm --filter @yuedu/core test`（717）· `@yuedu/engine-rss`（119）· `@yuedu/engine-legado`（236）· `@yuedu/engine-maccms`（40）· `@yuedu/facade`（76）· `@yuedu/server`（126）· `@yuedu/web`（513）· `@yuedu/desktop`（37）
- `npx tsc --noEmit`（cwd `packages/core` 及各改动包）零错误
- `node scripts/docs-size.mjs` 必须 0 超标

**真机清单**
1. 登录一个**需要验证码/人机验证**的源：弹窗 → 人工过关 → `harvest` 回传 cookie（期 1）。
2. PC：应用内打开目标页（`WebContentsView`）→ 点进内容页 → 返回 → 各页脚本生效（期 2/3）。
3. PC：千白羽「启动页 → 内容页 → 返回」全链路。
4. web（纯浏览器）：同样流程确认**回落 iframe 仍可用**（`webOpen` / 启动页沙箱）。
5. `java.webView` 类源列表仍出数据（L3/L4 通道未退化）。
6. 兜底未破：临时把 `YUEDU_CHROMIUM_PATH` 指向不存在的路径，确认 L2/L1 仍工作，且 `startbrowser-and-budget.test.ts` 仍过。

**构建与发布**
- 服务端改动后：`node .tmp-432/build-server.mjs` → `POST http://127.0.0.1:3000/api/system/restart`（会以 `mode=bat` 重启 3000）。
- 桌面改动后：`$env:YUEDU_RELEASE=1; node apps/desktop/prepare-dist.mjs` → `npx electron-builder --win portable`（cwd `apps/desktop`；先设 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/` 与 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`）。

## 纪律
- 新编号从 **`#453`** 起，按期分批登记；文档三步（`backlog.md` 头 + §5/§8 行、`docs/logs/` 最新卷追加、`docs/live/project-status.md` 行内）；`backlog.md` 超 5000 前先压旧行。
- 源文件一律由用户改，助手只给改法。
- 提交只 add 明确文件，**不 add `data/`**。

## 需你拍板的两个范围点
1. **web 端要不要「应用内」弹远程浏览器？** 要 ⇒ 得做 screencast（≈ 期 2 的工作量）；不要 ⇒ 沿用现状「独立有头窗口」（`POST /api/sources/:id/login/window` 已能弹）。**默认：不做（先按期 1/2/3 落地）。**
2. **内容页抓取/渲染是否要带上该源的浏览器会话？** 要 ⇒ L3/L4 按 `sourceId` 走常驻会话（这正是过 JS challenge / TLS 指纹类站点的关键）。**默认：要。**
