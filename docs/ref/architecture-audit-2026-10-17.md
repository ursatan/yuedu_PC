# 项目架构梳理 × 参考方案对比（2026-10-17）

> 用户口径：梳理当前架构（Web 网页端 + Electron PC 客户端）的部署/进程/服务/Chromium/CDP/
> Screencast/会话隔离/端口/存储/通信协议，再与「标准目标架构」参考方案逐项对比，输出
> **差异清单 / 风险清单 / 改造工作量评估**。
> 本文所有结论均以当前代码为准（`apps/server/src`、`apps/desktop/main.js`、`apps/web/src`、`packages/*`）。

---

## 第一部分：当前项目详细配置清单

### 1.1 Web 端（Node 服务 + 浏览器网页）

| 维度 | 现状 |
|---|---|
| **启动方式** | `start-server.bat` → `node apps/desktop/server-bundle.mjs`（esbuild 单文件 bundle，jsdom 内联、零外部文件依赖）。源码在 `apps/server/src/index.ts`（Fastify）。开发态也可 `pnpm --filter @yuedu/server start` |
| **端口 / 监听** | `PORT` 环境变量，默认 **3000**，`app.listen({ port, host: '127.0.0.1' })` —— **仅绑定回环**。**没有「冲突自动递增」**：端口被占直接抛错，靠 `data/server.pid` + `/api/diag` 定位占用者（`#242` 的产物） |
| **浏览器内核** | **不用 Playwright**。`findFullChromium()` 在本机找 Chrome/Edge/Chromium，`spawn` 出**独立进程**，带 `--remote-debugging-port=0` + `--user-data-dir=<profile>`；CDP over WebSocket 用 **Node 内置 WebSocket 客户端**自研的 `CdpClient`（`apps/server/src/browser-session.ts`） |
| **Browser / Context 数量** | **按「会话键」一源一进程一 profile**（`src:<sourceId>`；匿名渲染另用 `anon`）。不是「全局单 Browser + 单 Context」—— 这点与参考方案**正好相反** |
| **生命周期** | `acquire()` **惰性创建**（浏览时第一次撞 WAF / 需要人工验证才拉起）；回收三档：① `idleReap` 5min（非常驻/无头渲染会话）② `idleReapPinned` 3min（`#490` 新增，反爬/验证会话，保留 profile）③ 进程退出只杀非常驻，登录窗/验证会话**故意保留**（服务重启后按 `DevToolsActivePort` 接管） |
| **CDP 归属** | **每会话一条 CDP 连接**：`attachPageSession()` 用 `Target.attachToTarget({flatten:true})` 挂到该会话的 page target 上发命令（`Page.*` / `Input.*` / `Target.*` / `Browser.*`） |
| **Screencast** | **只服务「内嵌验证窗」**：`Page.startScreencast`（JPEG 960×720 q55）→ 经 **SSE** 推给前端 `<img>`；`Page.screencastFrameAck` 必须回（否则 Chrome 停发后续帧）；订阅即起、退订即停 |
| **通信协议** | **REST（fetch）+ SSE（服务端单向推）**，**没有 WebSocket 服务端**。输入回传走 `POST /api/verify/:id/input`（低频事件） |
| **前端角色** | **富客户端，不是瘦客户端**：阅读状态、章节约缓存（IndexedDB）、播放器、嗅探、主题/排版、screencast 浮层渲染都在 web 端 |
| **会话管理** | 两层：① **源级 CookieStore**（`data/cookies.json`，给 http 直连用，`mergeSourceCookies`/`pickLoginCookies` 管理）；② **浏览器 profile 内会话**（渲染用，按源隔离）。UA 走「源自带 UA + `EngineHub/0.1`」阶梯（CF 放行绑 UA+TLS 指纹，实测 `EngineHub/0.1`+clearance→200、Android Chrome+同 cookie→403）；代理 = 系统代理 + 按源 referer 阶梯 |
| **存储** | `DATA_DIR`（默认 `REPO_ROOT/data`，可用 `YUEDU_DATA_DIR` 覆盖）：`imported-sources.json`（书源/CMS/RSS）、`kv.json`（按源变量 + 共享存储）、`cookies.json`、`local-books/`、`server.pid`、`browser-profiles/<key>/`（Chromium profile，含登录态） |
| **退出清理** | `process.on('exit')` 同步杀非常驻会话的 child；`closeBlankTabs` 收空白标签但**恒留 ≥1**（`#483`：关掉最后一个标签页 = Chromium 整只退出 = 反复重拉） |

