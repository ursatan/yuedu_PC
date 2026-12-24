# ADR-0006：worker 池的崩溃补位与排队超时

- **状态**：Accepted（R26 已落地，2026-12-18）
- **日期**：2026-12-18
- **适用**：`packages/core/src/sandbox/worker-pool.ts`（R26 另涉 `packages/core/src/sandbox/redact.ts`、`packages/core/src/selector/js.ts`、
  `apps/server/src/app.ts` 与 `apps/server/src/batch-child.ts` 的内存上限各一行）

## 背景

R25 只读评审（`docs/ref/sandbox-audit-2026-12-18.md`）在 base `8c03861` 上实测到两处策略缺口：

1. **worker 崩溃不补位**：`onError/onExit` 只调用 `failAll`（`worker-pool.ts:4421-4435, 4537-4538`），既不 `terminate` 也不 `refill`；死掉的 `PooledWorker` 仍留在 `pool` 数组且 `busy=true`，`refill()` 因 `pool.length === size` 不会补（`4211-4214`）。探针用 `memoryLimitMb: 48` 触发 worker OOM 后，下一次 `eval({timeoutMs:1000})` 在 3s 内仍未 settle（`bomb.after=no-settle-3s`、`poolRecovered=false`）。
2. **排队期没有截止时间**：`eval()` 只把作业 push 进无界队列（`4594-4619`），计时器在 `runChunk` 派发后才创建（`4453-4456`）。池全崩或全忙时，作业永远到不了 `runChunk`；调用方的超时预算形同虚设。

死循环本身已被 `terminate` 覆盖（800ms 预算实测 805ms 切断，主线程可继续响应），所以本 ADR **不**改超时机制本身，只补“崩溃/排队”这两个缺口。

## 决策

1. **崩溃即补位**：在 `runChunk` 的 `onError/onExit` 中，除拒绝当前批外，执行 `terminate(pw)`（从池移除并 `worker.terminate()`）→ `refill()` → `flush()`；用 `WeakSet<Worker>`（与 `dom-backend.ts:60-66` 同款）区分“主动回收”与“意外崩溃”，避免正常回收被误判。
2. **队列级截止**：每个 `QueuedJob` 在入队时记录 `enqueuedAt`；`flush()` 跳过/拒绝已超过 `timeoutMs` 的作业并抛 `EngineError('JS_TIMEOUT', ...)`，不再让它们无限等待。派发后的 chunk 预算语义不变。
3. **可观测**：崩溃补位与队列超时各记一条 `recordBlock('sandbox-eval', ...)`（或新增 `sandbox-pool`），detail 只带 `reason/queueMs/slot`，**不带规则正文**（与 R5 的 redaction 方向一致）。
4. **不改**：`terminate` 作为死循环唯一中断手段；worker 复用/回收阈值；`L131` 静态表；返回值语义。

## 后果

**收益**

- 崩溃槽不再永久占位；单 worker 崩溃后池容量在下一拍恢复，不会从 4 悄悄降到 3。
- 排队作业有界，调用方的 `timeoutMs` 对“排队 + 执行”整体有意义；探针的 `bomb.after` 应从 `no-settle-3s` 变为 `rejected(JS_TIMEOUT)`。
- 崩溃/排队都可从 `/api/diag` 的采样环看到，不再“静默”。

**代价**

- 崩溃瞬间可能有少量作业被重复执行（已 reject 的批不会重跑；队列里未派发的会按超时拒绝，不自动重试）。
- `terminate + refill` 会丢掉该 worker 的 jsLib 作用域缓存与 JIT 预热，崩溃后的首批求值变慢（与现有 1000 次回收同量级）。
- 队列级截止需要给 `QueuedJob` 增加字段并改 `flush` 的候选筛选，属于热路径；需用 `#480-b` 的 bench 回归（单次 eval 固定开销 ~0.65ms）确认无可感劣化。

**验收**

