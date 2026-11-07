# `D15` 运行时 Chromium 正式评估：Electron 单包 / WebView2 换壳 / 双包

> 状态：**只评估，不动 `apps/desktop/**` 实现**。评估范围 = 体积、安装体验、功能风险、工作量级。
> 所有「现状」数字均为本机或本仓实测；外部事实标注来源；查不到的写「未确认」。
> 生成日期 2026-11-07。

## 0. 结论（先给答案）

| 问题 | 结论 |
|-|-|
| Electron 能不能「改用系统 WebView2、删掉 Chromium」？ | **不能。** Electron 的 Chromium 是运行时本体，不存在「Electron 壳 + 系统 WebView2」的中间态；「用系统 WebView2」= **换壳**（Tauri / Wails / 自绘 Win32+WebView2），不是删文件。 |
| 换壳后包能小多少？ | 现实区间：**71.0MB → 约 40–50MB 安装包（估算，-30%~-40%）**，不是 Tauri 宣传的「<600KB」。原因见 §3：省掉 Chromium ≈ 243.5MB，但**必须自带 node.exe 83.0MB**（现在这 83MB 是「白嫖」Electron 内置 Node 的）。 |
| 能不能缺失时自动下载？用户也能自行下载？ | **能**，三个时点都可行（安装时 / 首启时 / 用户手动）。但「自动」只在**有网**时成立；无网或被企业策略拦截时，最坏是**应用完全打不开**（不是降级），必须用原生对话框兜底。 |
| 推荐哪个？ | **A：维持 Electron 单包**（本轮结论）。理由：省 25–30MB 换来 ≈3,000 行壳代码 + 1,281 行测试全量重写，且歌词窗/常驻池/便携/文件关联全部要重做；收益与风险不成比例。若「包体」是硬指标，先做 **B 的限时 PoC**（只验证 4 个难点），PoC 通过再谈 C/D。 |

## 1. 必须讲清的前提（纠偏）

1. **Electron = Chromium + Node + V8 的单一运行时**，`electron.exe` 191.9MB（本机实测）。它不是「可选组件」。
2. WebView2 是**系统组件**（Edge 的渲染栈），Electron 没有、也不会提供「用系统 WebView2 渲染」的模式。
3. 因此「优先系统 WebView2」的真实成本清单是：**换壳 + 重写主进程 + 补一个 Node 运行时 + 重做打包/便携/签名**，而不是「改个配置瘦身」。
4. 换壳不等于必须 Rust：Wails（Go）、.NET + WebView2、C++/Win32 + WebView2 都是同一类方案，能力边界基本一致。

## 2. 一页对比表

| 维度 | A 维持 Electron（现状） | B 换 WebView2 壳 | C 双包（含 Chromium / 不含） | D 双包 + 自动补装 |
|-|-|-|-|-|
| 下载体积 | **71.0MB**（exe，实测 release-812） | **≈40–50MB**（估算，未 PoC） | 71.0 + ≈45 ≈ **116MB 两份** | 同 C |
| 解压后体积 | ≈302–316MB（实测口径） | ≈143–151MB（估算） | 两套 | 两套 |
| 首启体验 | 便携版每次自解压到 `%TEMP%`（zip 版解一次后热启 7.8s 中位，`#810`） | 安装器写入 Program Files/用户目录，热启快；但首次要下 WebView2（有网时） | 用户要**选包**，选错就白下 | 同 C，外加补装逻辑 |
| 环境依赖 | 无（自带 Chromium + Node） | **系统 WebView2**（Win11 自带；Win10 绝大多数已有，少数没有） | 一条无依赖、一条有依赖 | 同 C |
| 渲染一致性 | Chromium 35 钉死，行为可复现 | Edge Evergreen **自动升级** ⇒ 同一份 CSS 在不同时间/机器可能不同 | 两条渲染栈都要测 | 同 C |
| 功能风险 | 0（现状） | **高**：歌词窗、常驻 WebView 池、渲染桥、便携、文件关联全部重写（§4） | 中高：两套壳长期并行维护 | 中高 + 补装失败处理 |
| 工作量级 | **0** | **L（重写级）**：≈3,053 行壳 + 1,281 行测试 + 25 个 IPC 通道 | L + 双流水线 | L + 双流水线 + 安装器逻辑 |
| 维护成本 | 一条流水线 | 一条流水线，但每个功能都要按 WebView2 重新验收 | 两条构建/签名/测试/支持路径；两包同时装会抢单实例锁与数据目录 | 同 C |