### 1.2 PC Electron 端

| 维度 | 现状 |
|---|---|
| **启动方式** | EXE / 便携版 → Electron 主进程（`apps/desktop/main.js`）→ `ensureServer()`：**先 `ping()` 3000**——已有服务（无论是不是自己拉的）就**复用**；否则 `spawn(nodeExe, [server-bundle.mjs], { ELECTRON_RUN_AS_NODE: '1' })`（打包态用 Electron 内置 Node 22），并挂 watchdog：服务退出 3s 后只要还有窗口就 respawn |
| **端口 / 监听** | 两个：① 业务 **3000**（与 Web 端**同一个端口**，靠「检测到就复用」共存，不是独立端口）② 渲染桥 **随机端口**（`renderPort = 0` → `server.address().port`）：主进程起一个本地 HTTP server，服务端通过环境变量 `YUEDU_RENDER_PORT` 回连它（桌面端 `WebContentsView` 渲染桥的入口） |
| **浏览器内核** | **两条通路并存**：① 业务抓取/反爬重放仍走服务端的 Chromium + CDP（与 Web 端同一套）；② **PC 专属**：`WebContentsView` **常驻池**（按会话键 + `persist:` partition 隔离，Electron ≥30），是**真内嵌浏览器**——页内跳转、页面脚本、站点 cookie 全是原生能力 |
| **Browser / Context 生命周期** | 服务端那套同 Web 端（按源进程 + TTL 回收）；`WebContentsView` 池按会话键常驻（`#453` 起不再「每次现起现停」），Electron 关闭时随窗口销毁 |
| **CDP / Screencast** | **PC 端不用 screencast**（`WebContentsView` 直接呈现，省掉编解码与帧流转发）；CDP 仍由服务端持有，供反爬重放与 cookie 回收 |
| **通信** | 渲染进程 ↔ 主进程：Electron IPC（`apps/web/src/utils/embedded-webview.ts` 封装，能力探测 + 事件桥）；主进程 ↔ 服务端：HTTP；渲染进程消费的仍是同一套 REST/SSE |
| **会话管理** | ① `WebContentsView` 的 cookie 在 Electron `persist:` partition 里 —— **取不回服务端**（浏览器安全模型，不是实现取舍，`#354`~`#393` 的结论）；② 业务会话仍按源 profile 隔离（同 Web 端）。**PC 与 Web 不共享浏览器会话**，但**可能共享同一个服务实例**（见风险 R1） |
| **存储** | 开发态与 Web 端**共用** `REPO_ROOT/data/`；**打包态独立**：`YUEDU_DATA_DIR = userData/yuedu-data`、`cookies.json` 入 `userData`、偏好落 `userData/desktop-prefs.json`（`#303`/`D9` 方案 A，便携版随删随走的教训） |
| **退出清理** | 关窗 → 停内置服务（`YUEDU_MANAGED_BY_SHELL=1` 让 `/api/system/restart` 只退出不二次 spawn，由 watchdog 接管）；Chromium 会话由服务端 exit 钩子处理 |

### 1.3 公共代码与共存

- **monorepo**：pnpm workspace，`packages/core`（契约/选择器/沙箱/网络/媒体）+ `packages/facade`（EngineHub 统一门面）+ `packages/engine-{legado,maccms,rss}` + `apps/{server,web,desktop}`。**两端跑的是同一个 `server-bundle.mjs`** ⇒ 核心业务（书源解析、反爬重放、screencast、验证/harvest）**已经是单一实现**，与参考方案的「core 公共包」目标一致。
- **共存**：同一台电脑上，若 **Web 服务先起**，Electron 会**复用它**（于是两边共用一份 data/ 和同一批 Chromium 会话）；若 **Electron 先起**，再跑 `start-server.bat` 会 **3000 端口冲突、起不来**。
- **书源导入导出**：已有（passphrase 快照 = 书源 + 变量），但**导出物会带上 `cookies.json` 级别的凭证**（目录拷贝时），与参考方案「仅迁移书源配置、CF 凭证不迁移」语义不同。

