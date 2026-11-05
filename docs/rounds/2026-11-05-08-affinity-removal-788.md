# `#788` `#784` 自证（`[proxy-fail]`）+ 绑核彻底移除

> 本轮两件事，按用户指定顺序：① 查清「合成的上游 500 为什么不落 `[proxy-fail]`」并线上实证；② 按用户决定彻底移除 `YUEDU_CPU_AFFINITY`（只保留 `YUEDU_CPU_PRIORITY` + Job 对象）。

## 1. `#784`：合成失败必须打出 `[proxy-fail]`

### 1.1 定位：不是采样逻辑，是运行中的 bundle 早于代码

按用户列的五条假设逐项排查：

| 假设 | 结论 | 依据 |
|---|---|---|
| `cover` 判定没走进去 | 否 | `index.ts` 里 `req.query.cover === '1'`，请求确实带 `cover=1` |
| `formatCoverFailure` 调用点漏了 | 否 | 5 个调用点齐全：首次请求抛错 / UA 补发抛错 / `gateway-502` / `passthrough-4xx` / 最终 catch |
| 每 host 60s ≤5 条的窗口吃掉样本 | 否（单请求不可能被吃掉） | 窗口只在第 6 条起返回 `null` |
| 采样器重启后未初始化 | 否 | `coverFailureSampler` 是模块级单例，随 bundle 加载即创建 |
| 只有某一类超时路径才进 | 否 | 500 走 `gateway-502` 分支，与超时无关 |

**真因**：线上进程加载的是 `#784` 合并前的旧产物。证据：

- `apps/desktop/server-bundle.mjs` mtime = **2026-11-04 20:54:32**；
- `Select-String -Pattern 'proxy-fail','formatCoverFailure'` 命中 **0 条**（源码 `apps/server/src/proxy-failure-log.ts` 与调用点在，但没进旧 bundle）；
- 重建后同一命令命中 **4 条**，文件 `19.4MB → 19.6MB`。

即：`#784` 的代码在源码里一直是对的，只是**跑着的 3000 用的是旧 bundle**，所以合成 500 静默。上一轮把它记成「采样桶边界待查」是误判。

### 1.2 顺带加固：把「该不该记」抽成纯函数

`index.ts` 原本只有一句 `if (!isCoverRequest) return;`，无法单测「2xx 不打印 / `cover≠1` 不打印」。现抽到 `proxy-failure-log.ts`：

```ts
export function shouldNoteCoverFailure(input: { cover: unknown; status?: number; hasError: boolean }): boolean {
  if (input.cover !== '1') return false;
  if (typeof input.status === 'number') return input.status >= 400;
  return input.hasError;
}
```

`noteProxyFailure` 改用它；行为与 `#784` 一致（只多挡住「调用点顺手传了 2xx」这种不该记的形态），没有改重试/熔断/超时/响应码。

### 1.3 线上实证（3000 真实路径，pid 26640，重建后重启）

启动：`start-server.bat above`，`[cpu] pid=26640 priority=AboveNormal scope=job(+children) cores=4`。

真实日志原文（`tmp/console-above.err.log`，`console.warn` 走 stderr）：

```
[proxy-fail] host=httpbin.org status=500 timeout=0 cover=1 ms=1067 u=https://httpbin.org/status/500
[proxy-fail] host=127.0.0.1:3999 status=- timeout=1 cover=1 ms=20227 u=http://127.0.0.1:3999/hang
```

逐条对照用户要求的五种口径：

| 口径 | 做法 | 结果 |
|---|---|---|
| 显式 500 打印 `status=500` | `cover=1` 打 `https://httpbin.org/status/500` | 客户端 502，日志落 `status=500`（上一行） |
| 超时打印 `status=-` | 本地 stub `127.0.0.1:3999` 接受连接但永不回响应头 | 20s 响应头预算触发，落 `status=- timeout=1`（上一行） |
| 同 host 60s 超 5 条被限流 | `cover=1` 对 `localhost:3997/500` 连打 7 次 | 7 次都回 502，`[proxy-fail]` **只落 5 行**（第 6/7 条丢弃） |
| 2xx 不打印 | `cover=1` 打 `https://httpbin.org/status/200` | 客户端 200，日志行数 `1 → 1`（无新增） |
| `cover≠1` 一律不打印 | 不带 `cover` 打同一个 500 上游 | 客户端 502，日志行数不变 |

### 1.4 单测清单（`apps/server/src/__tests__/proxy-failure-log.test.ts`，8/8 通过）

1. `hostOf`：域名 / IP / 端口保留，非法 URL 给空串；
2. `shouldNoteCoverFailure`：`cover` 缺失 / `'0'` / `'true'` / 数组形态一律 `false`；
3. `shouldNoteCoverFailure`：`200` / `204` / `301` 一律 `false`（2xx 不打印）；
4. `shouldNoteCoverFailure`：`500` / `429` → `true`；无状态码时只有 `hasError` → `true`；
5. `formatCoverFailure`：超时 `status=- timeout=1`；显式 `500` → `status=500`；`429` → `status=429`；
6. sampler：同 host 第 6 条起 `null`，60s 窗口滑出后恢复，不同 host 独立；
7. `isTimeoutLikeError`：`BODY_DEADLINE` / `UND_ERR_HEADERS_TIMEOUT` / 中文「超时」为真，`ECONNRESET` / `HTTP 429` 为假；
8. 纯函数串联：`cover=1` + 超时 → 真行含 `status=-`；`cover≠1` / 2xx → 一行不出。