- 新增 fixture：`memoryLimitMb: 48` 的 OOM 用例后，第二次 `eval` 在 `timeoutMs+1s` 内返回（当前为永不 settle）。
- 新增 fixture：池全忙时入队 1 个 `timeoutMs: 200` 的作业，200±100ms 内 reject `JS_TIMEOUT`。
- `pnpm -r test` 全量通过；`scripts/probe-sandbox-r25.mts --json` 的 `bomb.poolRecovered` 变为 `true`。

## 替代方案

1. **独立 OS 进程跑规则**：隔离最强，但引擎/服务端/桌面的数据通道（DOM、Cookie、缓存、RPC）都要重做；本轮否决。
2. **只加 `memoryLimitMb` 默认值**：能降低 OOM 概率，但不解决“崩溃后槽位泄漏”；否决为唯一方案。
3. **给每条 `eval` 加宿主侧 `Promise.race` 超时**：实现最小，但作业仍占着队列/槽位，且无法区分“排队”与“执行”；作为决策 2 的补充可以，但不能替代崩溃补位。
4. **崩溃后重启整个进程**：对长驻服务不可接受（会丢所有源的会话/缓存）；否决。

## 修订记录

- 2026-12-18：首版（Proposed）。证据基于 base `8c03861` 与 R25 探针（`scripts/probe-sandbox-r25.mts`）。
- 2026-12-18：**R26 落地**（base `4c869c3`），状态改 `Accepted`。收口结果见下一节。

## R26 收口结果（2026-12-18）

| 决策 | 落点 | 实测（改前 → 改后） |
|---|---|---|
| 1 崩溃即补位 | `onError/onExit` → `onCrash`：`failAll`（保留）→ 摘死槽 `terminate` → `refill` → `flush`；补位失败计入 `__yueduPoolState.refillFailures` 并打 warn | 内存炸弹后 `poolRecovered` **false → true**；崩溃后新作业 `no-settle-3s → 39ms` |
| 2 队列级截止 | `QueuedJob.deadline`（入队即计时）+ `flush` 派发前清扫 + 宿主定时器 `armQueueDeadline`（池全忙时也能按时 settle） | `timeoutMs=1000` 的排队作业：`no-settle-3s → 1001ms reject(JS_TIMEOUT)`；派发后超时仍走原 `terminate` |
| 3 可观测 | 崩溃/补位失败走 `[sandbox-js]` warn + `recordBlock`（沿用 `sandbox-eval`，未新增事件名）；唤起细节只带 `reason` 级别信息 | 池状态字段 `{size, alive, refillFailures}` 可读 |
| 4 不改 | `terminate` 仍是死循环唯一中断手段；返回值、`L131` 静态表、路由判据零改动 | 死循环 **808ms/800ms** 切断、心跳 79 ticks、其后 `6*7` 正常 |

**同轮新增（不在本 ADR 原决策内，评审后补）**

- 日志脱敏（`sandbox/redact.ts` 单一实现，宿主直调、worker 由 `redact.toString()` 注入）：三处日志的凭据串由「原样打印」变为掩码，普通文本（源地址、中文正文）不受影响。
- `sourceLabel` 透传：worker 的 C-5 源身份与 L1 **逐字一致**（缺字段时仍回退字段快照）。
- 主进程池 `memoryLimitMb: 256`（用户授权）：炸弹从「跑完且 RSS Δ≈318MB」变为「worker 被 V8 杀掉、RSS Δ≈4MB」。

**与原决策的偏差**

- 决策 1 原写「用 `WeakSet<Worker>` 区分主动回收与意外崩溃」。实现改用**「已 settle 就不再补位」**这一等价判据：
  超时路径先置 `settled` 再 `terminate`，`exit` 回调进来时 `failAll` 返回 false，不会重复补位；主动回收路径在 `onMessage`
  里已 `cleanup()` 摘掉 `exit/error` 监听。少一个容器，语义相同。
- 决策 3 原写「新增 `sandbox-pool` 事件」，实现沿用现有 `sandbox-eval` 采样环 + 一条 warn，避免把诊断面扩成两套。