---

## 第二部分：与参考方案逐项对比

### 2.1 逐项对照表

| # | 维度 | 参考方案（标准架构） | 当前项目 | 一致？ |
|---|---|---|---|---|
| 1 | Web 进程 | 独立 Node 服务，端口冲突自动递增 | 独立 Node 服务（bundle），**端口冲突即失败** | ⚠️ 部分 |
| 2 | 监听地址 | 仅 127.0.0.1 | 仅 127.0.0.1 | ✅ |
| 3 | 浏览器内核 | Playwright | 自研 CDP（spawn Chromium + 内置 WebSocket 客户端） | ❌ |
| 4 | Browser 拓扑 | **全局单 Browser + 全局单常驻 BrowserContext** | **按源一进程一 profile**（N 源 = N 只 Chromium） | ❌ 相反 |
| 5 | Context 生命周期 | 服务启动时创建，**永不关闭**；Page 用完 `close()` | 会话级 TTL 回收（5min / 3min pinned）；渲染 tab 用完即关但**恒留 ≥1 标签页** | ❌ |
| 6 | 会话归属 | 一套全局 Cookie / JA3 / 代理 / CF 凭证 | 按源隔离（每源独立 profile + 独立 CookieStore） | ❌ 更细 |
| 7 | 通信 | **WebSocket 双向**，前端纯瘦客户端（Canvas 渲染 + 键鼠回传） | **REST + SSE + POST 回传**，前端富客户端 | ❌ |
| 8 | Screencast 归属 | 两端都用，UI 统一瘦客户端 | **仅 Web 端**（SSE 推帧）；PC 端用 `WebContentsView` 真内嵌 | ❌ |
| 9 | PC 端口 | 3001，自动探测防冲突 | 3000（复用 or 冲突）+ 随机端口渲染桥 | ❌ |
| 10 | PC 服务 | Electron 主进程内嵌 Node 服务 | 主进程 **spawn 独立 Node 子进程** + watchdog | ✅ |
| 11 | PC 会话 | 独立 Cookie 池 / JA3 / 代理 / CF 凭证，与 Web 不共享 | 打包态数据目录独立 ⇒ 业务会话独立；但**可能复用同一个服务实例** | ⚠️ 部分 |
| 12 | 两端隔离 | 两进程 / 两 Chromium / 两 Context，互不抢占 | **复用同一服务时完全共享**；独立启动时端口硬冲突 | ❌ |
| 13 | monorepo / core | 业务核心统一 core 包，两端引入 | pnpm workspace，**两端同一个 bundle** | ✅ |
| 14 | 书源存储 | 默认独立配置目录 + 导入导出（凭证不迁移） | 开发态共用 data/，打包态独立；导出**会带 cookie** | ⚠️ 部分 |
| 15 | 退出清理 | 优雅关 WS/Browser，清 Chromium 防僵尸 | 服务端 exit 钩子 + 桌面 watchdog；非常驻会话同步 kill | ✅ |

### 2.2 差异清单（按重要性排序）

- **D1（架构性）Browser 拓扑相反**：参考是「一个浏览器进程 + 一个常驻 Context + 多个 Page」；当前是「一个源一个 Chromium 进程 + 一个 profile」。两者哲学不同：参考省资源、会话全局共享；当前隔离更细（不同源的 CF 凭证/登录态互不污染，也不会被站点识别成「同一浏览器跨站乱窜」），代价是资源与启动延迟。
- **D2（资源）多 Chromium 进程**：10 个活跃源 ≈ 1.5~3GB 内存 + 10 份 Chromium 启动开销（每次冷启 3~8s）。
- **D3（协议）无 WebSocket**：指令走 REST、画面走 SSE、输入走 POST。功能等价（已验证），但「双向低延迟通道」不存在，连续交互（拖拽/长按滚动）上限受 POST 往返限制。
- **D4（前端角色）富客户端 vs 瘦客户端**：当前 web 端承担阅读/缓存/播放/嗅探等业务。好处是服务端无状态、断线可续；代价是「两端 UI 复用度」低于参考（PC 端另有 WebContentsView 通路）。
- **D5（PC 体验）双通路**：PC 端 `WebContentsView`（真内嵌）+ Web 端 screencast（投屏）**行为不完全一致**（cookie 能否回传、页面脚本能力、复制粘贴等）。
- **D6（共存语义）复用 or 冲突**：不是参考的「两套独立并存」，而是「后者复用前者 / 后者起不来」。
- **D7（凭证迁移）导出带 cookie**：与参考「凭证不迁移」相反。

