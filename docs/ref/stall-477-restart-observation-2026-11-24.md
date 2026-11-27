# #477 重启三天观察（观察起点 2026-11-24 15:50）

> 本文只记录**启动事实、基线、判据与重启台账**，不做修复。三天后按第 4 节复判，另起日终记录，不回改本文历史段。
>
> 关联：#477（卡顿采样/必要 stall 判定）、`rounds/2026-11-07-08-stall-probe-477-837.md`、`rounds/2026-11-19-01-daily-close-876.md`。

## 0. 两轮口径（先读，避免混算）

| 轮 | 区间 / 判据 | 结论 |
|---|---|---|
| **旧轮（W1~W3）** | 2026-11-07 拍板：连续 3 天「正文阅读路径 0 stall」；冷启动预热窗单列 | ❌ **未通过**：第 3 天改 11-09 补跑 W1，6/6 轮门槛全过，但路径窗 **14 条 `[stall]` 合计 365.9s** + 冷启动 1 条 6.24s（`rounds/2026-11-07-08` §9） |
| **新轮（本文）** | T0 `2026-11-24 15:50:08 +08:00` 起 72h，重启不重置 T0 | 🔄 观察中；只统计 ≥ T0 的新增行 |

- 两轮样本**不合并**：旧轮 15 条（14 路径 + 1 冷启动）时间戳全部早于 T0，按 §4.1 的 `ts < $t0` 过滤自动排除，**不得算到新轮**，也不得因 §9 的 stall 判新轮未通过。
- 旧轮已判「未通过」，不再以「继续观察 / 未结案」表述；其后是否修复或重新立项，按新轮结果与 §4.5 重开条件另议。
- 旧轮存疑点（环境 vs release-816 回归、源侧长尾、`css:get` 归因）保留在 `rounds/2026-11-07-08` §9.6，本文不重开。

## 1. 本次重启事实

| 项 | 旧实例 | 新实例（观察基线） |
|---|---|---|
| PID | 14980 | 7584 |
| 进程创建（本地） | 2026-11-24 14:28:49 | 2026-11-24 15:50:04 |
| identity `startedAt` | `2026-11-24T06:28:55.081Z` | `2026-11-24T07:50:08.023Z` |
| `instanceId` | `260b401c` | `260b401c` |
| 端口 / 模式 | 3000 / standalone | 3000 / standalone |
| dataDir / sourceDb | `F:\yuedu_PC\data` / `yuedu.db` | 同左 |
| 启动方式 | `start-server.bat` → `run-node-cpu.ps1`（job object，priority above） | 同左（隐藏窗口启动） |

- 新实例 HTTP 就绪约 **2026-11-24 15:50:18**（启动后约 14s，含 798 条源装载）；15:53:06 复核 `uptimeSec=181`、`rssMB=76`。
- 启动后校验：`/api/system/identity` 200 JSON；`/api/diag` 200；`/` 200。
- 启动日志：`[yuedu] server listening on http://127.0.0.1:3000`；`[doctor]` 已启动；`data/server.log` 在 15:50 后有新写入。
- 准备阶段说明：15:48 曾短暂启动一个直连 node 实例用于校验（不带 `start-server.bat` 的 TTY 日志与自动重启循环），15:50 已停止；**观察计时一律以 15:50:08 的标准实例为准**。

## 2. 构建版本（实际运行的产物）

| 产物 | 大小 | mtime（本地） | SHA256 |
|---|---:|---|---|
| `apps/desktop/server-bundle.mjs` | 20,913,713 B | 2026-11-19 21:06:51 | `E650EA664EE559960EFEB23494E9A1531409459D8E3E0C5D3BB1ABDCD601CF92` |
| `apps/desktop/dom-worker.mjs` | — | — | `F488D946A65FB2D0A79943D80882311381A7F4B6D0E4755AB4DE9A90B680480B` |
| `apps/desktop/batch-child.mjs` | — | — | `5FEC08F5B1F8D3EBFCE944A0DECDE2F4A4B0DE17EFB6AEFB3D8BDE4FF136400C` |

- 服务端按源码布局提供 `apps/web/dist`：`index.html` 471 B（2026-11-24 15:49:49），入口 `assets/index-lnecoAGL.js`（3,617,425 B）+ `assets/index-BsapztyZ.css`（652,894 B）。
- 重启时 git HEAD：`2eed269`（2026-11-24 15:43:14，`fix(web): 书架统一「在列书」口径（未分组 + 显示中分组）`）。
- 注意：HEAD 晚于 bundle mtime，**server bundle 并未包含 11-19 之后的提交**；本轮判据以 bundle SHA 为准，不以 HEAD 为准。前端 dist 在重启前约 15 秒被重建，服务器按磁盘文件提供。
- 运行环境：Windows 11 Pro、4 逻辑核、7.91 GB RAM、Node.js `v22.22.2`、进程优先级 `AboveNormal`（等价原有 `above`）。
- 基线噪声：启动日志装载 798 条源，15:53 `diag.sourceCount=799`；本轮未写源库，差异来自并行操作，不影响 stall 判据。

