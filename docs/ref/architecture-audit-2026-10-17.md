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