### 2.3 风险清单

| # | 风险 | 影响 | 现状缓解 |
|---|---|---|---|
| R1 | **PC/Web 共存语义模糊**：谁先起决定另一个的命运（复用=共享数据与会话；冲突=起不来） | 用户同时使用两端时会遇到「莫名其妙连到同一个服务」或「端口被占」 | 仅靠 `data/server.pid` + `/api/diag` 定位，无自动递增 |
| R2 | **多 Chromium 进程资源**（D1/D2） | 低配机内存吃紧；10+ 源同时活跃时可能被系统杀进程 | 3min/5min TTL 回收（`#490`）缓解，但活跃期无上限 |
| R3 | **自研 CDP 维护面**（无 Playwright 兜底） | Chrome 大版本升级可能破坏（本轮已踩：screencast 帧 ack、flatten session、`getWindowForTarget` 时序、启动参数顺序） | 每处都有 warnOnce/兜底，但需持续跟 |
| R4 | **无 WS ⇒ 输入链路是 POST** | 点击/滚轮无感；拖拽类交互做不了或体验差 | 当前交互集（click/wheel/text/key）够用 |
| R5 | **PC 双通路行为不一致**（D5） | 同一功能在 PC 与 Web 上表现不同（尤其 cookie 回传：PC partition 取不回服务端） | 已有明确判据分流（`browserKind`：show→内嵌 / cookie→真 Chromium） |
| R6 | **profile 单例锁** | 同源并发 acquire 会顶掉后者（历史上「打开登录窗要试几次」的真因） | `acquireLocks` 按 key 串行化已修 |
| R7 | **导出带凭证**（D7） | 分享书源时可能顺带泄露 `cf_clearance`/登录 cookie | 未处理 |

### 2.4 改造工作量评估（三档，按性价比排序）

**方案 A —— 「全局单 Browser + 按源 BrowserContext」（推荐，3~5 人日）**
- 做法：保留自研 CDP，把「一源一进程」改成「一个常驻 Browser 进程 + 每源一个 `BrowserContext`（独立 profile 目录、cookie、存储）」；`acquire` 的粒度从 process 变成 context。
- 收益：**内存/启动开销降一个数量级**（R2 直接解决）；隔离度不变（context 级 cookie/存储本来就隔离）；反爬重放 / screencast / harvest 逻辑**几乎不用改**（都是 CDP target 级操作）。
- 风险：单进程崩溃影响所有源（需要崩溃恢复 + 会话重建）；CF 的 JA3 在 context 级是否仍按源独立，**需一次实测验证**（这是唯一的技术未知点）。
- 工作量主要集中在：`browser-session.ts` 的进程/上下文管理层重写（约 2~3 天）+ 崩溃恢复 + 一轮基线回归（1~2 天）。

**方案 B —— 叠加「PC 独立端口 + 独立数据目录」（中，1~2 人日）**
- 做法：PC 端默认端口改 3001（探测递增），`ensureServer` 不再复用外部 3000 服务；两端数据目录默认分离；导出明确剔除 cookie。
- 收益：落实参考方案的「两端完全独立并存」（R1/D6/D7 解决）。
- 成本：要处理「用户已经在用的共存习惯」迁移（老用户升级后会发现两端不再共享书源）⇒ 需要一次导入引导或默认仍共享的开关。

