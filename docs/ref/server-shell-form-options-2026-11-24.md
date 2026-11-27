# 服务端形态的路线对比（2026-11-24）

> 只做分析，不改代码。文中的「已验证」= 本轮在本机实测或仓库文档里有字节/命令依据；「推断」= 由已验证事实外推，未实测；「风险」= 当前无法判定、需要真机或签名后才能收敛。
>
> 体积单位：标题数字按字节换算的十进制 MB（与安装包页面一致）；括号里的 MiB 是 Windows 资源管理器口径。两者差约 4.8%，不要混着比。

> **2026-11-27 状态更新（读本文前先看）**：已选**路线 C** —— 只发一份 PC 端 zip，同一个 `YueDu.exe`
> 带 `--server-only` 就是服务端形态，首次运行自建「悦读」「悦读服务」两个快捷方式。
> 路线 A 的独立服务端目标（`dist:server` / `electron-builder.server.yml` / `release-server/` / `YueDu-Server.exe`）
> **已整体删除**；本文仅作选型存档，文内提到该目标的命令、路径与链接均已失效。

## 结论表（先看这一页）

| 维度 | 路线 A：Electron 单文件壳（现状 `YueDu-Server.exe`） | 路线 B：纯 node 服务 + 独立托盘 | 路线 C：随桌面端安装 / 同一 exe 带 `--server-only` |
|---|---|---|---|
| 体积（portable） | **74.6 MB**（实测） | ≈40–55 MB（推断；node.exe 已占 87.1 MB 未压缩） | **0 额外下载**（复用同一个 exe，字节相同，实测 SHA256 一致） |
| 体积（zip / 解压后） | 117.7 MB / 317 MB（实测） | ≈45–60 MB / ≈156 MB（推断） | 同 A（若只发一个包，用户只下一次） |
| 装完就用 | 是（双击即服务+托盘；无需装 node） | 否（要带 node.exe；托盘程序另需运行时或自包含） | **最好**：一个安装包 → 两个快捷方式（阅读 / 服务端） |
| 首次运行配置 | 不需要；首启自动弹出服务设置（已验证） | 需要另写「设置窗」承载端口/数据目录（服务未起时也要能改） | 同 A |
| 开机自启 | 有，默认关（`setLoginItemSettings`，已验证） | 托盘程序负责注册；node 由它拉起 | 同 A（两个 productName 各写各的 Run 值） |
| 卸载干净 | 绿色：删目录即可；`%APPDATA%` 数据会留 | 删目录 + 删 Run 值；数据同样会留 | NSIS 卸载可清快捷方式/注册项；数据仍需勾选清理 |
| SAC / 签名 | 未签名，且 **electron.exe 本身也未签名**（实测） | 主进程 node.exe **有 OpenJS 签名**（实测）；托盘二进制未签名 | 同 A（字节相同） |
| 进程/生命周期 | 完整：看门狗、`taskkill /T`、flush、双锁（已验证） | 需重写：托盘监督 node、单实例、自愈、退出 flush | 同 A |
| 维护成本 | 1 套代码；菜单/设置/自启只写一次 | 服务端代码复用，外壳全部重写 + 第二套测试/打包 | A + 一个安装器（NSIS）与卸载脚本 |
| 升级/回退 | 现状 | 迁移大、回退难（数据目录随 productName 变） | A→C 只改分发；回退 = 继续发两个包 |
| **判定** | **备选**（绿色免安装形态保留） | **不建议作首发** | **推荐**（分发层收敛；安全上与 A 等价） |

**一句话**：A 与 C 用的是**同一份 exe（字节相同）**，所以体积与安全完全等价，差别只在「下载两次 74 MB 还是装一次」；B 省不掉 node.exe，却要把托盘/设置/自启/退出全部重写，还会引入一个全新的未签名 PE。真正决定「会不会被 SAC 拦」的是**签名**，不是壳的形态。

---

## 0. 取证方法与事实基线

### 0.1 本轮实测（2026-11-24，本机）

