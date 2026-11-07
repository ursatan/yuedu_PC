# `#830` 桌面弹多个 cmd 窗口报 0x80070002 + 重启后中文日志乱码

> 用户 2026-11-07 两个现场：①桌面连续弹出多个 cmd 窗口，每个都写
> `[出现错误 2147942402 (0x80070002) (启动"new-window cmd.exe /c F:\yuedu_PC\tmp\real-loop.bat"时)] 系统找不到指定的文件。`
> （同样形态还有 `wt-marker.ps1`）；②从 `start-server.bat` 首启不乱码，**重启后**同窗口日志变 GBK 乱码。
> 编号说明：`--next` 返回 `#830`（`#829` 已被分页上一章占用）。
>
> **责任如实说明**：①里的两个文件是本会话（AI 助手）做编码探针时建的，弹窗是**我自己**调用
> `wt.exe new-window` 失败造成的，不是项目脚本、也不是常驻注册项。②是真实缺陷，本轮已修。

## 1. 结论先行

| 问题 | 结论 | 证据 |
|-|-|-|
| 谁在注册这些任务？ | **没有人**。六类注册源全量查完 **0 处**指向 `yuedu_PC` / `tmp\real-loop.bat` / `wt-marker.ps1` | §2 |
| 弹窗谁拉起的？ | **本会话的 `wt.exe new-window ...` 探针**，每次失败弹一个窗口；错误文本里的目标命令正是探针的命令行 | §3 |
| 是否与「偶发重启」同源？ | **不。** 重启只有三档（§4），都有明确触发点；没有任何外部注册项在重复拉起 | §4 |
| 乱码断在哪层？ | 日志 worker 裸写 **UTF-8 字节到 fd1/2**（`log-sink.ts`），conhost 用**控制台代码页**解码；重启迭代若落到新控制台/被重置的宿主，CP 回 936 | §5 |
| 修法 | ①`run-node-cpu.ps1` 在 `Start-Process node` **之前** `SetConsoleOutputCP/SetConsoleCP(65001)`；②`start-server.bat :run` **每轮**再 `chcp 65001` | §6 |

## 2. 注册源全量排查（一次查完，不是只查一处）