**方案 C —— 全面对齐参考（大，3~4 人日以上，**不建议**）**
- 做法：新增 WebSocket 双向协议层；前端瘦客户端化（业务下沉 core/服务端）；两端统一 screencast 指令集。
- 代价：**把当前 PC 端更好的 `WebContentsView` 原生体验降级成投屏**（复制粘贴、输入法、文件下载、 DevTools 全丢），而换来的只是「协议统一」。以当前两端已经共享同一个 core bundle 的事实看，这个交换不划算。

**明确不建议**：把 PC 端也改成 screencast（参考方案的「统一」是以牺牲 PC 端原生体验为代价的）。

---

## 结论与建议

1. 当前架构在**「核心业务单一实现」和「源级会话隔离」上已经优于参考方案**，主要差距是 **Browser 拓扑（D1/D2）** 与 **共存语义（D6）**。
2. **建议做方案 A**（一次专门的性能/架构轮次，可挂 `#491`）：资源收益最大、体验零损失、风险可控（唯一未知点是 CF 的 context 级指纹，需先做 2 小时探针验证）。
3. 方案 B 可作为 A 之后的顺手项（1~2 天），方案 C 不建议。
4. 本文所有「当前配置」结论来自代码直读；若与用户观感不符，以代码为准并回头修订本文。

---

# 第三部分：四问四答（2026-10-17 用户追问）

> 用户拍板：**PC 端保留 `WebContentsView`**。以下论证均以「这个前提」为约束。

## Q1：哪种架构能带来更优浏览体验，并解决人机校验/安全校验/反爬/登录 cookie？

**结论：我们已经走在对的路上——「真浏览器为唯一校验载体 + CDP 会话保持 + 按源隔离」。
剩下的差距不在「选哪种大架构」，而在三个工程细节。**

逐项拆：

| 问题 | 唯一可行解 | 我们的现状 | 差距 |
|---|---|---|---|
| **人机校验** | 真浏览器（headful）+ 人工介入通道 | Web 端 screencast 浮层 / PC 端 `WebContentsView` 原生面板 | ✅ 两条都有，无差距 |
| **安全校验**（CF/TLS 指纹） | 真浏览器完整指纹 + UA/TLS 一致 | 本机 Chrome + `EngineHub/0.1` UA 阶梯 | ✅ 已实测可用 |
| **反爬** | 会话保持（不清关重放）+ 反检测补丁 | `#481`/`#483` 会话重放已实现 | ⚠️ **无反检测补丁**（`navigator.webdriver`、`AutomationControlled` 等未屏蔽）——这是与 Playwright 生态的实质差距 |
| **登录 cookie** | 真浏览器内登录 → 导出 → 服务端复用 | harvest 通道已有（CDP `Network.getCookies` → `cookies.json`） | ⚠️ 手工实现；Playwright 的 `storageState` 是一等公民（一键序列化/恢复） |

⇒ **Q1 答案**：架构方向不用改；要补的是「反检测补丁」和「凭证序列化标准化」两件事（见新方案 Phase 3）。

## Q2：引入 Playwright + WebSocket 服务端，能带来什么益处？

**Playwright —— 有益处，但不值得整体替换；它有两个我们真正该「借鉴」的能力。**

| 维度 | Playwright 的益处 | 我们的替代/代价 |
|---|---|---|
| Context 隔离 | 一个进程多 `BrowserContext`，正是解决 R2（资源）的标准姿势 | ★ **CDP 原生就有 `Target.createBrowserContext`**——我们不需要 Playwright 也能做到（新方案 Phase 1） |
| 登录态序列化 | `context.storageState()` 一键存/恢复 | 可用 CDP `Storage.getCookies`/`Network.setCookies` 自己实现（工作量小） |
| 反检测生态 | `playwright-stealth`、`patchright`、`rebrowser-playwright` | 自研 CDP 需手抄补丁（约 0.5~1 人日，见 Phase 3） |
| 自动等待/重试/拦截 | 代码量比自研 CDP 少一半 | 我们已有等价封装（`renderWithSession`/`httpRpcSpec`） |
| 打包/分发 | 自带 Chromium，版本确定 | 代价：+80~150MB 或运行时下载；而**用本机 Chrome 是我们的优势**（零下载、指纹更真、用户已有） |
| 跨浏览器 | Firefox/WebKit 备用 | 我们不需要（站点只认 Chromium 内核） |

