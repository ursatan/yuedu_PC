# #784 · 纯观测：封面失败采样日志 + worker 求值画像

> 2026-11-05 · 只改源码与单测；**未重打 bundle、未重启 3000、未跑 3000 实机**（用户正在录 `wpr` etl）、未写真实库。
> 承接 `#780` 方案③ 与 `#779` 方案 D；两处都只加日志/诊断，判定与行为均未改。

## 一句话

`/api/proxy` 的封面失败现在会按 host 限速打一行 `[proxy-fail]`（补上 status/超时证据）；worker 超时会打一行 `[sandbox-js] JS_TIMEOUT` 画像（`compute` / `host` / `rpcLag`），并把同口径统计写进 `/api/diag` 的 `sandbox-eval` / `sandbox-host` / `sandbox-rpc-lag`。

## 日志长什么样（格式示意；`status` / 数值为示例）

```text
[proxy-fail] host=s3.go2778.com status=- timeout=1 cover=1 ms=20003 u=https://s3.go2778.com/static/tobeimg/LlQE…/rs:fill:300:400:0/g:sm/aHR0cHM6…
[proxy-fail] host=s3.go2778.com status=429 timeout=0 cover=1 ms=812 u=https://s3.go2778.com/static/tobeimg/…
[sandbox-js] JS_TIMEOUT compute=10012ms host=0ms rpcLag=3210ms rpc=80 budget=10000ms jobs=1 code=var _j = JSON.parse(result); if (_j.code !== 200) { throw ne
```

- `status=-`：连接/响应头/响应体超时，拿不到上游状态码；`status=429/404/5xx`：拿到了（**这就是 `#780` 缺的证据**）。
- `timeout=1/0`、`cover=1` 固定字段，`ms` 是进入 `/api/proxy` 到失败的墙钟。
- 采样口径：**每 host 每 60s 最多 5 条**（滑动窗口），40 张/秒的洪峰不会刷屏。
- `[sandbox-js]` 只在**超时**时打；`compute = 墙钟 − 宿主 RPC 处理时长`，`rpcLag = worker 发出 RPC → 宿主收到`（宿主事件循环排队）。`rpcLag` 占 `compute` 比例大 ⇒ 宿主挤占；`compute≈budget` 且 `rpcLag≈0` ⇒ 纯计算到顶。

## 改了什么

| 文件 | 改动 |
|-|-|
| `apps/server/src/proxy-failure-log.ts`（新） | `hostOf` / `isTimeoutLikeError` / 固定格式 / 按 host 60s×5 的采样器 |
| `apps/server/src/index.ts` | `GET /api/proxy` 五处**只调用采样器**：主请求与 UA 补发的 `try/catch`（错误原样 `throw`）、`gateway-502`、`passthrough-4xx`、总 `catch`。`cover≠1` 直接 return |
| `packages/core/src/sandbox/worker-pool.ts` | worker RPC 消息带 `at`；`runChunk` 统计 `hostMs/rpcLagMs/rpcCalls`；超时打 `[sandbox-js]`；慢求值/失败写入 `sandbox-eval`/`sandbox-host`/`sandbox-rpc-lag`；`EngineError.input` 带 `evalMs/hostMs/rpcLagMs/rpc` |

**明确没改**：10s 默认求值闸、detail 75s 预算、`/api/proxy` 20s 上游超时、重试策略（含换 Referer/UA）、熔断计数与 40s 冷却、响应码、源规则、缓存。`#780` 的 404/429/5xx 与 `#779` 的 10s 闸都**没有**被顺手调整。

## 验证

- `pnpm --filter @yuedu/core typecheck`、`pnpm --filter @yuedu/server typecheck`：绿。
- 新增 server 用例 4 条（host 提取 / 格式 / 60s×5 窗口与 host 隔离 / 超时判据）；**server 全量 212/212 通过**。
- 新增 core 用例 1 条（宿主 RPC 慢 300ms 记 `sandbox-host`；`while(true)` 500ms 超时记 `sandbox-eval(timeout)`）；`worker-pool.test.ts` **13/13 通过**；core 全量 **1324 通过 / 0 失败 / 2 取消**（约 460s 总时限边界截断，非本轮用例；本轮两份用例已在单文件跑绿）。
- `pnpm check:docs`：通过（`backlog.md` 7500 以内，超标 0）。

## 行为没变（复核点）

1. `cover≠1`：不采样、不打印、不改任何分支。
2. `cover=1`：最多多一行 `console.warn`（限速），响应码/流/头/错误文案全部原样。
3. 诊断侧只**新增**三个 block kind；普通求值（`compute<100ms` 且成功）不进采样环，不会挤掉 `curl`/`tobeimg` 等旧样本。
4. 超时错误仍是 `JS_TIMEOUT@parse`，只是 `input` 多了画像字段。

## 待重启后验证（本轮不能做）

1. 3000 重启后跑**一轮**哔咔封面（等用户 trace 结束）：确认出现 `[proxy-fail]`，且能区分 404 / 429 / 5xx / 超时；同一 host 60s 内 ≤5 条。
2. 触发一次 content 慢/超时（无需洪峰）：看 `[sandbox-js] JS_TIMEOUT compute/host/rpcLag`，并在 `/api/diag` 的 `blocks` 里看到 `sandbox-eval` / `sandbox-host` / `sandbox-rpc-lag`。
3. 确认正文图片/下载请求（无 `cover=1`）**没有** `[proxy-fail]` 行。
4. 若 `[proxy-fail]` 显示大量 `status=-` 且 `ms≈20000` ⇒ 失败仍以超时为主；若 `status=429` ⇒ 镜像限流，再决定是否加封面并发上限。

## 关联

- `#780` 定性：[2026-11-05-02 · #780](2026-11-05-02-pica-cover-mirror-780.md)
- `#779` 定性：[2026-11-05-03 · #779](2026-11-05-03-pica-content-jstimeout-779.md)
