# `#868` 重启入口 / cmd 乱码 / 弹窗：0 注册源 · 42 被吞 · 控制台 CP 自愈

> 用户 2026-11-08 反馈：桌面弹出多个 `cmd` 窗，均报 `0x80070002`（目标是 `tmp\real-loop.bat` /
> `wt-marker.ps1`）；且「服务被重启后 cmd 日志乱码」。本轮按 **注册源 → 重启点 → 代码页 → 修/验**
> 推进。**未重启 `:3000`、未禁用任何服务/策略、未删任何系统项。**

## 1. 结论先行

| # | 问题 | 结论 | 证据 |
|-|-|-|-|
| 1 | 注册源 | **0 处**（计划任务 192 个逐条匹配 0 命中；Run/RunOnce/Startup/WMI/服务/进程全 0） | §2 |
| 2 | 谁在重启 | 当前 `:3000` 由**会话临时脚本** `tmp\restart-815.ps1` 拉起，不是 bat / 不是 shell watchdog | §3 |
| 3 | 乱码断点 | **控制台属性**：新 conhost 默认 **936**；运行中 server = **936**，bat 窗 = **65001** | §4 |
| 4 | 顺带修的真 bug | `run-node-cpu.ps1` 把「请重启」的 **42 报成 1** ⇒ bat 的重启循环永远接不到 | §5 |
| 5 | 修复 | ① ps1 改 .NET `ProcessStartInfo`（退出码精确）② 服务端启动自愈 `chcp 65001` | §5 |
| 6 | 验证 | 全新控制台两次迭代都 65001；隔离端口 `3101` 的 e2e 实例 65001，验完已清理 | §6 |

## 2. 注册源复查（2026-11-08 20:5x 实测）

| 来源 | 口径 | 结果 |
|-|-|-|
| 计划任务 | `Get-ScheduledTask` 共 **192 个**，逐条遍历 Actions 的 `real-loop\|wt-marker\|yuedu_PC\|tmp\\` | **0 命中** |
| 注册表自启 | `HKCU/HKLM …\Run`、`RunOnce`、`WOW6432Node\Run`、`Policies\Explorer\Run` | **0 命中** |
| Startup 目录 | 用户 + 公共 | **0 文件** |
| WMI 永久订阅 | `root\subscription` 的 `__EventFilter`/`CommandLineEventConsumer`/`Binding` | 只有系统自带 `SCM Event Log Filter`，无命令行/脚本消费者 |
| 服务 | `Win32_Service` 名称或 `PathName` 含 `yuedu_PC` | **0 个** |
| 进程 | `Win32_Process` 含 `real-loop\|wt-marker` | **0** |
| 目标文件 | `tmp\real-loop.bat`、`tmp\wt-marker.ps1` | 均**不存在** |

- **无可禁用任务、无任务 XML 可备份**（没有需要复原的对象）。
- 弹窗机制与 `#830` 一致：`wt.exe` 是 **0 字节 ReparsePoint**，每次调用失败各弹一窗；
  「多个窗口」= 一次批量调用的次数，不是定时器。当前 `WindowsTerminal.exe`(4672)/`OpenConsole.exe`(28236)
  是 20:22:32 由 `svchost`（默认终端接管的 COM `-Embedding`）拉起，与 `tmp\` 脚本无关。
- **残余风险**：任何会话再调 `wt.exe` 仍会弹；本会话不使用 `wt.exe`。

## 3. 谁在重启

官方三档（此前已查明，未变）：

| 档 | 触发 | 落点 |
|-|-|-|
| bat 档 | `/api/system/restart` 且 `YUEDU_RESTART_BY_SHELL=1` → `process.exit(42)` | `start-server.bat` 的 `goto :run`（同控制台） |
| 壳档 | 服务受 Electron 管理 → 退出 0 | `main.js` 的 `serverProc.on('exit')` 3s 后重拉（stdio→`server.log`） |
| 裸 node 档 | 非托管 → detached 重生 | stdio→`data/server-restart.log`，`windowsHide` |

**本次实况（关键）**：

- 运行中的 `:3000` 是 **pid 19964**，创建于 **19:45:16**，父进程 **9480 已退出**；
  输出落 `tmp\srv-815.out.log` / `tmp\srv-815.err.log`（后者 20:49 仍在写）。
  进程树 + 重定向方式与 `tmp\restart-815.ps1`（另一会话的临时重启脚本）一致。
- 20:22:31 双击的 `start-server.bat`（cmd 8564，宿主是 Windows Terminal）因 **3000 被占**
  停在提示处，**没有启动服务**。
- ⇒ 「偶发重启」既不是计划任务，也不是壳层 watchdog，而是**会话内临时脚本**。

## 4. 编码链路实测（每一层都量了数值）

| 层 | 实测值 |
|-|-|
| 全新隐藏控制台（未 `chcp`） | **936** |
| `start-server.bat` 的 cmd（pid 8564） | **65001** |
| 运行中 server（pid 19964） | **936** |
| `run-node-cpu.ps1` | `[cpu] console-cp=65001->65001` |
| server 输出重定向（`srv-815.*.log`） | 不经过 conhost，无需 CP |

断点判定：`log-sink` 往 fd 1/2 **裸写 UTF-8 字节**，conhost 按**当前控制台代码页**解码；
代码页是**控制台属性**，谁新建这个控制台就得由谁设。bat + ps1 都设了（`#830`），
**外部入口新建的控制台没设** ⇒ 936 ⇒ `[yuedu] 渲染层：L2:无头` 被按 GBK 读成 `娓叉煋灞傦細L2:鏃犲ご`。