## 3. 卡顿采样确认（开着的）

采样链路（源码）：`apps/server/src/index.ts` 启动时**无条件**调用 `startStallWatch({ reportFile: DATA_DIR/stall-report.log })`；只有 `YUEDU_STALL_WATCH=0` 才禁用。

| 参数 | 值 | 依据 |
|---|---|---|
| 主线程心跳 | 250ms | `stall-watch.ts` 看门狗 tick |
| 主线程静默判定 | ≥5000ms 记一条 `[stall] stall` | `staleMs=5000` 默认 |
| 慢请求提示 | `[stall] slow（循环仍活）`，只进 `server.log`/stderr | 与主线程 stall 分开 |
| 报告文件 | `F:\yuedu_PC\data\stall-report.log` | `DATA_DIR/stall-report.log` |

确认结果：

1. 进程、机器、用户三级环境均未设置 `YUEDU_STALL_WATCH`（自然不是 `0`）；`start-server.bat` 也没有设置该变量。
2. bundle 内存在 `stall-report.log`、`[stall]`、`YUEDU_STALL_WATCH` 字面量；源码调用点无条件。
3. 运行时证据：15:51:17 `data/server.log` 出现两条 `[stall] slow（循环仍活）`（同一封面代理已 9s）与 `[proxy-fail] host=img.imh99.top ... ms=11654`。`slowTicker` 属于 `startStallWatch`，说明采样器已启动；同时 `data/stall-report.log` 未新增任何 `[stall] stall`。
4. `freeze` 探针默认关（`diag.freeze.enabled=false`），stall 行里的 `freeze={}` 为空属预期，不代表 stall 采样关闭。
5. 历史报告文件可写：重启前 411,794 B / 1,613 行，`[stall] stall` 809 条、`[stall] recover` 804 条；最后一条 2026-11-15T03:31:11.443Z。809−804=5 条为历史无配对记录（进程被杀/日志未落 recover），**不计入**本次观察。

## 4. 三天后怎么判

### 4.1 观察窗口

- **T0 固定为 `2026-11-24 15:50:08 +08:00`，不因任何服务端重启改变。**
- 固定观察窗：`2026-11-24 15:50:08 → 2026-11-27 15:50:08 +08:00（72h）`。
- 只统计时间戳 ≥ `2026-11-24T07:50:08Z` 的新增行；此前的 809 条与旧轮 W1 的 15 条全部早于 T0，不计入（见 §0）。
- 样本有效性：窗口内至少要有一次完整阅读链路活动（详情 → 目录 → 正文/图片代理）。整段没有任何阅读访问时，只能记“无样本”，不结案也不立项，补足样本后再判；不因重启顺延或重算 T0。

### 4.2 看哪个日志、怎么统计（可直接照跑）

主日志：`F:\yuedu_PC\data\stall-report.log`；辅助日志：`F:\yuedu_PC\data\server.log`（只看 `slow`/`proxy-fail` 上下文）。

把下面整段粘进 PowerShell 5 一次跑完，输出：新增条数、stall 明细、按小时分布、host 分布、模块分布、stall→recover 配对、归属到最近一次重启的阶段。`$restarts` 从台账抄；**只追加重启时间，不要改 `$t0`**。

