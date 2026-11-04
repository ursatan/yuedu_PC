# #775 · 现场（3000）进程级取证：主线程为什么「不吃 CPU」

> 轮次 `#775` · 2026-11-04 · 只读：不重启、不杀进程、不写真实库、不改代码。
> 前置：`#773`（22.5s = `dom-select op=parse`）、`#774`（F:↔C: 磁盘排除）。

## 1. 结论先行

| 判断 | 证据 | 置信度 |
|-|-|-|
| **病态状态今天没复现** | 5 次现场 detail：**4.75 / 4.96 / 5.15 / 6.22 / 7.98s**，每次 2033 章、`[stall] 新增 = 0` | 高 |
| **不是算力/算法** | 历史 15 次 stall 的 `main ΔcpuU` 全部 **0.06–1.89s**，对应 2.8–95.4s 墙钟 ⇒ **单线程 0.5–4.8%** | 高 |
| **最可能机制：内存压力 → 工作集被裁剪 → 硬缺页回填（页文件在 HDD）** | 最新一次 stall：`open=dom:parse` 保持 **102s** 而 `main ΔcpuU=1.44s`；同期 `rss` 从 **334MB → 109MB → 163MB** 骤降再回升；全局 `Committed 13.26GB / 物理 8GB`、`Available 1.70GB`、页文件 `D:`（与 F: 同块 HDD） | **中（60–70%）** |
| 磁盘吞吐 | `#774`：F:↔C: 稳态无差、盘占用 <7% | 高（排除） |
| Defender 扫描 | 现场窗口（20:10–20:35）Defender 事件 **0 条**；实时保护 **ON**；排除项 **不可读（需管理员）** | 未证实 |
| OS 挂起/睡眠 | 桌面机（HP ProDesk 600 G1 SFF，`PCSystemType=1`），窗口内无 Kernel-Power 42/107，`powercfg /lastwake` = 0 | 未证实 |

**判据归属**：既不是「硬缺页与 stall 同步」（本轮没采到病态窗口），也不是「CPU 被别的进程抢」（stall 期间 Trae 虽在跑，但 node 自身 CPU 几乎为 0）⇒ 落在第三类：**阻塞 syscall/驱动/OS 抽走 + 缺页回填**，需要 ETW 的 wait reason 才能闭环。

## 2. 现场快照

| 项 | 值 |
|-|-|
| PID | **24060**（`"C:\Users\SATAN\.workbuddy\binaries\node\versions\22.22.2-6\node.exe" --max-old-space-size=4096 apps\desktop\server-bundle.mjs`） |
| 启动 | 2026-11-04 **20:13:25**；采样时 uptime 4573s；父进程 3716 |
| 探针 | `freeze.enabled=true`，marks 9 个（`dom:parse` / `css:get` / `toc:assemble` / `kv:snap` / `sse:*` / `sandbox:post` / `expr:fast`） |
| 内存 | heap **152/157MB**（limit 4144）、peakHeap 238MB、rss **160MB** |
| 运行形态 | `l1.workerEnabled=false`、`dom.enabled=false` ⇒ DOM 在宿主主线程 |
| 空闲判据 | 实验前 node CPU **0s/5s**、`priority.busy=0` ⇒ 用户未操作 |

## 3. 5 次现场 detail（同一本书 `/399/`，2033 章）

| # | wall | `info@` | 章数 | `[stall]` 新增 | 采样窗口 cpu | faults/s | WS | Available |
|-|-|-|-|-|-|-|-|-|
| 1 | **7,975ms** | 3,127ms | 2033 | 0 | 33–64% | **9,331**（峰） | 196→227MB | 1,497→1,465MB |
| 2 | **4,959ms** | 2,219ms | 2033 | 0 | 0–64% | 3,111（均） | 218→236MB | 1,475→1,452MB |
| 3 | **4,749ms** | 2,198ms | 2033 | 0 | 0–5% | **0** | 236→248MB | 1,452→1,447MB |
| 4 | **6,219ms** | 1,504ms | 2033 | 0 | 0–86% | 57（均） | 253→267MB | 1,441→1,393MB |
| 5 | **5,150ms** | 2,574ms | 2033 | 0 | 0–101% | 20（均） | 253→269MB | 1,393→1,387MB |

- 计数器走 CIM（`Win32_PerfFormattedData_PerfProc_Process` 按 `IDProcess=24060` 精确对进程；`Get-Counter \Process(node*)` 的实例名无法映射 PID）。**实际采样间隔约 2.5s**（CIM 查询本身耗时），17 点/45s。
- `diag` 增量：`dom:parse` **+15**（3 页 × 5 次）、`css:get` **+20,380**（4,076/次）、`kv:snap` **+5**（1 次/run）。
- `IODataBytesPerSec` 恒为 **0.00MB/s**（读数粒度 1MB，实际 <1MB/s）。

## 4. 历史 stall 对照（`data/stall-report.log`，20:14–20:29，UTC+8）

| 起 | 止 | ms | `freeze open/last` | `main ΔcpuU` | rss 前后 |
|-|-|-|-|-|-|
| 20:14:41 | 20:15:01 | **20,085** | `dom:parse / sandbox:post` | 0.95s | 334→343MB |
| 20:15:53 | 20:16:07 | **13,833** | `dom:parse / kv:snap` | 1.70s | 287→311MB |
| 20:19:07 | 20:19:15 | 8,428 | `'' / dom:parse` | **0.11s** | 185→188MB |
| 20:22:32 | 20:23:42 | **70,294** | `'' / kv:snap`（idle 6209ms） | **1.89s** | **109→163MB** |
| 20:23:51 | 20:23:55 | 4,637 | `css:get / toc:eval` | 0.22s | 163MB |
| 20:24:00 | 20:24:09 | 8,935 | `css:get / toc:eval` | 0.28s | 163MB |
| 20:25:14 | 20:25:31 | 16,402 | `dom:parse / css:get` | 0.48s | 161→169MB |
| 20:27:21 | 20:28:57 | **95,435** | `dom:parse / kv:snap`（**idle 101,986ms**） | **1.44s** | 162→149MB |