### 1.5 `#780` 后续取证靠哪条路径

- 封面池请求本身就带 `cover=1`（前端封面 `<img>` 走 `/api/proxy?…&cover=1`），所以**不需要额外开关**：正常刷哔咔详情页，失败的上游会在 `data/server.log` / 控制台按 host 限速落下 `[proxy-fail]`。
- 判读：`status=429` ⇒ 镜像限流（换镜像/降并发）；`status=5xx` ⇒ 上游/中转故障；`status=- timeout=1` ⇒ 连接/响应头/响应体预算打满（再看 `ms` 落在 20s 还是 60s 预算）；`status=404` ⇒ 图确实没了。
- 注意每 host 60s 最多 5 行：40 张同 host 的洪峰只会看到前 5 条，足以判断「这一批是什么状态」。

## 2. 绑核彻底移除（按用户决定）

### 2.1 结论

`#787` 的受控 A/B 已判绑核无收益（份额 2.61% vs 2.75%、目录 3.51s vs 3.44s，均在噪声内）；用户判定「一般软件不做绑核」，**移除该功能**，不留可选开关。

### 2.2 `start-server.bat` 移除前后差异要点

| 位置 | 移除前 | 移除后 |
|---|---|---|
| `#787` 注释块 | 讲「priority / affinity」两个开关，含 `0x1..0xf`、`0x7` 三核示例 | 只讲 `YUEDU_CPU_PRIORITY`；末尾一句「`#788`: CPU affinity was measured to give no gain and was removed」 |
| 变量段 | `if not "%YUEDU_CPU_AFFINITY%"=="" set "YUEDU_CPU_LAUNCH=1"` + `rem  Pin example … 0x7` | 两行全删；`YUEDU_CPU_LAUNCH` 只看优先级 |
| 横幅 | `cpu = priority=above affinity= (job object; …)` | `cpu = priority=above (job object; child processes inherit)` |
| `:run` 调用 | `… -Priority "%YUEDU_CPU_PRIORITY%" -Affinity "%YUEDU_CPU_AFFINITY%"` | `… -Priority "%YUEDU_CPU_PRIORITY%"`（不再传亲参） |

保留不变：`YUEDU_CPU_PRIORITY`（默认 `above`，可 `off|normal|above|high`）、首参覆盖（`start-server.bat off|above`）、Job 对象（让 fork 子进程同享优先级）、`off` 时直接跑 node 的旧路径。

### 2.3 `scripts/run-node-cpu.ps1` 移除内容

- 删 `-Affinity` 参数、`0x`/十进制解析（`$affMask` / `$affText`）；
- `MakeJob(int prioClass)` 只设 `JOB_OBJECT_LIMIT_PRIORITY (0x20)`，不再设 `JOB_OBJECT_LIMIT_AFFINITY (0x10)`；
- 回退分支删 `ProcessorAffinity` 赋值与「子进程不继承亲和」警告；
- `[cpu]` 行改成 `[cpu] pid=… priority=… scope=… cores=…`（`cores=` 只是 `[Environment]::ProcessorCount` 的日志上下文，不限制任何东西）；
- 结构体里的 `Affinity` 字段保留（Windows `JOBOBJECT_BASIC_LIMIT_INFORMATION` 的 ABI 布局，不能删），但**没有任何亲和调用**。

### 2.4 回归读数

| 场景 | 启动横幅 | `[cpu]` 行 | `Get-Process` |
|---|---|---|---|
| `start-server.bat off` | `cpu = untouched (no priority override)` | 不打印（helper 未参与） | `PriorityClass=Normal`、`ProcessorAffinity=15` |
| `start-server.bat above` | `cpu = priority=above (job object; child processes inherit)` | `[cpu] pid=26640 priority=AboveNormal scope=job(+children) cores=4` | `PriorityClass=AboveNormal`、`ProcessorAffinity=15` |
| fork 子进程（helper + `tmp/cpu-selftest-parent.mjs`） | — | `[cpu] pid=10128 priority=AboveNormal scope=job(+children) cores=4` | 父 `10128` / 子 `6668` 均 `AboveNormal`，`ProcessorAffinity=15` |

- `off` / `above` 两档都能起、3000 正常监听；
- 全仓 `YUEDU_CPU_AFFINITY` / `ProcessorAffinity` / `0x7` 的 grep 只剩历史文档与结构体字段，无任何亲和调用；
- `pnpm check:docs` 通过（见提交前校验）。

## 3. 留痕

- 代码：`apps/server/src/proxy-failure-log.ts`（+`shouldNoteCoverFailure`）、`apps/server/src/index.ts`（`noteProxyFailure` 改判据）、`apps/server/src/__tests__/proxy-failure-log.test.ts`（8 条）；`start-server.bat`、`scripts/run-node-cpu.ps1`（删亲和）。
- 产物：重建 `apps/desktop/server-bundle.mjs` / `dom-worker.mjs` / `batch-child.mjs`（`node apps/desktop/build-server.mjs`）。
- 探针（tmp，不提交）：`tmp/stub-784.mjs`（:3999 挂起、:3997 立即 500）。
- 文档：本文 + `2026-11-05-07-cpu-priority-787.md`（加「亲和已移除」标记）；`docs/live/backlog.md` `#477` 行同步。
- 运行态：3000 已用 `above` 重启并在监听；未改引擎、未写真实库。