## 3. 体积：实测 + 可复算的推算

### 3.1 现状（全是实测/已落档）

| 项 | 数值 | 来源 |
|-|-|-|
| `YueDu-portable.exe`（release-812） | **74,501,727 B = 71.05 MiB** | `docs/live/project-status.md:23` |
| `zip` 目标（release-812） | **117,464,182 B = 112.02 MiB** | 同上 |
| 便携版解压后 | **316MB / 49 个文件** | `#810` 轮次实测（自解压开销与热启 46.4s→7.8s 的来源） |
| Electron 35.7.5 的 `dist`（开发态） | **284.13MB / 73 文件** | 本机 `node_modules/.pnpm/electron@35.7.5…/dist` 实测 |
| ├ `electron.exe`（Chromium+Node+V8 单体） | **191.9MB** | 同上 |
| ├ `locales/`（55 个语言包） | **41.6MB** | 同上；打包已裁到 2 个（`#798`：41.58→0.97MB） |
| └ 其余（`icudtl.dat` 10.0 · `resources.pak` 5.7 · GLES/SwiftShader/d3dcompiler 等） | **38.8MB** | 同上 |
| 打包后 Electron 部分（裁语言包） | ≈ **243.5MB** | 284.13 − 41.58 + 0.97 |
| 业务载荷 | **57.97MB** | 本机实测：`server-bundle.mjs` 19.82 + `batch-child.mjs` 17.60 + `dom-worker.mjs` 12.42 + `web-dist/` 8.13 |
| 压缩比 | 316MB → 71.0MB（**≈24%，7z**） | 实测比 |

⇒ **结论：71MB 已接近 Electron 的地板。** 语言包已裁（-6.48MB，`#798`）；剩下 191.9MB 的 `electron.exe` 是单体，不能再拆（`icudtl.dat`/`resources.pak` 是运行必需，LICENSES 11.7MB 是许可证义务）。**不换壳 = 没有再降的空间。**

### 3.2 WebView2 路线的构成（估算，标出依据）