```powershell
$log = 'F:\yuedu_PC\data\stall-report.log'
$t0  = [datetimeoffset]'2026-11-24T15:50:08+08:00'

$rows = foreach ($line in Get-Content -LiteralPath $log) {
  $m = [regex]::Match($line, '^\[(?<ts>[^\]]+)\]\s+\[stall\]\s+(?<kind>stall|recover)\b(?<rest>.*)$')
  if (-not $m.Success) { continue }
  $ts = [datetimeoffset]::Parse($m.Groups['ts'].Value)
  if ($ts -lt $t0) { continue }

  $rest = $m.Groups['rest'].Value
  $msMatch = [regex]::Match($rest, 'ms=(\d+)')
  $ms = if ($msMatch.Success) { [int]$msMatch.Groups[1].Value } else { $null }

  $hosts = @()
  $hosts += @([regex]::Matches($line, 'https?://([^/\s,]+)') | ForEach-Object { $_.Groups[1].Value })
  $hosts += @([regex]::Matches($line, 'u=https?%3A%2F%2F([^%]+)') | ForEach-Object { $_.Groups[1].Value })
  $hosts = ($hosts | Sort-Object -Unique) -join ','

  $blocks = @([regex]::Matches($line, '"k":"([^"]+)"') | ForEach-Object { $_.Groups[1].Value })
  $blocks = ($blocks | Sort-Object -Unique) -join ','

  [pscustomobject]@{
    Time   = $ts.ToLocalTime()
    Kind   = $m.Groups['kind'].Value
    Ms     = $ms
    Hosts  = $hosts
    Blocks = $blocks
    Raw    = $line
  }
}

$stalls   = @($rows | Where-Object { $_.Kind -eq 'stall' })
$recovers = @($rows | Where-Object { $_.Kind -eq 'recover' })

"新增 stall = $($stalls.Count) / recover = $($recovers.Count)"
""
"== stall 明细 =="
$stalls | Format-Table Time, Ms, Hosts, Blocks -AutoSize
""
"== 按小时分布 =="
$stalls | Group-Object { $_.Time.ToString('yyyy-MM-dd HH:00') } | Sort-Object Name | Format-Table Name, Count -AutoSize
""
"== 按 host 分布 =="
$stalls | ForEach-Object {
  if ($_.Hosts) { $_.Hosts -split ',' } else { '(none)' }
} | Group-Object | Sort-Object Count -Descending | Format-Table Count, Name -AutoSize
""
"== 按模块分布 =="
$stalls | ForEach-Object {
  if ($_.Blocks) { $_.Blocks -split ',' } else { '(none)' }
} | Group-Object | Sort-Object Count -Descending | Format-Table Count, Name -AutoSize

"== stall → recover 配对 =="
$pairs = @()
$pending = $null
foreach ($r in ($rows | Sort-Object Time)) {
  if ($r.Kind -eq 'stall') { $pending = $r; continue }
  if ($r.Kind -eq 'recover' -and $pending) {
    $pairs += [pscustomobject]@{
      StallTime   = $pending.Time
      StallMs     = $pending.Ms
      RecoverTime = $r.Time
      GapSec      = [math]::Round(($r.Time - $pending.Time).TotalSeconds, 1)
      Hosts       = $pending.Hosts
      Blocks      = $pending.Blocks
    }
    $pending = $null
  }
}
$pairs | Format-Table -AutoSize
if ($pending) { "未配对 stall：$($pending.Time) ms=$($pending.Ms)" }

"== 归属到最近一次重启 =="
$restarts = @(
  [datetimeoffset]'2026-11-24T15:50:08+08:00'
  # 每次重启后从台账追加一行，例如：
  # [datetimeoffset]'2026-11-25T10:00:00+08:00'
)
$phaseRows = @()
foreach ($s in $stalls) {
  $owner = $null
  foreach ($x in $restarts) { if ($x -le $s.Time) { $owner = $x } }
  if (-not $owner) { continue }
  $minutes = [math]::Round(($s.Time - $owner).TotalMinutes, 1)
  $phase = if ($minutes -le 5) { '启动后≤5min（预热窗）' } else { '运行期' }
  $phaseRows += [pscustomobject]@{
    StallTime = $s.Time
    Restart   = $owner.ToLocalTime()
    Minutes   = $minutes
    Phase     = $phase
    Hosts     = $s.Hosts
    Blocks    = $s.Blocks
  }
}
$phaseRows | Format-Table -AutoSize
```

判读要点：

1. **条数**：`新增 stall = N`；`recover` 只用于配对，不单独当故障数。
2. **时间分布**：看“按小时分布”是否集中在某几个时段；若集中在一次启动后 5 分钟内，标为预热窗，不直接算运行期必要 stall。
3. **host / 模块**：看是否总指向同一个 `proxy`/解析段；某条明细显示 `(none)` 时，按该条时间前后去 `server.log` 人工补 host/请求，不要猜。
4. **启动阶段**：把台账里的重启时间抄进 `$restarts`，看 `Phase` 列的“启动后≤5min”与“运行期”比例；`$t0` 始终不动。
5. **配对**：`GapSec` 是 stall 到 recover 的间隔；无配对的 stall 要单独列出原因（进程被杀/日志截断）。

### 4.3 不计入 / 单列

- `[stall] slow（循环仍活）`：事件循环仍活，是慢请求提示，**不计入** stall。
- 冷启动预热窗口（进程启动 → 首次 `/api/run` 成功）：单列，不直接算运行期必要 stall。
- `freeze={}` 为空：探针默认关，不据此判采样失效。
- 历史 5 条无配对的 stall：进程被杀遗留，不纳入本次。

### 4.4 结案条件

统计期内（T0 之后，固定窗口，不因重启变化）按“条数 + 体感 + 归因”综合判断：