| 来源 | 命令 | 结果 |
|-|-|-|
| 计划任务 | `Get-ScheduledTask`（192 个，按 Actions 匹配 `yuedu|real-loop|wt-marker|yuedu_PC|tmp\`） | **0 命中**。最近创建（>2026-10-01）的 14 个全是 Windows 内置（NGEN/Maps/WinSAT/Subscription…） |
| 注册表自启 | `HKCU/HKLM …\Run`、`RunOnce`、`WOW6432Node\Run`、`Policies\Explorer\Run` | 只有 OneDrive/Edge/Quark/WorkBuddy/豆包/千问/Realtek/Intel，**无 yuedu** |
| Startup 目录 | 用户 + 公共 `Startup` | 只有 `desktop.ini`（两者都是 174 B） |
| StartupApproved | `…\Explorer\StartupApproved\Run` | 3 项（OneDrive/Edge/Quark），无异常项 |
| WMI 永久订阅 | `root\subscription` 的 `__EventFilter` / `CommandLineEventConsumer` / `ActiveScriptEventConsumer` / `__FilterToConsumerBinding` | 只有系统自带的 `SCM Event Log Filter → NTEventLogEventConsumer`；**无命令行消费者、无脚本消费者** |
| 服务 | `Win32_Service` 名称/路径匹配 `yuedu` | **0 个**（因此 `sc qfailure` 没有作用对象） |
| 快捷方式 | Start Menu / QuickLaunch / 两个 Desktop + 全仓 `*.lnk` | **0** 指向 `yuedu_PC` 或 tmp 探针 |
| 残留进程 | `Win32_Process` 命令行匹配 `real-loop\.bat|wt-marker\.ps1` | **0**（只有查询命令自身） |

⇒ 「多个窗口、同一错误」不是持久化项在重复触发；每次窗口对应一次失败的手工启动。

## 3. 弹窗的直接原因（与我自己的操作对齐）

- 两个被点名的文件都是本会话 **08:20:34**（`tmp/real-loop.bat`）/ **08:26:04**（`tmp/wt-marker.ps1`）创建的探针。
- `C:\Users\SATAN\AppData\Local\Microsoft\WindowsApps\wt.exe` 是 **0 字节 ReparsePoint**
  （Windows Terminal AppExecutionAlias，包 `Microsoft.WindowsTerminal_1.24.12741.0` 状态 `Ok`）。
  在当前 Agent 的进程上下文里，这个别名解析失败 ⇒ 启动即 `0x80070002`，系统为每次调用弹一个控制台窗口显示该错误。
- 错误文本引用的 `new-window cmd.exe /c F:\yuedu_PC\tmp\real-loop.bat` 正是我当时的 `wt` 参数
  ⇒ 窗口条数 = 我调用 `wt.exe` 的次数（两个探针各若干次）。
- **已止损**：后续编码验证改走 `detached + windowsHide` 的**隐藏**新控制台（`tmp/spawn-verify.mjs` /
  `tmp/spawn-nocp.mjs`），同样能复现/对照控制台代码页，且**全程不弹窗**。
- 用户侧无需任何系统改动：没有计划任务要禁用、没有 XML 要备份、没有注册表项要删。

## 4. 谁在重启（三档，逐条给出触发点）

| 档 | 条件 | 触发点 | 有无控制台 |
|-|-|-|-|
| Electron 托管 | `YUEDU_MANAGED_BY_SHELL=1` | [main.js](file:///f:/yuedu_PC/apps/desktop/main.js)：`serverProc.on('exit')` 3s 后重启 | 无（`windowsHide`） |
| bat 托管 | `YUEDU_RESTART_BY_SHELL=1` | [index.ts](file:///f:/yuedu_PC/apps/server/src/index.ts#L2987-L2988)：`process.exit(42)` ⇒ [start-server.bat](file:///f:/yuedu_PC/start-server.bat#L176) `goto :run`（同窗口） | 有（用户这个窗口） |
| 裸 node | 两者都未设 | [index.ts](file:///f:/yuedu_PC/apps/server/src/index.ts#L2942-L2959)：`spawn(detached, windowsHide)`，日志写 `data/server-restart.log` | 无 |

`data/server-restart.log` 最近写入仍是 10/4 ⇒ 近期没走第三档；用户看到的乱码窗口 = 第二档（同窗口 `:run`）。
注：`process.exit(42)` 不保证 log-sink 的异步文件流已 flush，所以 `server.log` 里 grep 不到那行退出日志，不能据此否定第二档。

## 5. 乱码链路（为什么「首启正常、重启乱码」）

1. `start-server.bat` 行 6 `chcp 65001` ⇒ 首启窗口 CP=65001，日志正常（用户观测一致）。
2. `chcp` 改的是**控制台属性**（`SetConsoleOutputCP`），不是环境变量；新控制台默认是系统 OEM **936**。
3. 重启迭代由 `powershell -File scripts\run-node-cpu.ps1` 执行，node 由它 `Start-Process -NoNewWindow` 拉起。
   当这一轮落在**新建/被重置的控制台**上时，CP=936 ⇒ `log-sink.ts` 的 `fs.writeSync(1, utf8Bytes)`
   被 conhost 按 GBK 解码 ⇒ `渲染层：` → `娓叉煋灞傦細`。
4. 修复必须落在**启动 node 之前**（而不是只靠 bat 开头那句），并让每一轮都重新断言。

## 6. 改法（两处，均不改文案、不引第三方库）

- [run-node-cpu.ps1](file:///f:/yuedu_PC/scripts/run-node-cpu.ps1#L101-L118)：`Add-Type` 的 C# 里加
  `GetConsoleOutputCP`/`SetConsoleOutputCP`/`SetConsoleCP` 与 `ForceUtf8Console()`（无控制台返回 `no-console`）。
- [run-node-cpu.ps1](file:///f:/yuedu_PC/scripts/run-node-cpu.ps1#L139-L144)：`Add-Type` 之后、`$argv` 之前调用，
  并打印 ASCII 行 `[cpu] console-cp=<before>-><after>`（首启与每次重启都可自证）。
- [start-server.bat](file:///f:/yuedu_PC/start-server.bat#L157-L162)：`:run` 内**每轮** `chcp 65001 >nul`（双保险）。

## 7. 实测（同一套隐藏新控制台 harness 做对照）

| 路径 | node 自己读到的控制台 CP | node 裸写的同一条中文 |
|-|-|-|
| 旧行为（`tmp/nocp.ps1`：只 `Start-Process node`，不设 CP） | **936** | `[cp-node] pid=7372 cp=…936 isTTY=true 中文测试`（该行在 GBK 控制台下就是乱码形态） |
| 修复后（真实 `scripts\run-node-cpu.ps1`，连跑 2 轮） | **65001**（两轮一致） | `[cp-node] pid=7272 cp=Active code page: 65001 isTTY=true 中文测试`、`pid=11804` 同 |

- 读数方式：node 用 `execFileSync('chcp.com')` 读**本进程所挂控制台**的 CP（与控制台输出重定向无关），
  再用 `fs.writeSync(1, …)` 裸写——与 `log-sink.ts` 完全同一机制。
- 坑：`[cpu] console-cp=` 这行在**重定向日志**里抓不到（`Write-Host` 走控制台设备、不经 fd1）；
  真实窗口里可见。所以自证采用 node 自己的那行（更强：它就是被解码的字节源）。
- 本轮未动的边界：`apps/web/**`、`ReaderOverlay.vue` 未碰；用户 :3000 实例**未重启、未占端口**；bundle 未重打（本轮不改 server 代码）。
- 生效时间：`.ps1` 在**下一次重启迭代**即生效；bat 那句在**下一次 `goto :run`** 生效。无需我主动重启。

## 8. 清理

删除本会话 08:00~08:40 建的 39 个探针（含 `tmp/real-loop.bat`、`tmp/wt-marker.ps1`、两个 spawn 脚本、
cp 读数脚本、LF/CRLF 对照等）。`tmp/` 里其它日期/其它会话的探针未动。

## 9. 门禁与提交

| 项 | 结果 |
|-|-|
| `pnpm check:docs` | ✅ 0 超标 |
| 语法面 | 只改 `.bat` / `.ps1`，无 typecheck 参与 |
| 提交 | 代码一条、docs 一条（不 push / 不 amend / 不用 `git add -A`） |