**WebSocket 服务端 —— 有益处但有限，不值得现在做。**

| 益处 | 实际价值 |
|---|---|
| 双向低延迟 | 输入回传从 POST 变 WS。但本地回环 POST 已经 ~1~5ms，**体感无差**（验证窗点击/滚轮已实测可用） |
| 一条长连接走所有事件 | 现在 SSE 每页一条连接，10 个浮层 = 10 条 SSE。连接数不是瓶颈 |
| 服务端主动推指令 | 有价值（如「源更新了推一下」），但可用现有 SSE 通道承载 |
| 代码更简 | 需要引入 `ws` 依赖（仓库现在零 ws）+ 断线重连/心跳/鉴权，**并存期要维护两套协议** |

⇒ **Q2 答案**：Playwright 的「context 隔离 + storageState + 反检测」三个**能力**要拿到，但用 CDP 原生实现，不引依赖；WebSocket **等有实测延迟痛点再做**（先量一次端到端，<150ms 就不做）。

## Q3：富客户端 vs 瘦客户端，哪种阅读体验更好？

**结论：富客户端在阅读体验上全面占优。这不是偏好问题，是物理问题。**

| 指标 | 富客户端（当前） | 瘦客户端（参考方案的 Canvas 投屏） |
|---|---|---|
| 翻页延迟 | 本地状态切换，**毫秒级**，60fps | 服务端渲染 → JPEG 编码 → 传输 → 解码 → Canvas，**每页 5~20ms + 编码 CPU**，且受帧率/码率抖动影响 |
| 首章 | 一次 HTTP + 本地渲染 | 同样一次 HTTP，但多一层投屏链路 |
| 离线阅读 | IndexedDB 缓存可读 | 不可用（服务端不在就没画面） |
| UI 交互 | 原生 Vue（选择/长按/滚动/动画全都有） | 全靠键鼠事件回传 + 画面重建，**交互天花板低一档** |
| 前端逻辑 | 集中在 web 端（要维护） | 几乎为零（但要维护 WS 协议 + 服务端渲染状态） |

行业对照：**Legado（Android）** = 原生 UI + 系统 WebView 只用于「需要真浏览器」的场合（登录/校验/`@js:`）；Readest/Koreader 类自托管阅读器也都是富客户端 + 真浏览器组件。**没有一个主流阅读器把正文做成投屏**——瘦客户端是「远程桌面」范式，不是「阅读」范式。

⇒ **Q3 答案**：保持富客户端。瘦客户端唯一的正当理由是「跨平台复用一套 UI」，而我们已经用 Vue + 同一个 bundle 达到了这个目的，不需要付出投屏的代价。

## Q4：Web/PC 共用同一个服务 vs 可独立起服务？

用户预期三种模式都要支持：**只用 web+server / 只用 PC / 两者都用**。

| | 共用同一个服务（当前默认） | 各自独立服务 |
|---|---|---|
| 优点 | 零配置；书源/进度/缓存天然一致；省一份 Chromium 内存 | 隔离：一边重启/崩溃不影响另一边；会话互不污染；可分别设不同数据目录 |
| 缺点 | **耦合**：PC 起着时 Web 起不来（端口硬冲突）；重启一个抖另一个；数据/会话被迫共享 | 数据两份（书源要导入导出同步）；内存两份 |
| 适配用户模式 | 只用 PC ✅ / 两者都用 ⚠️（谁先起谁赢） | 三种模式都 ✅，但「两者都用」要接受两份数据 |

⇒ **Q4 答案**：**不做二选一，把选择权给用户**（这正是你说的「用户可做选择」）：
- PC 启动时若检测到 3000 已有服务 ⇒ **弹一次询问**：「检测到已在运行的服务——复用它（共享书源/进度）还是起独立实例（独立端口+独立数据）？」；
- 同时 PC 设置里落一个持久开关（默认「询问」）；
- 独立模式：端口从 3001 起自动探测 + 数据目录 `userData/yuedu-data-<port>`；
- 书源同步继续用现有导入导出（passphrase 快照）。

---