1. **真实 `[stall]` 条目为 0**；或
2. 仅 **1~2 条**，且全部满足：发生在某次启动后 ≤5min 的预热窗，或能与明确的整机负载（构建/杀毒/并发探针）对应；同时用户没有 ≥5s 的体感卡顿；同一 host/模块没有重复出现。

满足 1 或 2 ⇒ 按 **“统计期内无必要性 stall”** 结案。措辞是“观察期未复现/无必要修复”，**不是“根因已修复”**；不据此关闭任何底层优化项。

若 ≥3 条，或同一 host/模块重复，或用户有 ≥5s 体感，则不算“无必要性”，转 4.5。

### 4.5 重新立项条件（只有出现真 stall 才谈）

1. 出现真实 `[stall] stall`，且不能归因为一次性启动预热或明确的整机外部负载；
2. 同一 host / 同一模块在统计期内重复出现 ≥2 次；
3. 用户报告 ≥5s 无响应（日志有 stall 按本条立项；日志无 stall 则先补探针/判据）；
4. 真 stall 集中发生在某次启动后的固定阶段（例如每次启动后都出现），即使条数不多；
5. stall 行的 `inflight` / `blocks` 指向具体解析、代理、同步段，且能复现。

立项时先补：发生时刻的 `server.log` 上下文、`freeze` 是否开启、并发探针/构建负载、源与请求 URL；不得只凭“体感卡”重开。

### 4.6 重启记录（不影响观察窗）

- **T0 固定为 `2026-11-24 15:50:08 +08:00`；之后任何服务端重启都不重置 T0、不重算观察窗。**
- 每次 server 进程重启（打 release、换 bundle、改配置、手工重启）都在第 5 节台账追加一行：时间、PID、原因；bundle SHA / 前端入口写在原因里备查。
- 只换前端 dist、不重启 server：在台账备注，不算重启，也不影响 T0。
- 重启只用于解释 stall 的时间分布和“某次启动后阶段”，不改变结案判据的时间起点。

## 5. 重启记录（不影响观察窗）

> T0 固定为 `2026-11-24 15:50:08 +08:00`；下表只记录重启事实，不改变观察窗，也不重置计时。

| 时间（+08:00） | PID | 原因 / 备注 |
|---|---:|---|
| 2026-11-24 15:50:08 | 7584 | 收口任务一：用当前产物重启，开始固定观察窗；bundle `E650EA66…01CF92`，前端 `index-lnecoAGL.js` |
| 2026-11-24 20:43:32 | 16428 | 备份/恢复功能上线后换产物重启；bundle `87310A2C…3A97F8`（dom-worker/batch-child 同批重建），前端 `index-J0k4c3sB.js`；旧 PID 7584。T0 不变 |
| 2026-11-25 12:52:15 | 2112 | AUD-1 修复（音频预取补桌面 UA 兜底，commit `4c79ceb`）后重打三件套重启；bundle `C2A93880…CC5761`（19.9MB）、dom-worker `F488D946…80480B`（未变）、batch-child `D7EF23EB…EF9700`，前端 `index-J0k4c3sB.js`（未变）；旧 PID 16428。`/api/diag` 200、`/api/system/identity` startedAt `2026-11-25T04:52:15.298Z`。T0 不变 |
| 2026-11-26 14:16:03 | 25828 | `/api/system/identity` `startedAt=2026-11-26T06:16:03.374Z`；**台账缺原因记录**（`server.log` 无时间戳），只记事实。T0 不变 |
| 2026-11-27 11:20 | 25828 | 重打三件套（`server-bundle.mjs` 21,022,315 B）但**未重启**：当日无 server 代码改动（提交均为 docs/release/scripts）；只换前端 dist 不算重启。T0 不变 |
| 2026-11-27 23:26:01 | 15624 | `#887` 修复后重打 bundle 并重启（`server-bundle.mjs` 21,022,315 B，23:21）；`startedAt=2026-11-27T15:26:01.080Z`、`/api/sources` 848 条 200。T0 不变（`#477` 已结案） |
| 2026-11-27 23:50:08 | 14968 | `#888`（蜜橘视频 PoW 闸页）+`#889`（图片解密入口 prime）后重打并重启；`server-bundle.mjs` 21,026,380 B（23:49）；`startedAt=2026-11-27T15:50:08.343Z`。T0 不变 |

## 6. 已知限制

- 没有自动巡检/遥测；“无 stall”依赖实际使用；整段没有任何阅读访问时只能记“无样本”，不结案也不立项。
- 观察期内不要并发跑重负载探针；确需跑时记录时间段，复判时在归因里标注并扣除。
- 频繁重启不影响 T0，只追加第 5 节台账；不要把重启当作新的观察起点。
- 本轮未改代码、未改源库；`stash@{0}`（`audio-p1-wip`）保持不动。