| 事实 | 值 | 方法 |
|---|---|---|
| 服务端 portable | 74,631,323 B（74.6 MB） | `Get-ChildItem apps\desktop\release-server` |
| 服务端 zip | 117,653,197 B（117.7 MB） | 同上 |
| 解压后 | 302.3 MiB（317 MB） | 递归求和 `win-unpacked` |
| `YueDu-Server.exe` | 201,233,408 B，**NotSigned** | `Get-AuthenticodeSignature` |
| 官方 `electron.exe`（35.7.5） | 201,233,408 B，**NotSigned** | `node_modules/.pnpm/electron@35.7.5_…/dist/electron.exe` |
| 两者哈希 | 相同（`588BD82E…1A3CDE0`） | 仓库记录 [878 轮次文档](../../docs/rounds/2026-11-24-02-daily-close-878.md) 第 4 节 |
| `node.exe`（22.22.2） | 87,074,816 B，**Valid**，签发者 `OpenJS Foundation` | `Get-AuthenticodeSignature` |
| 本机 SAC | `VerifiedAndReputablePolicyState=1`（**enforce**） | `HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy` |
| 本机 Defender | 实时防护开启 | `Get-MpComputerStatus` |
| WebView2 | 157.0.4341.60 已安装 | EdgeUpdate Clients 注册表 |
| .NET | `dotnet` 命令不存在，无 WindowsDesktop.App 运行时 | `dotnet --list-runtimes` |
| 语言包 | 仅 `zh-CN` + `en-US`，共 1.02 MB | `win-unpacked\locales` |

### 0.2 历史记录（仓库内，非本轮复测）

- portable **每版新 hash，仍会被智能应用控制/Defender 拦截**；zip 是当前可用形态：`docs/ref/shelved-items-schedule-2026-11-24.md` 的 B1，以及 `docs/rounds/2026-11-19-01-daily-close-876.md`、`…-878.md` 的「portable 拦截」行。
- 两份 exe（`YueDu.exe` / `YueDu-Server.exe`）与 `electron.exe` **零字节差异**；壳只换 productName / 图标 / 内嵌 package.json，不改 exe 本体（878 第 4 节）。

### 0.3 代码事实（本轮读码）

| 事实 | 位置 |
|---|---|
| 打包目标：portable + zip，**没有安装器** | `apps/desktop/package.json` `build.win.target` |
| 服务壳标记：打包后 package.json 的 `yueduShellMode=server` | `electron-builder.server.yml` → `main.js` 读 `__dirname/package.json` |
| 形态默认端口：PC 3100 / 服务端 3000；`serverPort:0` = 跟随形态 | `desktop-lib.js` `defaultPortForMode` |
| 数据目录：`%APPDATA%\YueDu` / `%APPDATA%\YueDu-Server` 下 `yuedu-data` | `main.js` `resolveDataDir` |
| 同目录互斥锁：`.yuedu-shell.lock.json`（pid + 形态） | `main.js` `acquireShellLock` |
| 端口被占：identity 校验，同数据目录复用、异目录明确拒绝 | `main.js` `ensureServer`（1944–1974） |
| 看门狗：最多 5 次，稳定 60 s 清零，超限托盘气泡 | `main.js` 1805、1866–1870 |
| 退出：`before-quit` flush → `taskkill /pid /T /F` → 释放锁 → 托盘清理 | `main.js` 1907–1913、will-quit |
| portable 每次启动解压到**随机 `%TEMP%`** | `main.js` 116、172 行注释 |
| 自启：`setLoginItemSettings`，portable 需指向 `PORTABLE_EXECUTABLE_FILE` | `main.js` 1165 |
| 服务由壳拉起：打包态 `process.execPath` + `ELECTRON_RUN_AS_NODE=1` | `main.js` 1849–1857 |
| 服务端冷启动不需要 `node_modules`（esbuild 单文件 bundle，jsdom 内联） | `build-server.mjs` |

---

## 1. 三条路线分别是什么

### 1.1 路线 A：Electron 单文件壳（现状）

`YueDu-Server.exe` = 与 `electron.exe` 字节相同的 Electron 主进程 + `app.asar`。双击进入 `SERVER_ONLY` 分支：不建主窗口，拉起 `server-bundle.mjs`（Electron 自带 Node 22），建托盘。

- 优点：托盘、菜单、开机自启、设置小窗（`file://` + preload IPC）、双锁、看门狗、`taskkill /T` 清理、flush 全部已实现且有 93 条测试；与 PC 端共用一套代码。
- 缺点：201 MB 的 exe 只为当托盘宿主；体积不可避免；未签名。