# 第四部分：改造方案规划 v2（分阶段、增量、每阶段可独立交付）

> 原则：**不搞大爆炸重写**；每阶段独立交付、独立判据、可回滚；PC 保留 WebContentsView（用户拍板）；
> 富客户端不动；Playwright 不引入（只借鉴能力）；WebSocket 暂缓。

## Phase 1 —— 全局单 Browser + 按源 BrowserContext（2~3 人日）★核心
- **做什么**：`browser-session.ts` 增加「宿主 Browser」概念：服务启动时（或首次需要时）spawn **一只** Chromium（`--remote-debugging-port`），之后每个源用 CDP 原生 `Target.createBrowserContext` 建 context（独立 cookie/存储/profile 语义），`acquire` 粒度从「进程」变成「context」。
- **为什么不用 Playwright**：CDP 原生支持 context（`Target.createBrowserContext` / `disposeBrowserContext` / `Target.getBrowserContexts`），能力等价、零新依赖、继续用本机 Chrome。
- **前置探针（2h，必须先做）**：同一 Browser 下两个 context 同时访问 13txt 类 CF 站点，验证 ① clearance 互不污染 ② 各自能独立过验证 ③ 关闭一个 context 不影响另一个。**探针不过就不做 Phase 1**（维持现状）。
- **判据**：10 源并发时 Chromium 进程数 10→1；RSS 下降 >60%；#472 全量基线 search 通过率不降（复用 #480-c 的抽查方法：100 源 toc/detail）。
- **风险**：单进程崩溃影响所有源 ⇒ 需要「宿主 Browser 崩溃检测 + 全 context 重建」；context 级登录态持久化要从「profile 目录」改成「`Storage.getCookies` 落盘」（Phase 3 衔接）。

## Phase 2 —— 共存选择权交给用户（1 人日）
- PC 启动检测到 3000 已占 ⇒ 弹询问（复用 / 独立）；设置里落持久开关；
- 独立模式：端口 3001 起自动探测 + `yuedu-data-<port>`；
- **判据**：三种使用模式全部可跑，且「两者都用」时可分别重启互不影响。

## Phase 3 —— 凭证层标准化 + 反检测补丁（1~2 人日）
- 登录态/CF clearance 走 `Storage.getCookies`/`Network.setCookies` 序列化（与 harvest 通道合并，**同一判据只留一处**）；
- 反检测补丁（CDP `Page.addScriptToEvaluateOnNewDocument`）：`navigator.webdriver` 置假、`AutomationControlled` 相关 `--disable-blink-features`；
- **判据**：13txt 类站点「无人工」自动通过率提升（当前已能做到 1.2s 短等待自动过，目标是**更多站点免人工**）；199 源基线 search 通过率不降。

## Phase 4 —— WebSocket 增值层（1 人日，**有条件触发**）
- 先量一次验证浮层「点击 → 画面响应」端到端延迟；**>150ms 才做**，否则不做；
- 做的话只包「验证窗交互」通道（点击/滚轮/输入），帧流仍走 SSE（二进制帧走 WS 是另一个议题）。

## Phase 5 —— 明确不做（写下来防复发）
- ❌ 前端瘦客户端化 / 正文投屏（Q3 论证：阅读体验全面劣化）
- ❌ PC 端改 screencast（用户已拍板保留 WebContentsView）
- ❌ 引入 Playwright 整体替换自研 CDP（打包 +80~150MB、丢本机 Chrome 优势；能力已可平替）
- ❌ 为「协议统一」而统一（两端已共享同一个 core bundle，这是真统一）

## 排序与依赖
```
Phase 1（探针 2h → 实现 2~3d → 基线回归）
   └─> Phase 3（凭证标准化依赖 Phase 1 的 context 化）
Phase 2（独立，可随时插空）
Phase 4（视延迟实测，可永远不做）
```

## 与参考方案的关系
参考方案的四个核心诉求——**资源（单 Browser）、隔离（context）、独立并存（端口/数据）、凭证不迁移**——在 Phase 1/2/3 里**全部落地**；而它的两个代价项（瘦客户端、screencast 统一）**明确拒绝**。这就是「择优保留、迭代优化」。
