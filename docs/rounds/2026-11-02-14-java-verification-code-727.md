# 2026-11-02-14 · #727 `java.getVerificationCode` 改成「真拉浏览器 + 人工输入 + 回收 Cookie」

**日期**：2026-11-02
**编号**：`#727`（`--next` 取号时 726 已被同日 `2026-11-02-12-book-content-reader-mode-726.md` 占用）
**关联**：`#710`（登录验证窗 / 清关会话）· `#482`（Web 内嵌验证浮层）· `#453`（按源常驻 Chromium 会话）· `#658`（清关 UA）
**改动面**：`packages/core`（`selector/js.ts` · `sandbox/worker-pool.ts` · `contract/engine.ts` · `login-flow.ts` · 测试）· `packages/facade/src/hub.ts` · `packages/engine-legado/src/engine.ts` · `apps/server`（新增 `src/verification-code.ts` · `browser-session.ts` · `index.ts` · 测试）· `apps/desktop/main.js` · 新增本 rounds 文件
**未动**：`apps/web/**` · `data/**` · `docs/live/backlog.md` · `apps/desktop/server-bundle.mjs`（另有会话在改产物）

## 0. 结论

| 事项 | 结果 |
|---|---|
| 语义 | 从「非登录通道直接抛『需浏览器』」改为**有界同步的人工输入通道**：脚本拿到用户输入的验证码字符串 |
| 用户会看到 | 服务端拉起/复用该源 Chromium（**屏幕外**）→ 桌面端自动弹一个独立 `BrowserWindow`（480×700）：验证码画面 + 输入框 + 「换一张 / 取消」+ 倒计时 |
| 超时 | 默认 **60s**（`YUEDU_VERIFY_CODE_TIMEOUT_MS` 可调）⇒ reject「验证码超时（Ns 未收到输入）」；worker 的同步 RPC 原样抛出，不会永久阻塞 |
| 取消 | 关窗 / 点「取消」⇒ `DELETE /api/verify-code/:id` ⇒ reject「验证码输入已取消」 |
| 浏览器不可用 | `findFullChromium()` 找不到 / `acquire` 超时 ⇒ reject「无法打开验证码窗口：…」 |
| Cookie 回收 | `harvestLoginCookies(sourceId, hosts)` → `hub.mergeSourceCookies()` → `persistSourceCookies()`（与登录 harvest / `#482` 清关**同一落点**）；UA 走 `sessionUaBySource` |
| 测试 | core 6/6 · server 5/5 · desktop 48/48；`pnpm -r typecheck` 全绿 |
| 提交 | 见 §8（按路径显式 `git add`，不 amend、不 push） |
| 仍需实机 | Windows + 真 Chromium + 真桌面端：画面临场、真实站点一次性验证码、「换一张」、60s 超时观感、Cookie 真回灌 |

### 一句话来龙去脉

Legado 的 `java.getVerificationCode(url)` 是**同步**返回「用户在 WebView 里看验证码后输入的字符串」。
本仓是 JS 求值 + worker 架构：worker 里可以真阻塞（`Atomics.wait`），L1（宿主主线程同步求值）不能等 60s
（会把事件循环连同「提交验证码」的 HTTP 端点一起冻死）。所以本轮把「等人输入」放在**宿主异步侧**，
只让 worker 走同步 RPC；L1 保留「明确失败」并继续被 `needBrowserFromError` 判为「需浏览器」。

## 1. 调用链（从脚本到桌面端再回来）

```
源脚本 java.getVerificationCode(imageUrl)
  └─ worker 线程（engine-legado → createHybridJsEvaluator → createWorkerSandboxPool）
       └─ rpc('verificationCode', {url})          ← SAB + Atomics.wait，阻塞 worker 线程
  └─ 宿主 hostRpc('verificationCode')             ← 异步（期间 beginHostWork/endHostWork 暂停 JS 预算）
       └─ EngineContext.verificationCode(imageUrl)（facade hub 注入 sourceId）
            └─ server requestVerificationCode(sourceId, imageUrl)
                 ├─ 同源串行 serialize(sourceId)
                 ├─ 登记 pending（60s 定时器）
                 ├─ acquire(该源 sessionKey) → openAuxTab(url)   ← 另开 tab，不碰登录页
                 └─ 等桌面端提交
  └─ 桌面端 main.js 每 1.5s 轮询 GET /api/verify-code/pending
       └─ 新 id ⇒ 开独立 BrowserWindow 加载 GET /api/verify-code/:id
            ├─ 页面轮询 /frame（CDP 截图）与 /state（倒计时）
            ├─ 用户输入 → POST /api/verify-code/:id {code}
            └─ 关窗 → DELETE /api/verify-code/:id
  └─ 服务端 submitVerificationCode：
       harvest Cookie → hub.mergeSourceCookies → persistSourceCookies → (可选 UA) → resolve(code)
  └─ worker 的 rpc 返回 → java.getVerificationCode 返回 code
```