## 5. 两个修复

1. **`scripts/run-node-cpu.ps1`：退出码被吞（真 bug）**
   - 实测：`Start-Process -NoNewWindow -PassThru` + `WaitForExit()` 后 `.ExitCode` 为 `$null`
     （先摸 `.Handle` 也不稳定）⇒ `42` 被兜底成 `1`，`if errorlevel 42` 永不成立，bat 重启循环是**死的**。
   - 改法：`System.Diagnostics.ProcessStartInfo`（`UseShellExecute=false` 仍与父进程共用本控制台），
     `.ExitCode` 实测恒为真实值。
   - **顺带教训**：`.ps1` 必须保持纯 ASCII —— 第一版写了中文注释，Windows PowerShell 5.1 按 ANSI 读脚本，
     注释行把下一行吃掉，报 `The property 'FileName' cannot be found`。
2. **`apps/server/src/index.ts`：启动自愈（唯一能做到「任意入口」的办法）**
   - `assertUtf8Console()`：仅 Windows 且 `stdout/stderr.isTTY` 时执行 `chcp.com 65001`；
     输出已重定向则跳过；`windowsHide` 必须 **false**（否则 `CREATE_NO_WINDOW` 给 chcp 一个空控制台，白跑）。
   - 不引第三方库，只用系统 `chcp.com`（与启动脚本同一手段）。已重打 bundle（**未重启 3000**）。

## 6. 验证（自证数字）

探针 A（全新控制台 → bat 式 `:run` 循环 → 首次 `exit 42`）：

```
[probe] fresh console snapshot follows
活动代码页: 936                      ← 新控制台默认
Active code page: 65001
[cpu] console-cp=65001->65001
[yuedu] 渲染层：L2:无头（编码探针）
[probe] iteration-rc=42
Active code page: 65001              ← 重启后同一个窗
[cpu] console-cp=65001->65001
[yuedu] 渲染层：L2:无头（编码探针）   ← 同一行中文，两次都正确
[probe] iteration-rc=0
```

探针 B：ps1 直接跑 `process.exit(42)` —— 修复前 `PS-LASTEXITCODE=1`，修复后 **42**。

探针 C：新 bundle 起在 **:3101**（独立 `tmp\cp-e2e` 数据目录、全新隐藏控制台）：
`attached=True outputCP=65001 inputCP=65001`；`taskkill /T /F` 后 `:3101` 监听数 **0**，临时目录已删。

观察（90s，10 次采样）：新增 `cmd` 仅 **1 个**，且是本轮自己的 `pnpm check:docs`
（`cmd /d /s /c node scripts/docs-size.mjs`）；**无** `real-loop` / `wt` / `0x80070002` 窗口。

## 7. 边界（做不到的部分）

- **管不到别的会话直接起新控制台**（脚本不在仓库里）⇒ 选择服务端自愈，而不是继续往 bat 加分支。
- 正在跑的 `:3000`（pid 19964）仍是**旧 bundle + CP 936**；按要求未重启，下次启动/重启才用新 bundle。
- `wt.exe` 别名仍损坏；再调用仍会弹 `0x80070002`，与注册源无关，也非本仓可修。