### 1.2 路线 B：纯 node 服务 + 独立轻量托盘

把「服务」与「托盘」拆成两个进程，服务端仍是现有 `server-bundle.mjs`（可直接 `node server-bundle.mjs` 跑，已验证其子进程用 `process.execPath + execArgv` 启动，`batch-runner.ts:120`/`index.ts:3185`），托盘程序另选：

| 候选 | 托盘程序自身体积 | 运行时依赖 | 备注 |
|---|---|---|---|
| .NET 8 WinForms 自包含单文件 | ≈60–70 MB（推断） | 无 | 代码最少，但体积接近 Electron 方案的一半还多；单文件解压启动稍慢 |
| .NET 8 WinForms 框架依赖 | ≈0.2 MB | **.NET Desktop Runtime**（本机未装，实测） | 需要用户装运行时，违背「装完就能用」 |
| .NET Framework 4.8 WinForms | ≈0.05 MB | Win10 1903+/Win11 自带（推断） | 体积最小、Windows 原生；但工具链老旧，仍需签名 |
| Tauri v2（Rust + tray 插件） | ≈3–10 MB（推断） | WebView2（本机已装 157.x，实测） | 无窗口时不加载 WebView；构建引入 Rust 工具链 |
| Rust 原生（`tray-icon` + `windows-rs`） | ≈1–3 MB（推断） | 无 | 体积最好；菜单/自启/气泡全手写 |
| Go（`getlantern/systray` / `walk`） | ≈6–12 MB（推断） | 无 | 单文件、交叉编译方便；生态与 Windows 细节要自己踩 |
| Node + `systray` 原生插件 | 0（复用 node.exe） | node.exe 87.1 MB（已签名，实测） | 插件是 `.node` 原生模块（未签名）；维护活跃度一般 |
| Node + PowerShell/WinForms 脚本弹托盘 | 0 | 需要 PowerShell（系统自带） | 实现脆弱、无类型，不建议 |

无论选哪个，**服务生命周期都要由托盘程序重新实现一遍**：拉起 node、监督 5 次重启上限、单实例、端口冲突提示、退出时 flush、开机自启。

### 1.3 路线 C：随桌面端安装 / 同一 exe 带 `--server-only`

两种子形态：

1. **同 exe 双入口**：安装一次 `YueDu.exe`，安装器再建一个「悦读服务」快捷方式，目标为 `YueDu.exe --server-only`。因为 `--server-only` 已被运行时识别（`desktop-lib.isServerOnlyArgv`），**零代码改动**。
2. **精简包**：把现有 `YueDu-Server.exe` 与 `YueDu.exe` 一起装进同一个安装器，或作为「附加组件」勾选。

现状没有安装器（只有 portable + zip），所以 C 的增量工作是：加 NSIS/MSI target、两个快捷方式、卸载清理；**注意安装器本身也是未签名 PE，同样受 SAC 约束**（见第 4 节）。

---

## 2. 体积

### 2.1 实测（路线 A，服务端包）

| 组成 | 大小 | 说明 |
|---|---:|---|
| `YueDu-Server.exe` | 201.2 MB | 与官方 electron.exe 完全一致 |
| `LICENSES.chromium.html` | 12.3 MB | 合规文件，不建议删 |
| `icudtl.dat` | 10.5 MB | Chromium 国际化数据；删掉会影响 `Intl` |
| `libGLESv2 / vk_swiftshader / d3dcompiler / ffmpeg` | 21.5 MB | 图形/媒体后端；托盘壳其实用不到，但 electron-builder 默认随包 |
| `resources.pak` 等 | ≈9 MB | Chromium 资源 |
| `locales` | 1.02 MB | 已裁到 zh-CN + en-US |
| `resources/app.asar` | 0.34 MB | 主进程/页面脚本本身很小 |
| `app.asar.unpacked` | 61 MB | `server-bundle` 21.0 + `batch-child` 18.5 + `dom-worker` 13.0 + `web-dist` 8.8 |
| 合计（解压后） | 302.3 MiB（317 MB） | |
| portable（7z 自解压） | **74.6 MB** | 首次/每次启动解压到随机 `%TEMP%` |
| zip（deflate） | **117.7 MB** | 解压即用，当前唯一「不被拦」的已验证形态 |