### 同步等待怎么实现

- worker 侧 `getVerificationCode` 调用现有 `rpc()`：`SharedArrayBuffer + Atomics.wait` 同步等待，
  宿主侧 `hostRpc` 是 `async`，等待期间 `beginHostWork` / `endHostWork` 暂停 worker 的 JS 预算，
  避免「等用户输入」被算成脚本死循环。
- L1 侧（`createJsEvaluator`）只接**同步**钩子（测试/宿主自备弹窗）；服务端不注入 ⇒ 明确抛
  「L1 同步求值通道无法等待人工输入」，并由 `needBrowserFromError` 继续判为「需浏览器」。

### 并发多源

- 不同源：各自 `sessionKeyOf(sourceId)` → 各自 profile / 会话 / tab，`pending` 按 id 区分，互不串号。
- 同源：`serialize(sourceId)` 串行排队，第二个请求在第一个结束（成功/取消/超时）后才登记 ⇒
  不会出现两个验证码请求抢同一只浏览器的同一个 tab。

### 用户取消 / 页面关闭

| 触发 | 服务端行为 | 脚本收到 |
|---|---|---|
| 窗口里点「取消」 | `DELETE /api/verify-code/:id` | reject「验证码输入已取消」 |
| 直接关掉窗口 | `closed` → `DELETE` | 同上 |
| 60s 没输入 | 定时器 `settleError('timeout')` | reject「验证码超时」 |
| 浏览器起不来 | `openTab` 失败 `settleError('failed')` | reject「无法打开验证码窗口：…」 |
| 用户提交空串 | 端点返回 `EMPTY_CODE`，不结束请求 | 继续等（不会把空验证码交给脚本） |

收尾：无论哪种结局都 `cleanup`（关 tab，3s 有界等待；会话本身 pinned，下次复用/重拉）。

## 2. 与登录验证窗 `#710` 的关系（怎么不抢同一个窗口）

- **共用**：同一源的同一只常驻 Chromium、同一份 profile/Cookie（这正是「回收 Cookie 有意义」的前提）。
- **不共用页**：登录窗/验证浮层用 `session.pageTargetId`；验证码走新增的 `openAuxTab`
  （`Target.createTarget` 另开 tab），**不导航**用户正在操作的页面，也不改 `pageTargetId` / `renderTargetId`。
- **不共用窗口**：桌面端登录窗走 `yuedu:login`（Electron 自己的 session 直接打开站点）；
  验证码窗是另一个独立 `BrowserWindow`，只加载服务端直出的输入页（画面是服务端 Chromium 的截图）。
- **同源串行**：即使登录流程与验证码请求同时发生，验证码请求排队；不同源各自独立。

## 3. Cookie 回灌落点与后续请求

- `submitVerificationCode` 先 `harvestLoginCookies(sourceId, harvestHosts([imageUrl]), {})`，
  再 `setVerificationCodeSink` → `index.ts` 里 `hub.mergeSourceCookies(sourceId, map)` + `persistSourceCookies()`
  （加密落盘 `COOKIES_FILE`）；有 UA 时写 `sessionUaBySource`（`cf_clearance` 与 UA 绑定，见 `#658`）。
- 顺序是「**先收割再 resolve**」：脚本拿到 code 后立刻发的下一个请求（通常就是带验证码的登录/查询）
  已经能带上新 Cookie。收割失败只警告，不吞掉用户输入。
- `/api/proxy?sid=<sourceId>` 与引擎请求读的是同一份源 CookieStore / 登录头，可用它验收：
  代理一个会回显请求头的地址，确认 `sid` / `cf_clearance` 已出现。

## 4. 改动清单

