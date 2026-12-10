# 2026-12-10-06 `#1009` 慢封面代理不再拖垮服务端与前端健康判定

## 1. 现象与取证

用户实测日志（原样摘录）：

```
[proxy-fail] host=image.jinyingimage.com status=- timeout=0 cover=1 breaker=exempt ms≈1500~1900
[proxy-fail] host=image.jinyingimg.com  status=- timeout=0 cover=1 breaker=exempt ms≈1500~1900
[stall] slow（循环仍活）req GET /api/proxy?u=… 已 9~10s
[stall] slow（循环仍活）proxy:https://image.jinyingimg.com/cover/…jpg 已 9s
```

界面显示「服务离线 · 1028 源 ⚠ 离线（本地可用）」，但服务端进程仍在、`server listening` 正常、巡检也在跑。

隔离复现（端口 `3103`、临时数据目录、本地慢图床通过 `dnsIp=127.0.0.1` 模拟两个真实主机名）：

| 指标（60 张慢封面并发） | 修复前 | 修复后 |
|---|---|---|
| `[stall] slow … /api/proxy` 行数 | **120** | **0** |
| 封面耗时 p50 / p95 / max | 11.5s / 20.0s / 20.0s | 0.48s / 0.49s / 4.41s |
| 首波超时（502） | 55 条（10s+） | 3 条（4.2s） |
| 其余快速失败 | 无（全部排队） | 57 条 503（≈0.48s） |
| 已短路主机再次请求 | 仍会排队 | 20/20 条 504（p50 83ms） |
| `/api/sources` p95 / `/api/diag` p95 | 65ms / 62ms | 79ms / 79ms（洪峰期采样） |
| `/api/health` p95 | —（旧版无此端点） | 19ms |

> 修复后 `/api/diag`：`coverLane.scheduler.peak=3`、`fastFails=94`，而 `traffic.global.peak=0` —— 封面确实没占业务槽位。

## 2. 定位结论

### 2.1 `/api/proxy` 为什么能堆十几条并长期占槽

1. **超时太长**：`proxy-timeout.ts` 图片类响应头预算 10s，响应体预算再 10s；慢图床「连接成功但迟迟不给头」正好吃满 9~10s（`[stall] slow` 阈值 8s）。
2. **封面完全豁免熔断**：`/api/proxy` 对 `cover=1` 传 `countBreaker:false, bypassBreaker:true` ⇒ v2 域名熔断对封面永远不生效（日志 `breaker=exempt` 即此意）。
3. **与业务共用槽位**：封面走 v2 的域名/池/全局闸门；旧 `#967` 主机短路只在**路由入口**判一次，一批几十张封面会在失败发生前同时通过检查，之后全部在队列里等。
4. **排队无上限**：`Semaphore.acquire` 只有排队、没有排队超时；请求进路由即被 stall 看门狗计时，所以「队列里的等待」也被记成 9~10s 的 `/api/proxy` 慢请求。
5. **浏览器同源连接被占满**：图片虽然默认走 `#702` 的另一 origin（`127.0.0.1` ↔ `localhost`），但该特性依赖启动自检；自检失败（如 `localhost` 解析到未监听的 `::1`）会静默回落同源，几十张慢图吃满浏览器 6 条连接。

### 2.2 前端「在线/离线」判定链路（**不是** `/api/diag`）

唯一真相源在 `apps/web/src/utils/server-sync.ts`：

```
sync store（每 15s）
  → ping(): fetch('/api/engines', AbortSignal.timeout(15000))
      · 成功                       → reportServerReachable(true)
      · 抛错（含超时）             → reportServerReachable(false)
  → 连续失败 ≥3 次 且 首失至今 ≥30s → serverOffline = true
  → 侧栏 .dot 变红 / 文案「服务离线」
  → 任一次成功                      → 立即翻回在线
```

业务写请求失败（`UserDataError.status===0`）也会调 `reportServerReachable(false)`，同样受上面去抖；但慢封面本身不经过这条链路，真正触发的是**心跳排队超时**。旧实现把「超时」与「进程没了」都记成失败 ⇒ 服务活着也显示离线。

## 3. 修复点

| 文件 | 改动 |
|---|---|
| `packages/core/src/contract/engine.ts` | `HttpRequestOptions.lane?: 'cover'` |
| `packages/core/src/net/index.ts` | 新增封面独立闸门（全局 16 / 单主机 4，env 可调）；`lane:'cover'` **完全绕开** v2 业务闸门与域名熔断；`/api/diag.coverLane` |
| `apps/server/src/cover-lane.ts` | 新增服务端封面调度器：全局 8 / 单主机 3、排队上限 250ms、FIFO、慢主机不阻塞其它主机、统计 |
| `apps/server/src/proxy-timeout.ts` | 封面响应头 **4s**；正文图/重试仍 10s、普通 20s、range 60s |
| `apps/server/src/index.ts` | 封面响应体 3s（总预算 ≤7s，低于 stall 8s 阈值）；封面走 `lane:'cover'`；拿到槽位后**二次判熔断**；失败门收紧为 3 次 ⇒ 主机短路 2 分钟；新增 `/api/health`；`/api/diag.coverLane.scheduler` |
| `apps/web/src/utils/server-sync.ts` | 三态健康：`ok / degraded / down`；`degraded`（超时）**不记失败、不判离线** |
| `apps/web/src/stores/sync.ts` | 心跳改用 `/api/health`（3s）；新增 `degraded`；文案「部分资源加载慢/失败」 |
| `apps/web/src/layouts/MainLayout.vue` | 状态点 `ok/warn/bad` 三色；慢时显示「部分资源加载慢/失败」 |

快速失败口径：排队超时 → **503 `COVER_BUSY`**；主机已短路 → **504 + `retry-after`**。两者都立即让 `<img>` 走默认封面。

## 4. 测试

- `packages/core/src/__tests__/cover-lane-1009.test.ts`：业务全局并发压到 1，两条慢封面在飞时普通请求仍 <600ms（证明不共享槽位）。
- `apps/server/src/__tests__/cover-lane-1009.test.ts`：全局/单主机上限、队首阻塞、排队超时、abort、统计。
- `apps/server/src/__tests__/proxy-timeout-780.test.ts`：封面 4s、正文图 10s、range 60s；三处上游请求均带 `lane:'cover'`；体预算封面 3s/正文图 10s。
- `apps/web/tests/sync-reachability.test.ts`：`degraded` 连续多次仍在线；`ok` 清降级；`down` 三次才离线。

## 5. 约束遵守

- 复现/实测全部在 **3103** 隔离端口 + `tmp/data-*` 临时目录完成，用户 3000 进程未重启。
- 未 push、未 amend；提交按显式路径 `git add`。