### 2.2 能裁什么、不能裁什么

- **语言包**：已裁（2 个，1.02 MB）。继续裁到 1 个最多再省 0.5 MB，不值得。
- **`web-dist`**：**必需**。服务端就是这个 Web UI 的静态宿主（`apps/web/dist` → `web-dist`，8.8 MB）；删了服务起来也没有界面。可以试着再瘦（PDF worker 1.0 MB、hls 0.6 MB 是按需加载），但属于前端构建优化，与本方案选择无关。
- **`LICENSES.chromium.html`（12.3 MB）**：法律合规文件，删了能省 4%，不建议。
- **`icudtl.dat`（10.5 MB）**：删掉可省 3%，但有 `Intl` 相关风险，不建议。
- **`batch-child` + `dom-worker`（31.5 MB）**：是服务端的两个子进程（批处理与 DOM 解析），**必需**；纯 node 路线同样要带。
- 结论：Electron 壳的「可裁空间」大约 20 MB 量级（3–6%），**不可能把 74.6 MB 压到 40 MB 以下**；真正的大头是 201 MB 的 Electron 本体，portable 压缩后约 50 MB，这部分无法通过配置去掉。

### 2.3 路线 B 的体积推算（推断）

| 组成 | 解压后 | 说明 |
|---|---:|---|
| `node.exe` | 87.1 MB | 实测；已签名 |
| `server-bundle.mjs` | 21.0 MB | 实测 |
| `batch-child.mjs` | 18.5 MB | 实测 |
| `dom-worker.mjs` | 13.0 MB | 实测 |
| `web-dist` | 8.8 MB | 实测 |
| 托盘程序 | 1–70 MB | 取决于候选（见 1.2） |
| 合计 | **≈150–220 MB** | 只有选 Rust/Go 小托盘时才明显小于 A |
| 压缩后 | ≈40–60 MB | node.exe 压缩比约 2.7×（推断） |

要点：**纯 node 并不「瘦」**。省掉的是 Electron 的图形栈（约 100 MB），但 node.exe 本身 87 MB，再叠加同样的服务端 payload；只有配 Rust/Go 托盘时 portable 才有约 30 MB 的优势，而这个优势要拿「外壳重写」来换。

### 2.4 路线 C 的体积

- 同 exe 双入口：**0 额外体积**，安装器只多两个快捷方式与卸载信息。
- 精简包 + 桌面端一起装：总量与 A 相同（同一份字节），但用户**只下载一次**，且安装器可以用更好的压缩（NSIS/7z 与 portable 同量级）。

---

## 3. 安装与使用门槛

| 问题 | A：Electron 壳 | B：node + 托盘 | C：随桌面端 / 同 exe |
|---|---|---|---|
| 需要装 node 吗 | 不需要（Electron 自带） | **需要**（自带 node.exe 或要求系统安装） | 不需要 |
| 单文件 | portable 是单文件（自解压到 `%TEMP%`）；zip 是目录 | 可打单文件（自解压）；否则是目录 + node.exe | 安装目录（安装器生成），桌面只有快捷方式 |
| 首次运行要设端口/数据目录吗 | **不用**：默认 3000，首启自动弹服务设置（已验证） | 需要托盘程序提供设置入口；服务未起时也要能改（现有 `server-settings.html` 依赖 Electron `file://` + preload，需重写） | 不用，同 A |
| 开机自启 | 有，托盘勾选，默认关 | 托盘程序注册 Run，node 由托盘拉起 | 同 A；两个 productName 的 Run 值互不覆盖 |
| 无登录启动（真服务） | 不支持（Run 键要登录） | 可上 Windows 服务，但服务进程无法弹托盘，需拆两套 | 同 A |
| 卸载是否干净 | 绿色：删目录；`%APPDATA%\YueDu-Server` 数据会留下 | 删目录 + 清 Run；数据留在 `%APPDATA%` | 安装器可清快捷方式/注册项/自启；数据仍默认保留（需勾选） |
| 升级方式 | 下载新 portable/zip 覆盖 | 换 node 目录 + 托盘程序，需自己写升级器 | 安装器覆盖升级（可保留用户数据） |

---