| 文件 | 改动 |
|---|---|
| `packages/core/src/selector/js.ts` | `makeJavaStub` 新增同步钩子 `verificationCode`；L1 `getVerificationCode` 走钩子或明确抛错；`hostRpc` 新增 `verificationCode` 分支；hybrid 透传 `verificationCodeAsync` |
| `packages/core/src/sandbox/worker-pool.ts` | worker 的 `getVerificationCode` 从「无条件抛」改为 `rpc('verificationCode')` 同步等待 |
| `packages/core/src/contract/engine.ts` | `EngineContext.verificationCode?: (imageUrl) => Promise<string>`（有界/取消/不可用必须 reject） |
| `packages/core/src/login-flow.ts` | `needBrowserFromError` 对「验证码超时 / 输入已取消 / 窗口」返回 false（浏览器已拉起，别再弹登录窗） |
| `packages/facade/src/hub.ts` | `HubOptions.verificationCode` + `makeContext` 注入 `sourceId` |
| `packages/engine-legado/src/engine.ts` | hybrid 求值器传 `verificationCodeAsync`；L1 不传 |
| `apps/server/src/verification-code.ts`（新） | pending 注册表 · 同源串行 · 60s 超时 · 取消 · 截图缓存 · Cookie 收割 · 桌面端 HTML 输入页 |
| `apps/server/src/browser-session.ts` | 新增 `openAuxTab`（另开 tab，不动 `pageTargetId`） |
| `apps/server/src/index.ts` | hub 注入 `verificationCode`；sink 落盘；`/api/verify-code/*` 六个端点 |
| `apps/desktop/main.js` | 1.5s 轮询 pending → 独立验证码窗；关窗 DELETE；`will-quit` 清理 |
| 测试 | `packages/core/src/__tests__/java-refresh-723.test.ts`（补 `#727` 用例）· `apps/server/src/__tests__/verification-code-727.test.ts`（新，5 条） |

## 5. 测试

```
pnpm -r typecheck                 → 8/8 项目全绿
pnpm --filter @yuedu/core exec tsx --test src/__tests__/java-refresh-723.test.ts  → 6/6 pass
pnpm --filter @yuedu/server exec tsx --test src/__tests__/verification-code-727.test.ts → 5/5 pass
pnpm --filter @yuedu/desktop test → 48/48 pass
```

server 5 条覆盖：成功返回 code + Cookie/UA sink；注入 80ms 超时 ⇒ reject「验证码超时」；
用户取消 ⇒ reject「验证码输入已取消」；**并发两源**（先提交 B 再提交 A，各自 Cookie 不串号）；
**同源串行**（第二个请求排队到第一个结束）。
core 6 条覆盖：L1 无注入明确抛错 / 注入同步钩子返回 code / 超时取消不算需浏览器 /
worker 注入通道返回 code / worker 未注入时明确失败。

## 6. 仍需用户实机验证

1. Windows 真 Chromium：验证码页截图是否清晰、是否停在图片页（不是登录首页）。
2. 真站点一次性验证码：「换一张」后再提交是否仍有效。
3. 60s 超时观感：倒计时是否同步、超时后窗口是否自动收起。
4. Cookie 真回灌：提交后立刻重跑该源（或 `/api/proxy?sid=`），确认不再要求验证码。
5. 与登录窗同时操作：登录页不被验证码 tab 导航走。

## 7. bundle 提醒

本轮改了 `apps/server/**` 与 `apps/desktop/main.js`。桌面端若跑的是打包产物，
**需要重打 `apps/desktop/server-bundle.mjs` 并重启桌面端/3000 端口服务端**；
本轮**没有**改该产物文件（避免覆盖另一会话的打包结果）。

## 8. 提交

按路径显式 `git add`（未 amend、未 push）：
`packages/core/src/selector/js.ts`、`packages/core/src/sandbox/worker-pool.ts`、
`packages/core/src/contract/engine.ts`、`packages/core/src/login-flow.ts`、
`packages/core/src/__tests__/java-refresh-723.test.ts`、`packages/facade/src/hub.ts`、
`packages/engine-legado/src/engine.ts`、`apps/server/src/verification-code.ts`、
`apps/server/src/browser-session.ts`、`apps/server/src/index.ts`、
`apps/server/src/__tests__/verification-code-727.test.ts`、`apps/desktop/main.js`、本 rounds 文件。

## 9. backlog（建议，未改 `docs/live/backlog.md`）

- ⬜ 实机验收 5 项（§6），通过后可结案 `#727`。
- ⬜ 可选增强：验证码页支持「直接把整页给用户看」而非截图（某些站点验证码在 canvas/合图里，截图已覆盖，
  但交互式滑块/点选类仍需在真页面上操作）——当前口径只解决「看图输入字符串」。
- ⬜ 可选增强：`/api/verify-code/:id/frame` 的 1.2s 缓存是否够；高频轮询下可改成 SSE（与 `#482` 统一）。
