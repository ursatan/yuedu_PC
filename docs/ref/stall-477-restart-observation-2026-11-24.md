# #477 重启三天观察（观察起点 2026-11-24 15:50）

> 本文只记录**启动事实、基线、判据与重启台账**，不做修复。三天后按第 4 节复判，另起日终记录，不回改本文历史段。
>
> 关联：#477（卡顿采样/必要 stall 判定）、`rounds/2026-11-07-08-stall-probe-477-837.md`、`rounds/2026-11-19-01-daily-close-876.md`。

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

- 名义窗口：**2026-11-24 15:50:08 +08:00 → 2026-11-27 15:50:08 +08:00（72h）**。
- 有效样本日：一天内必须有阅读链路活动（`server.log` 出现详情/目录/正文/图片代理等请求）才算有效日；整日无访问则不计入“有效三天”，顺延到累计 3 个有效日，并在复判记录里注明。
- 只看时间戳 ≥ `2026-11-24T07:50:08Z` 的新增行；此前的 809 条全部是历史。

### 4.2 看哪个日志、怎么数

主判据（只看主线程 stall）：

```powershell
$t0 = [datetime]'2026-11-24T07:50:08Z'
Select-String -Path F:\yuedu_PC\data\stall-report.log -Pattern '^\[(.*?)\] \[stall\] (stall|recover)' |
  ForEach-Object {
    $ts = [datetime]::Parse($_.Matches[0].Groups[1].Value).ToUniversalTime()
    if ($ts -ge $t0) { $_.Line }
  }
```

- 统计 **`[stall] stall` 条数**，并与同时间段的 `recover` 配对；单条已恢复也算一次 stall。
- 辅助日志：`F:\yuedu_PC\data\server.log`，只看 `[stall] slow（循环仍活）`、`[stall-watch]`、`[proxy-fail]` 作为上下文，**不把 slow 计入 stall**。

### 4.3 不计入 / 单列

- `[stall] slow（循环仍活）`：事件循环仍活，是慢请求提示，不是主线程静默。
- 冷启动预热窗口（进程启动 → 首次 `/api/run` 成功）：单独统计；若只有这里出现 stall，按“启动期一次性”另判。
- `freeze={}` 为空：探针默认关，不据此判采样失效。
- 历史 5 条无配对的 stall：进程被杀遗留，不纳入。

### 4.4 结案条件

同时满足：

1. 阅读链路窗口内 **0 条**新增 `[stall] stall`（或仅有冷启动预热期、且可归因为启动一次性）；
2. 无用户可感知的 ≥5s 无响应记录；
3. 3 个有效样本日成立。

则按 **“当前产物在 3 天观察期内无必要 stall 修复”** 结案。措辞是“观察期未复现/无必要修复”，**不是“根因已修复”**；不据此关闭任何底层优化项。

### 4.5 重新立项条件（任一成立）

1. 阅读链路窗口出现 ≥1 条新增 `[stall] stall`（≥5s）且有配对 `recover`；
2. 冷启动预热窗口连续 ≥2 次出现 stall（独立启动性能问题）；
3. 用户报告 ≥5s 无响应，但报告文件无 stall（判据失效/整机挂起，需补探针）；
4. 同一 24h 内 ≥3 条 stall，即使单条 <5s 的 slow 明显增多，也要评估；
5. stall 能与具体源/host/接口稳定关联（同一 host 重复出现）。

立项时先补：发生时刻的 `server.log` 上下文、`freeze` 是否开启、并发探针/构建负载、源与请求 URL；不得只凭“体感卡”重开。

### 4.6 重启规则

- 观察期内若因打新 release/换 bundle 重启，**T0 重置为重启时刻**，旧段归档为“前一观察段”，有效日重新累计，并在下方台账追加一行。
- 只换前端 dist、不重启服务端：不重置 T0，但记录新 dist 入口文件。
- 任何重启都要记录：时间、PID、bundle SHA、前端入口、原因。

## 5. 重启台账

| 时间（+08:00） | PID | server-bundle SHA256 | 前端入口 | 原因 |
|---|---:|---|---|---|
| 2026-11-24 15:50:08 | 7584 | `E650EA66…01CF92` | `index-lnecoAGL.js` | 收口任务一：用当前产物重启，开始三天观察 |

## 6. 已知限制

- 没有自动巡检/遥测；“无 stall”依赖实际使用，整日无访问不算有效样本。
- 观察期内不要并发跑重负载探针；确需跑时记录时间段，复判时扣除。
- 本轮未改代码、未改源库；`stash@{0}`（`audio-p1-wip`）保持不动。