## 4. SAC（智能应用控制）与签名（关键）

### 4.1 先把事实摆清（已验证）

1. **`electron.exe` 自己就是未签名的**（`NotSigned`，2026-11-24 实测，Electron 35.7.5）。
2. `YueDu.exe` / `YueDu-Server.exe` 与它**逐字节相同**（SHA256 一致，878 轮次记录），因此也**未签名**。
3. 本机 SAC 处于 **enforce**（`VerifiedAndReputablePolicyState=1`），Defender 实时防护开启。
4. 仓库历史记录明确写过：**portable 每版新 hash 仍会被智能应用控制/Defender 拦截；zip 是当前可用形态**（B1、876、878）。
5. 官方 `node.exe`（22.22.2）**有有效签名**，签发者 OpenJS Foundation。
6. 本机未安装 .NET Desktop Runtime；WebView2 已安装。

### 4.2 需要纠正一个前提

「现有 exe 不被拦，是因为与官方 electron.exe 逐字节一致」——**这个因果关系不成立**：

- SAC / SmartScreen 判定的是**签名与云端信誉**（ISG、文件 hash 的声誉），不是「这个文件是否与某个知名文件字节相同」。字节一致最多意味着「没有引入新代码」，但也意味着**没有引入任何签名**。
- 而且事实是 `electron.exe` 本身未签名；如果「一致就可信」，portable 就不该被拦——但仓库记录它确实被拦。
- 更可能的解释（**推断**）：zip 解压出的文件与 portable 自解压到 `%TEMP%` 的文件在 **Mark-of-the-Web / 路径 / 首次执行时机** 上不同，SAC/Defender 的云端判定结果因此不同；另外用户看到的提示也可能来自 SmartScreen（按 hash 判新文件）而非 SAC。两者名称常被混用，需要真机逐项复现才能定性。

### 4.3 三档结论

| 路线 / 候选 | 结论档位 | 说明 |
|---|---|---|
| A：现有 `YueDu-Server.exe` | **已验证**：未签名；portable 有拦截史，zip 可用 | 与现状 PC 端完全同源，风险不新增 |
| A：加 OV/EV 签名后 | **推断**：可根治 SAC/SmartScreen | B1 的结论；EV 信誉建立更快 |
| B：`.NET / Rust / Tauri / Go` 托盘 | **风险** | 全新未签名 PE，本机 SAC enforce 下**不会比现状更好**，云信誉从零开始；托盘越小众越容易被拦 |
| B：纯 node 主进程（官方 node.exe） | **推断（偏正面）**：主进程已签名，可信度高于现状 | 但托盘是第二个进程：`.node` 插件或小 exe **未签名**，SAC 对 DLL/插件的处理无法从文档确认 ⇒ 仍属**风险** |
| B：要求用户装 .NET Desktop Runtime | **风险** | 运行时安装包本身也可能被拦；且本机未装，等于新增一步安装 |
| C：同 exe 双入口 | **已验证**：与 A 字节相同，风险不新增 | 安装器（NSIS）本身未签名 ⇒ **风险**：安装器可能先被拦 |
| 任何路线 + 代码签名 | **推断**：唯一与形态无关的根治 | 需要证书、身份核验、持续续期（B1 已列出成本） |

### 4.4 由此得到的判断

- 如果你的机器/用户机器上 **SAC 是 enforce**，那么「换壳」不能解决拦截，**只有签名能**。
- 反过来，如果 SAC 是 off/evaluation，三条路线在安全上差别不大；此时应按体积、维护、体验来选。
- **纯 node 路线在安全上唯一的实质优势**是主进程用了已签名的 `node.exe`；但托盘必须另找二进制，优势会被抵消一半，且 `node.exe` 87 MB 让体积优势也不成立。

---

## 5. 进程与生命周期