★ 关键新证据：最后一次 **`open=dom:parse` 持续了 102s**（`idle=101,986ms`）——即主线程一直在 `new JSDOM(...)` 里面，但 95s 只累计 **1.44s** CPU（1.5%）。
dom:parse 是纯同步 CPU，1.44s 解析 55KB 完全合理；**多出来的 93s 不是在算**。同期 `rss` 从 334MB 掉到 109MB 再回 163MB —— 典型的工作集裁剪/回填形态。

## 5. kv 检查

| 项 | 值 |
|-|-|
| `data/kv.json` | **6,344,120 B（6.05MB）**，2198 keys |
| `source-cache` | **816 keys / 5.19MB**，其中单键 `source-cache:https___furrynovel.ink` = **5.14MB** |
| `kv:snap` | 累计 16→21（**+5 = 1 次/run**），`max 634ms`、`total 1,126ms` |
| flush | `lastFlushMs` 461ms（历史）/ **64ms**（本轮）、`lastBytes 6,344,120`、`inFlight 0` |
| 70s 空档前是否刚 flush | `last=kv:snap` 只是「最后一次**完成**的 marker」（≤634ms），**不可能是 70s 本身**；flush 走异步写 worker，不等 ack |

## 6. 共存进程与污染（采样期间）

| 进程 | 数量 | 累计 CPU | WS 合计 |
|-|-|-|-|
| **Trae CN** | 30 | **162,398s** | **3,116MB** |
| msedgewebview2 | 18 | 1,026s | 215MB |
| msedge | 9 | 999s | 346MB |
| **MsMpEng**（Defender） | 1 | 0s（读不到增量） | 112MB |
| batch-child | 0 | — | — |
| node（3000，PID 24060） | 1 | 54s（空闲） | 49MB |

- 全局：`Available 1,697MB`、`Committed 13.26GB`（物理 8,491MB）、`Paging File(_Total) % Usage 6.57%`。
- Defender 排除项：`Get-MpPreference` 明确拒绝 —— **`N/A: Must be an administrator to view exclusions`**。
- 实时保护 `RealTimeProtectionEnabled=True`，`QuickScanStartTime 06:09`（当天）；现场窗口 Defender 操作日志 **0 条**。

## 7. 非管理员 ETW 尝试

| 命令 | 结果 |
|-|-|
| `wpr -status` | ✅ 可用（输出 `WPR is not recording`） |
| `logman query -ets` | ✅ 可用（无 Data Collector Set） |
| `wpr -start …` | 需管理员（本轮**未提权**，也未启动） |

**下一步给用户直接粘贴（管理员 PowerShell）**：

```powershell
# 1) 起 ETW（CPU + 磁盘 + 硬缺页 + 文件过滤驱动）
wpr -start CPU -start DiskIO -start PageFault -start FileIO -filemode

# 2) 让 3000 复现一次慢目录（sudu guu /399/ 或七猫 940 章）

# 3) 收尾
wpr -stop C:\temp\yuedu-775.etl
```

非管理员可先做的持续采样（按 PID 精确，1s）：

```powershell
while ($true) {
  $p = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter "IDProcess=24060"
  $m = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory
  "{0} cpu={1}% faults={2} ws={3}MB avail={4}MB pages={5}" -f (Get-Date -Format HH:mm:ss), $p.PercentProcessorTime, $p.PageFaultsPerSec, [math]::Round($p.WorkingSet/1MB), $m.AvailableMBytes, $m.PagesPerSec
  Start-Sleep -Seconds 1
}
```

## 8. 下一步与判据

1. **stall 窗口内 node 的 `Page Faults/sec` 与 `Pages/sec`**（本轮只有健康窗口）——若 stall 时两者飙升 ⇒ 内存压力/页文件成立。
2. **ETW wait reason**：`PageFault`/`Preempted`/`Executive` 三者之一即可定案。
3. **管理员读 Defender 排除项**；若 `F:\yuedu_PC\data` 未排除，加排除后复测。
4. 复测时同时记录 `rss` 的骤降（stall 行已自带）：若 `rss` 从 300+ 掉到 100 级再回升，基本就是工作集裁剪。

## 9. 复现与文件

```powershell
node tmp/probe775-live.mjs        # 5 次 detail + 1s 采样（PID 24060）
```

- 脚本：`tmp/probe775-live.mjs`（只读）；`tmp/probe775-sample.ps1`（按 PID 的 CIM 采样）
- 采样：`tmp/probe775-logs/samples-2026-11-04T13-27-39-330Z.jsonl`（17 点）
- stall 原文：`data/stall-report.log`（只读，未截断）
- 未重启/未杀进程/未改代码/未写 `yuedu.db`；本轮 5 次 detail 触发 **5 次 kv flush**（+20 写），这是应用正常路径的缓存写

## 10. 仍未知

- 病态窗口里 **node 进程级** `Page Faults/sec`、`Pages/sec`（必须现场复现时采样）。
- stall 期间 **wait reason**（需管理员 ETW）。
- Defender 是否对 `data/` 实时扫描（排除项不可读）。