| 组成 | Electron 现状 | WebView2 壳 | 依据 |
|-|-|-|-|
| 渲染引擎 | Chromium ≈243.5MB（包内） | 系统 WebView2，**包内 0MB** | 系统组件；缺失时系统侧安装约 100MB+，不计入下载包 |
| Node 运行时 | 复用 `electron.exe` 内置 Node（`ELECTRON_RUN_AS_NODE=1`，`main.js:1230-1231`），**0 额外** | **必须自带 `node.exe` = 83.0MB**（本机 Node 22.22.2 实测；或 Node SEA 同量级） | 服务端是 Node 程序，换壳后没有内置 Node |
| 业务载荷 | 57.97MB | 57.97MB（不变） | 实测 |
| 壳本体 | 含在 `electron.exe` 里 | 2–10MB（Tauri 官方口径「最小可 <600KB」，我们要加原生窗口/池/桥代码） | [Tauri 官网](https://tauri.app/) |
| 解压后合计 | ≈302–316MB | **≈143–151MB** | 推算 |
| 安装包（同 24% 压缩比，node 压缩率略差） | 71.0MB | **≈40–50MB（-30%~-40%）** | 推算，**未 PoC** |

> ★ 这条是用户预期与现实的落差所在：用户想的「像 GitHub 小包、装完再拉依赖」对**纯前端应用**成立；本应用的真实重量是「Node 服务 + 58MB 引擎/前端 bundle」，Chromium 只占其中约 243MB。所以省的是「Chromium − Node.exe」= 约 160MB 解压 / 约 25–30MB 安装包。

### 3.3 WebView2 运行时的事实（带来源）

| 事实 | 说明 | 来源 |
|-|-|-|
| Win11 预装 | Evergreen Runtime **作为 Windows 11 的一部分随系统提供** | [MS 分发文档](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution) |
| Win10 | **绝大多数**已通过托管推送装上（2022-12 起）；**少数没有**，官方建议显式处理该边界 | 同上 + [Windows 博客](https://blogs.windows.com/msedgedev/2022/12/14/delivering-microsoft-edge-webview2-runtime-to-managed-windows-10-devices/) |
| Online 安装器（Bootstrapper） | **约 2MB**，在线下载并静默安装匹配架构的 Runtime | 同上 |
| 静默安装参数 | `MicrosoftEdgeWebview2Setup.exe /silent /install` | 同上 |
| 权限 | **从提权进程/命令行运行 = per-machine；不提权 = per-user**（最新安装器两种都支持） | 同上 |
| 离线 | `Evergreen Standalone Installer`（Tauri 记为安装器 +**≈127MB**） | 同上 / [Tauri Windows 安装器](https://tauri.app/distribute/windows-installer/) |
| 固定版本 | 包内嵌固定 Runtime ≈ **+180MB**（等于放弃换壳的体积收益） | 同上 |
| 版本下限 | Tauri 可配 `minimumWebview2Version`；Evergreen 随 Edge 自动更新 | 同上 |

## 4. 现有壳对 Electron 的依赖清单（逐项判定）

> 代码位置以 `apps/desktop/main.js` 为主（2093 行）；`preload.js` 123 行暴露 25 个 IPC 通道；`desktop-lib.js` 620 行纯逻辑（可复用思路，代码要重写）。

| # | 能力 | 现状实现（位置） | WebView2 路线判定 |
|-|-|-|-|
| 1 | **`WebContentsView` 常驻池**（6 个上限、5min TTL、`persist:<key>` 分区隔离，登录态/cookie 不丢） | `main.js:824-926`、`lib-webview-pool.js:36-130` | **需自行实现**。WebView2 的多 Environment + 独立 UserDataFolder 能对应「分区」，但**没有** Electron 的 `contentView`/`bounds` 抽象，池/回收/挂载/隐藏宿主窗口全部自写；多个 WebView2 同窗的 z-order/clip 有坑，**需实测** |
| 2 | **渲染桥**（服务端向壳注册 127.0.0.1 端口，`/api/internal/renderer` 取 `outerHTML`） | `main.js:1109-1160`、`index.ts:425,442,1308-1311`、`renderer.ts:235` | **需自行实现**。`ExecuteScriptAsync` 取 DOM 等价，但 HTTP 桥 + 端口注册 + 生命周期要重写（协议可保持，前端/服务端不用改） |
| 3 | **UA 覆盖**（伪装 Chrome 126） | `main.js:842,909,1088` | **有等价能力**（`CoreWebView2Settings.UserAgent`） |
| 4 | **Cookie 回收**（登录窗 `session.cookies.get`、分区 view 的 cookie 导出） | `main.js:1502-1503,1924`；`preload.js:116` | **有等价能力**（`CoreWebView2.CookieManager`）；桥要自写 |
| 5 | **CDP `Page.startScreencast`**（验证窗帧推送） | **壳里没有**：`verification.ts:10,380-408` 由服务端对**系统浏览器**（`findFullChromium()`→Playwright Chromium/Chrome/Edge，`packages/core/src/net/render.ts:28-59`）发 CDP | **本项不需要壳能力** ⇒ 换壳不丢；WebView2 自身 CDP 是否支持 `Page.startScreencast` **未确认**（不必用） |
| 6 | **桌面歌词窗**：`transparent` + `frame:false` + `alwaysOnTop` + **`setAlwaysOnTop(true,'screen-saver')`**（`main.js:297`）+ `skipTaskbar` + `focusable:false` + `showInactive` + 不抢焦点 + 拖动落盘 | `main.js:271-363` | **部分等价 + 需自行实现**：Tauri 有 `transparent/decorations/skipTaskbar/alwaysOnTop`；但 **`focusable:false`（`WS_EX_NOACTIVATE`）与 `showInactive`（`SW_SHOWNOACTIVATE`）要原生 Win32 代码**；`screen-saver` 级置顶也要 `SetWindowPos` 特殊处理 |
| 7 | **`powerMonitor` 锁屏/休眠**（锁屏隐藏歌词、恢复回来） | `main.js:355-363` | **需自行实现**（Windows：`WTSRegisterSessionNotification` + `WM_POWERBROADCAST`） |
| 8 | **`ipcMain`/`preload`/`contextBridge`**（25 个频道：登录、渲染桥、歌词、托盘、偏好、文件关联、协议、开机自启、全屏、webview 8 个…） | `main.js:1450-1919`、`preload.js:22-122` | **需自行实现**（Tauri commands/events 能承载，但桥名 `window.yuedu` 要保持，否则 `apps/web/src/desktop.ts`（361 行）要改） |
| 9 | **`backgroundThrottling:false`**（歌词窗/webview 宿主/主窗） | `main.js:294,870,906,1079,1395` | **部分等价**：WebView2 可用 `additionalBrowserArguments`（`--disable-background-timer-throttling` 等），**需实测** |
| 10 | **全屏切换** | `main.js:1745` | **有等价能力** |
| 11 | **单实例 + `second-instance`**（双击 txt/epub、`yuedu://` 深链转交给已有实例） | `main.js:796-822` | **有等价能力**（`tauri-plugin-single-instance`），转交 argv 要自写 |
| 12 | **自动更新** | **现状没有**（无 `electron-updater`，便携版离线更新） | 迁移成本 0；Tauri 可用 updater（可选） |
| 13 | **便携路径**（`PORTABLE_EXECUTABLE_FILE`、`userData` 独立、`app.isPackaged` 分支） | `main.js:104,147-156,516-532,1189-1231` | **需自行实现**：Tauri 官方只有 NSIS/MSI 安装器，「双击即用、随删随走」要自定义（或干脆改成安装式） |
| 14 | **服务托管**（端口探测→spawn node→看门狗 3s 重启→日志落到 `data/`） | `main.js:1189-1300` 区段、`index.ts:2904-2988` | **需自行实现/部分等价**（Tauri sidecar `externalBin` 可托管 `node.exe`，watchdog/端口探测自写） |
| 15 | **托盘 / 全局快捷键 / 开机自启 / 文件关联 / 协议注册** | `main.js:387-497,664,1722-1731`；`desktop-lib.js:318`（只写 HKCU，免管理员） | 托盘/快捷键 **等价**（插件）；开机自启（`setLoginItemSettings`）= 注册表 HKCU Run，**需自写**；文件关联/协议由安装器或运行期写注册表，**需自写** |
| 16 | **内嵌 Node 复用**（`ELECTRON_RUN_AS_NODE=1` 跑 `server-bundle.mjs`） | `main.js:1230-1231` | **无等价能力** ⇒ **必须自带 `node.exe`（83.0MB）**，这是 §3.2 的关键项 |

**最重的 5 个耦合点**：① `WebContentsView` 常驻池（含分区隔离与挂载） ② 歌词窗的「不抢焦点 + screen-saver 置顶 + transparent」 ③ 25 个 IPC 频道的桥（含渲染桥端口） ④ 内嵌 Node 的缺失（83MB） ⑤ 便携形态（自解压/随删随走）。

## 5. 缺失时的自动下载：可行性、权限、失败表现

**结论：技术上可行，且不需要管理员（per-user 安装）。**

| 时点 | 做法 | 权限 | 失败表现 |
|-|-|-|-|
| 安装时（Tauri 默认 `downloadBootstrapper`） | 安装器发现缺 Runtime → 下载 **约 2MB** 的 Bootstrapper → 静默装 | 非提权 = per-user；提权 = per-machine | 无网/代理/策略拦截 ⇒ **安装失败**（用户拿不到应用，但会看到安装器报错） |
| 首次启动（自写检测） | `GetAvailableCoreWebView2BrowserVersionString` 判空 → 下载 Bootstrapper → `/silent /install` | per-user 免管理员 | 无网/被拦截 ⇒ **主窗口无法创建**；此时**必须用原生对话框**给「重试 / 打开官网手动下载 / 退出」，不能依赖网页 UI 提示（网页 UI 本身就用不了） |
| 用户自行下载 | 官网 `developer.microsoft.com/microsoft-edge/webview2` 提供 Evergreen Bootstrapper / Standalone | 用户自选 | 用户装错架构/Runtime 被策略禁用 ⇒ 仍需落回上一条的原生兜底 |
| 离线分发 | 嵌 Standalone Installer（**+≈127MB**） | 提权可 per-machine | 体积收益归零（≈ 等于现在的 Electron 包） |

**最坏情况**：WebView2 壳在没有 Runtime 的机器上**完全打不开**（不是降级、不是缺功能），只能显示原生提示。这是 B/C/D 方案都必须接受的产品风险；A 方案不存在该风险。
另：企业/教育设备可能被 WSUS 策略限制 Runtime 分发（MS 文档专门有一节 WSUS 维护），这类机器上「自动补装」会稳定失败。

## 6. 工作量级（按代码量计，不按时间）

| 项 | 规模 | 换壳后 |
|-|-|-|
| `main.js` | 2,093 行 | 全量重写（Rust + Win32/WebView2，或 Go/Wails） |
| `preload.js` | 123 行（25 频道） | 全量重写（commands/events） |
| `desktop-lib.js` | 620 行 | 逻辑可参考，代码重写 |
| `lib-webview-pool.js` | 133 行 | 重写（分区/池/回收） |
| 歌词窗（html/js/preload） | 84 行 | 保留页面，宿主重写 |
| 桌面端测试 | 4 文件 **1,281 行** | 全量重写（测试是 `main-smoke` 789 行，几乎全是 Electron 行为） |
| `apps/web/src/desktop.ts` | 361 行 | **可保留**，但要求新壳暴露同名 `window.yuedu` 桥 |
| 打包 | electron-builder → NSIS/WiX + node sidecar + 便携方案 | 重建流水线、重做签名、双语言包/图标/文件关联 |

**要放弃或重做的功能**（换壳后必须逐项重新验收）：
歌词窗（不抢焦点/置顶/透明/多显示器/锁屏隐藏）· 内嵌登录浏览与分区 Cookie 池 · 渲染桥 · 文件关联与 `yuedu://` 深链 · 开机自启 · 单实例转交 · 服务托管与看门狗 · 便携形态 · 全屏 · 托盘/快捷键/通知 · 渲染一致性（Chromium 钉死 → Edge 自动升级）。

## 7. 方案对比与推荐

| 方案 | 代价 | 风险 | 适合的前提 |
|-|-|-|-|
| **A 维持 Electron 单包** | 0 | 0；包体 71MB 已到地板 | 无特殊硬指标时**最优** |
| B 换 WebView2 壳 | ≈3,000 行壳 + 1,281 行测试重写；+83MB node sidecar | 功能等价性、ConPTY/透明窗/多 WebView2 兼容、Win10 少数无 Runtime | 有专人长期维护壳，且愿意接受「无 Runtime 打不开」 |
| C 双包 | A+B 全部成本 + 双流水线/双测试/双支持 | 用户选错包；两包同时装会抢单实例锁/数据目录；文件关联互相覆盖 | 想给「无网/离线」用户留 Electron 包 |
| D 双包 + 自动补装 | C + 检测/下载/静默装/原生兜底对话框 | 策略拦截、无网首启完全不可用、补装失败的支持成本 | 同上，且能接受首启联网 |

### 我的推荐：**A（维持 Electron 单包）**

1. **收益有限**：真实下载体积 71.0MB → 约 40–50MB（估算），省下的主要是 Chromium，而 Node（83.0MB）必须补回来；Tauri「<600KB」是空壳口径，不适用于本应用 58MB 的业务载荷。
2. **成本是重写级**：2,093 行主进程 + 25 个 IPC 频道 + 1,281 行测试 + 歌词窗的原生窗口行为，全部要按 WebView2 重新实现与验收；且要额外维护 `node.exe` sidecar。
3. **功能风险集中在最「不像网页」的部分**：不抢焦点的透明置顶歌词窗、`screen-saver` 级置顶、分区常驻浏览池、便携随删随走——这些恰好是 Tauri/WebView2 生态最不成熟的地方。
4. **渲染一致性反降**：现在 Chromium 35 钉死，阅读器分页/选择/自定义 CSS 可复现；换 Evergreen 后同一份代码会随 Edge 升级而变，回归成本转移给未来。
5. 用户真正的痛（首启 46.4s）已由 `#810` 的 zip 目标解决（热启 7.8s 中位），不是体积问题。

**如果之后仍要推进**，建议的顺序与门禁（不占本轮）：
1. **PoC（B 的最小验证，4 个难点）**：① 透明 + `WS_EX_NOACTIVATE` + `SW_SHOWNOACTIVATE` + screen-saver 置顶的歌词窗；② 两个 WebView2 Environment（独立 UserDataFolder）的分区隔离 + Cookie 导出；③ 渲染桥（localhost HTTP + `ExecuteScriptAsync` 取 DOM）；④ `node.exe` sidecar + 看门狗 + 端口探测。
2. 四项全过才谈 C/D；任一不过 ⇒ 回到 A。
3. 若只想要「更小的下载」，另一条低风险路线是 **把 58MB 业务载荷做拆分按需加载**（引擎按需/语言包与 node 无关），收益 10–20MB 量级，不动壳。

## 8. 未确认项（不编）

| 项 | 状态 |
|-|-|
| WebView2 多 WebView2 同窗的 z-order/clip 表现 | **未确认**，需 PoC |
| WebView2 的 CDP 是否支持 `Page.startScreencast` | **未确认**（本项不需要，服务端已用系统浏览器） |
| Tauri v2 在 Windows 的多 webview 成熟度 | **未确认**，需 PoC |
| 换壳后安装包的**实测**体积 | 本文为**推算**（依据 §3.1 实测 + Tauri 官方口径），需 PoC 出包后复核 |
| Win10 无 WebView2 的实际占比（家用/国内环境） | **未确认**；官方只给「绝大多数」 |
| 两包同时安装的单实例/数据目录冲突细节 | **未确认**（推断，需实测） |

## 9. 来源

- [Distribute your app and the WebView2 Runtime — Microsoft Learn](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)（Win11 预装、Win10 覆盖、Bootstrapper ≈2MB、`/silent /install`、per-machine/per-user、离线 Standalone、WSUS）
- [Delivering Microsoft Edge WebView2 Runtime to managed Windows 10 devices — Windows Blogs](https://blogs.windows.com/msedgedev/2022/12/14/delivering-microsoft-edge-webview2-runtime-to-managed-windows-10-devices/)
- [Windows Installer — Tauri](https://tauri.app/distribute/windows-installer/)（`downloadBootstrapper` 默认 / embed +1.8MB / offline +127MB / fixed +180MB / `minimumWebview2Version`）
- [Tauri 2.0 首页](https://tauri.app/)（「最小可 <600KB」口径）
- [Download the WebView2 Runtime — Microsoft Edge Developer](https://developer.microsoft.com/microsoft-edge/webview2)