| 项目 | A / C（Electron 壳） | B（node + 独立托盘） |
|---|---|---|
| 进程结构 | 壳 = 1 个 Electron 进程；子进程 `server-bundle` + `batch-child` + `dom-worker`（`ELECTRON_RUN_AS_NODE`） | 托盘 = 1 个新进程；node = 1 个进程；同样再拉 `batch-child` / `dom-worker` |
| 子进程树清理 | `taskkill /pid <pid> /T /F`（已验证，`main.js` 1907–1913），随后释放壳锁、销毁托盘 | 需自己实现；`child.kill()` 在 Windows 只杀直接子进程，仍要 `taskkill /T` |
| 单实例 | Electron `requestSingleInstanceLock`（按 exe/userData）+ 数据目录 `.yuedu-shell.lock.json`（pid 判活） | 无框架提供，需要命名 Mutex / 文件锁；数据目录锁逻辑可参考但要重写 |
| 端口占用 | `env PORT` > 偏好（≥1024）> 形态默认；占用时查 `/api/system/identity`：同目录复用、异目录明确拒绝（已验证） | 服务端本身行为不变（identity 端点可用）；但「拒绝并退出」这一层壳逻辑要重写 |
| 无登录启动 | 不支持（Run 键） | 若用 Windows 服务可支持，但托盘无法在 session 0 显示，需要拆「服务 + 托盘」两套，复杂度上升 |
| 崩溃自愈 | 5 次上限、稳定 60 s 清零、超限托盘气泡、手动「重启服务」救回（已验证） | 必须重写同等逻辑（否则 node 崩了就永久离线） |
| 退出 flush | `before-quit` 里 flush（2 s 超时）→ 杀树 → 释放锁 | 无 `before-quit` 钩子；只能显式调用已有 `/api/system/shutdown`（服务端已具备），或靠服务端自身的退出钩子 |
| 托盘与设置窗 | 同一进程，IPC 直连，服务没起来也能改端口/目录 | 设置窗要另做：Tauri/WebView2 重写，或单独起一个静态页服务（形成第二套 HTTP 生命周期） |
| portable 特殊行为 | 每次解压到随机 `%TEMP%`，exe 路径每次不同 | 同样要处理「托盘程序自身路径不稳定」与自启指向 |

---

## 6. 维护成本

| 成本项 | A / C | B |
|---|---|---|
| 代码套数 | **1 套**：`main.js`（约 3.4 k 行）+ `desktop-lib.js`（约 1.05 k 行）+ 93 条测试 | 服务端 1 套 + 外壳 1 套（新语言/新工具链） |
| 托盘菜单写几遍 | 1 遍（`trayMenuSpec` 纯函数，已被测试锁定） | 1 遍（新实现），且与 A 并存期 = 2 遍 |
| 设置界面 | 1 份 `server-settings.html`（`file://` + preload IPC） | 需重写（WebView2/Tauri）或退化成「浏览器打开本机页面」 |
| 自启键 | 1 处（两个 productName 各一条 Run 值） | 1 处（托盘程序），但与 A 的键名/路径不同，跨形态会各写各的 |
| 跨形态漂移点 | 两份打包清单（已有测试防漂移） | 端口默认值、数据目录、锁文件、菜单文案、退出时机、watchdog 参数，全部有两份实现 |
| 打包矩阵 | 2 个 electron-builder 配置（已验证可用） | Electron 包 + node 包 + 托盘包（3 套产物，可能还要签名 3 次） |
| 测试 | 93 条（含打包清单锁、菜单顺序、端口/锁） | 服务端测试可复用；外壳测试要新建 |

---

## 7. 升级路径与回退

| 方向 | 代价 | 说明 |
|---|---|---|
| A → C（推荐方向） | **小** | 加 NSIS target + 两个快捷方式 + 卸载清理；服务壳代码零改动。回退 = 继续发 portable/zip |
| A → B | **大** | 外壳全部重写；数据目录随环境变化（`%APPDATA%\YueDu-Server` → 新程序自己的目录），不迁移就会表现为「书架空了」；两种形态并存期需要双份维护 |
| B → A（回退） | 中 | 代码还在，但用户数据需要再迁移一次；升级器/自启键也要回退 |
| 任何方向 + 签名 | 独立任务 | 不改变形态，但对 SAC 是唯一根治；建议与形态决策解耦、单独排期 |

补充：因为 A 与 C 的 exe 字节相同，**从 A 切到 C 不需要改任何运行时代码**；反过来，如果将来真要走 B，也可以保留 C 的安装器作为「稳定形态」，B 只作为实验分支分发，风险可控。

---

## 8. 结论与建议

### 推荐：路线 C（随桌面端安装 / 同一 exe 带 `--server-only`）

理由（全部有实测支撑）：

1. 与现状 A **共用同一份字节相同的 exe**，体积与安全完全等价，不引入任何新的未知 PE。
2. 用户只下载一次；「阅读」和「服务端」两个入口在安装器里一次说清，符合「装完就能用」。
3. 服务壳的托盘、设置、自启、双锁、watchdog、flush **一行都不用改**，测试仍然有效。
4. 回退成本最低：C 出问题就继续发 portable/zip（A 形态）。

**落地状态（2026-11-25，第二次修订：只发 zip）**

用户决定：之后版本**只发布 zip**，portable 不再作为发布形态；`setup.exe` 是全新未签名的 hash，
SAC 大概率照样拦，装进 zip 里也一样 ⇒ **安装器只保留方案描述，不落地**。

已落地：

- `build.win.target` = `["zip"]`（`portable` / `nsis` 都移除；`dist` 只出 zip）。
- 绿色 zip **首次运行自建两个桌面快捷方式**：`悦读.lnk` → `YueDu.exe`；`悦读服务.lnk` →
  `YueDu.exe --server-only`（图标用 `resources/icon-server.ico`，由 `extraResources` 随包）。
  纯计划在 `desktop-lib.planGreenShortcuts`，写 `.lnk` 在 `main.js` 的 `ensureGreenShortcuts`；
  只建一次（偏好 `shortcutsCreated` 落盘），用户删掉后不会每次启动又冒出来。
- 安装器（NSIS）：`installer.nsh` 与 `nsis` 配置随 target 一起移除 ——
  **评估后不做（原因：SAC 会拦）**；方案仍留在本文（1.3 节 / 第 8 节），若将来完成代码签名可再评估。

安装器为什么降级（2026-11-25 实测，属于环境限制，不是配置问题）：

- electron-builder 生成 NSIS 安装器时，必须**执行自己刚生成的未签名 stub**（`BUILD_UNINSTALLER`）
  来导出卸载器（`app-builder-lib/out/targets/nsis/NsisTarget.js` → `WineVmManager.exec`）。本机
  SAC enforce（`VerifiedAndReputablePolicyState=1`）直接拦下这步 ⇒ `spawn UNKNOWN`；
  产物目录里只留下一个 213 KB 的 `YueDu-Setup-0.1.0-x64.exe`（那是 stub，不是安装器）。
- 直接执行该 stub，报错原文：**「An Application Control policy has blocked this file」**。
  ⇒ 未签名安装器在 SAC enforce 机器上**既不能构建、也不能运行**；`nsis` 选项里没有跳过卸载器生成的开关。
- 用户被拦时怎么办：① 换一台 SAC 为 off/evaluation 的机器解压 zip 使用；② 解压后直接双击
  `YueDu.exe`（若出现 SmartScreen，点「更多信息 → 仍要运行」）；③ 要长期无条件可用，
  只有代码签名（OV/EV）能根治，见 `shelved-items-schedule-2026-11-24.md` 的 B1。

**产物形态与 SAC（本轮实测，发给用户前先看这张表）**：

| 产物 | 大小（本轮） | 给谁 | SAC enforce 机器 | 非 SAC 机器 |
|---|---:|---|---|---|
| `YueDu-0.1.0-win.zip` | 117,668,717 B | **唯一发布形态：普通用户下载这个** | 被拦（内含未签名 `YueDu.exe`） | 可用；解压即用，首次运行自建两个快捷方式 |
| `YueDu 0.1.0.exe`（portable） | 74,629,770 B | 不再发布 | 被拦（有拦截史） | 可用（每版新 hash 仍会被 SmartScreen 重点关注） |
| `YueDu-Setup-*.exe`（NSIS） | —（不再产出） | 仅方案描述 | 会被拦（安装器本身未签名） | — |
| `YueDu-Server-*.exe` / `.zip` | 74,631,323 / 117,653,197 B | 旧形态，不再发布（入口已并入「悦读服务」快捷方式） | 同上 | 同上 |

一句话：**SAC enforce 的机器上，任何形态都过不了，唯一根治是代码签名**；没有 SAC 的机器上，
zip 是唯一需要分发的产物 —— 解压即用，第一次启动就把「悦读」「悦读服务」两个入口放上桌面。

实施注意（都是增量，不影响本次分析结论）：

- 需要新增 NSIS/MSI target；安装器**本身未签名**，SAC enforce 机器上仍可能被拦 → 与签名任务绑定推进。
- 两个快捷方式用不同 icon/名称（阅读 / 悦读服务），目标分别是 `YueDu.exe` 与 `YueDu.exe --server-only`。
- 卸载时清理两个快捷方式与自启项；用户数据默认保留，提供「同时删除数据」勾选。
- 绿色版（zip）继续提供，作为免安装/受限环境的备选。

### 备选：路线 A（现状，保持为绿色免安装形态）

如果用户群以「解压即用、不装东西」为主，A 已经够用；C 只是分发层增强。A 的已知问题（portable 拦截、两个 74 MB 包）属于签名与分发问题，不必为此换架构。

### 不建议：路线 B 作为首发形态

- 省不下体积：`node.exe` 87.1 MB + 同样的服务端 payload，只有配 Rust/Go 小托盘时 portable 才可能到 40–55 MB。
- 托盘、设置窗、自启、单实例、自愈、退出 flush 全部要重写并长期双份维护。
- 安全上没有净收益：托盘二进制仍是全新未签名 PE；纯 node 的签名优势被第二个进程抵消。
- 迁移代价最大（数据目录、自启键、快捷方式全变），回退也最麻烦。

**若确有必要**（例如将来要彻底摆脱 Electron 体积），建议顺序是：先用 Go/Rust 写一个**只负责托盘 + 拉起 node** 的最小外壳，在 SAC enforce 的真机上做一轮「未签名能否启动」的实测，再决定是否投入；否则优先把预算放在代码签名上。

### 如果最看重「装完就能用、少踩安全拦截」

**选 C，并把代码签名（OV/EV）作为并行的必做项。** 原因：

- 三条路线里，A/C 用的是当前**唯一被验证过可分发（zip）**的二进制，行为边界已知；B 引入的是全新的、未签名的、无云信誉的二进制。
- 但 A/C 的 portable 与安装器都有被 SAC 拦的历史/风险，**只有签名能根治**（B1 已给出成本与验收标准）。
- C 把入口收敛到一个安装包，减少「用户不知道装哪个」的困惑，是「装完就能用」最直接的改善。

---

## 附录 A：本轮用到的实测命令

```powershell
# 体积
Get-ChildItem apps\desktop\release-server | Select-Object Name,Length
Get-ChildItem apps\desktop\release-server\win-unpacked -Recurse -File | Measure-Object Length -Sum

# 签名
Get-AuthenticodeSignature apps\desktop\release-server\win-unpacked\YueDu-Server.exe
Get-AuthenticodeSignature node_modules\.pnpm\electron@35.7.5_supports-color@7.2.0\node_modules\electron\dist\electron.exe
Get-AuthenticodeSignature C:\Users\SATAN\.workbuddy\binaries\node\versions\22.22.2-6\node.exe

# SAC / 运行时
(Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -Name VerifiedAndReputablePolicyState).VerifiedAndReputablePolicyState
Get-MpComputerStatus | Select-Object RealTimeProtectionEnabled,AntivirusEnabled
dotnet --list-runtimes
```

## 附录 B：证据位置

- 字节一致 + 体积：[docs/rounds/2026-11-24-02-daily-close-878.md](../../docs/rounds/2026-11-24-02-daily-close-878.md) 第 3–4 节
- portable 拦截与签名成本：[docs/ref/shelved-items-schedule-2026-11-24.md](shelved-items-schedule-2026-11-24.md) B1
- 壳的现有实现与取舍：[docs/ref/server-tray-and-single-mode-2026-11-17.md](server-tray-and-single-mode-2026-11-17.md) 第二节
- 打包目标与 files 一致性（历史）：[tests/packaging-files.test.mjs](../../apps/desktop/tests/packaging-files.test.mjs)（服务端 target 的用例已于 2026-11-27 删除）
- 生命周期实现：[apps/desktop/main.js](../../apps/desktop/main.js)（1805、1849–1870、1907–1913、1944–1974）、[apps/desktop/desktop-lib.js](../../apps/desktop/desktop-lib.js)（`defaultPortForMode`、`shellLockPath`）
