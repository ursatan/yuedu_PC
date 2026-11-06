# 2026-11-06-01 第 1 天 0-stall 基线 + 封面线上验证（`#795`）

> 2026-11-06 · 轮次 **795**（`node scripts/rounds-index.mjs --next` 返回 795；当日第 1 篇）。
> 用户已手动启动 3000；本轮**不重启、不停服、不写真实库、不改源、不重打 exe**；提交不 push、不 amend。
> 两件事：(A) `#477` 第 1 天 0-stall 基线 4 轮；(B) `#780` 封面功能在**真实运行态**逐条验证。

## 0. 运行态事实（未自行起停）

- `data/server.pid`：`pid=25512`、`port=3000`、`argv=["F:\\yuedu_PC\\apps\\desktop\\server-bundle.mjs"]`、`startedAt=2026-11-06T00:56:36.857Z`（本地 08:56:31）。
- `Get-Process -Id 25512`：`node`，**`PriorityClass=AboveNormal`**，`StartTime=2026/11/6 8:56:31`。
- `Get-NetTCPConnection -LocalPort 3000 -State Listen`：`127.0.0.1:3000` 的 `OwningProcess=25512`。
- `/api/diag` 无顶层 `pid/cpuPriority` 字段 ⇒ PID 取 `server.pid`，优先级取进程属性。`start-server.bat` 默认 `YUEDU_CPU_PRIORITY=above`（经 Job 对象让 fork 子进程同享），进程 `AboveNormal` 即**已生效**。
- `data/stall-report.log` 起始 342,894 字节 / 1,428 行；4 轮结束**新增 `[stall]` 0 条、`recover` 0 条**。

## 1. `#477` 第 1 天基线（4 轮，同一 PID 25512）

跑法：`PROBE776_PID=25512 PROBE776_ROUNDS=4 node tmp/probe776-live.mjs`（本轮把「正文」补进脚本：速读谷 `action:'content'`，每轮换一章 168564→168567）。每轮 = 哔咔 home → category(40 封面, 并发 8) → 哔咔 detail → 速读谷目录(stream) → 速读谷正文。

| 轮 | wall | 封面 ok/fail（总 ms / 单张 max） | 速读谷目录 | 正文 | `[stall]` / `recover` | 进程 ΔCPU | node CPU 采样 avg/max | Pages Input avg/max | Available min |
|-|-|-|-|-|-|-|-|-|-|
| 1 | **59.57s** | 25/15（42.32s / 18.89s） | 4.40s · **2033 章** | **2.08s · 116 段** | **0 / 0** | 6.73s | 0.5% / 4.6% | 491.8 / 2408.6 | 502MB |
| 2 | **36.29s** | 33/7（22.76s / 18.18s） | 4.05s · **2033 章** | **1.62s · 74 段** | **0 / 0** | 3.39s | 0.9% / 7.7% | 515.2 / 2248.8 | 788MB |
| 3 | **27.07s** | 36/4（14.70s / 14.70s） | 3.88s · **2033 章** | **1.49s · 76 段** | **0 / 0** | 2.25s | 0.7% / 7.7% | 544.2 / 3948.4 | 698MB |
| 4 | **25.87s** | 37/3（15.60s / 15.48s） | 3.12s · **2033 章** | **1.56s · 70 段** | **0 / 0** | 2.48s | 0.5% / 3.0% | 115.5 / 706.8 | 748MB |

口径与限制：

- **ΔcpuU**：4 轮均为 0 stall ⇒ 没有 `[stall]` 行 ⇒ **拿不到主线程 `main ΔcpuU`**。表中「进程 ΔCPU」是 `Get-Process TotalProcessorTime` 的 user+sys 差值（每轮前后各取一次），只能做进程级对照，不能等同于 `#773` 的主线程 ΔcpuU。
- **node 采样份额**：`probe776-sample.ps1` 1s 一次 `Process(node*)\% Processor Time`（按该 PID 的实例名对齐），表中为轮内 avg/max。
- 封面失败 15/7/4/3 是**镜像域真实波动**（`s3.go2778.com` 等），不属本轮封面验收；第 1 轮之前已有历史请求，不是严格冷缓存。
- 内存侧：`Pages Input` 峰值 3948/s、`node` 缺页峰值 1063/s、`Available` 最低 502MB，形态与 `#776` 一致；但**全程 0 stall**。

结论：**第 1 天基线 4 轮全部 0 stall**（`[stall]` 0 / `recover` 0），目录 2033 章稳定、正文 70~116 段稳定。`#477` 需要连续 3 天，今天只算第 1 天，**不结案**。

### A/B 复测执行清单（只写步骤，本轮不执行）

1. 用户主动关闭 **msedge + Trae CN**（`CrossDeviceService` 另记一项）；确认 3000 仍在监听。
2. 记录当前 `server.pid` 与 `PriorityClass`，用同一命令跑 4 轮，作为 **A（above）**。
3. 用户用 `start-server.bat off` 重启 3000（**必须用户操作**，本轮代理不自行重启），再跑同一 4 轮，作为 **B（off）**。
4. 对比 A/B：wall、`nodeCpu` avg/max、`Pages Input`、`[stall]/recover`、目录/正文耗时。
5. 复测完恢复 `start-server.bat above`。
6. 若 A/B 仍 0 stall，继续按天累计；**连续 3 天 0 stall** 才给 `#477` 结案。
7. 全程不写真实库、不改源、不重打 exe。

## 2. 封面功能线上验证（`#780` / `#793`）

受控上游：`tmp/probe795-upstream.mjs` 在 `127.0.0.1:18080~18085` 监听；`/hang` **只收请求、不回响应头**（测响应头预算），`/ok` 立即回 1x1 PNG。端口不同 = 熔断器里不同的 `host` 键，互不污染。

| # | 验收项 | 结果 | 实测证据 |
|-|-|-|-|
| B1 | 超时分档 cover=1→10s / retry=1→10s / 普通→20s / range→60s | **PASS** | 客户端 wall：cover 组 10,257~10,350ms；retry 10,212ms；普通 20,230ms；range 60,228ms。`[proxy-fail]` ms 见下 |
| B2 | cover=1 不计域名熔断，连续失败不打「域名熔断」 | **PASS** | 8 连发全 10.2s 超时；`493`-行日志全部 `cover=1 breaker=exempt`；`diag.traffic` 该域 `fails=0 / breakerOpen=false`，`breakers.open=0 trips=0`；`域名熔断…18084` **0 条** |
| B3 | 熔断开启期封面仍能发出（`bypassBreaker`），且用独立域内闸门 | **PASS** | 18085 被 6 个普通超时打成 `breakerOpen=true limit=0`；同期普通请求 **15ms 500**（直接拒），`cover=1` **24ms 200**；受控上游访问日志确实收到该请求 |
| B4 | 前端重试 URL 带 `&retry=1&_r=N`，重试按 10s 档 | **PASS（链路+档位）** | 源码 `return \`${base}&_r=${n}&retry=1\``；`apps/web/dist` 同一表达式；服务端 `retry=1` 实测 10,212ms。**未真实点 UI「重新加载」按钮**（见 §2.5 限制） |
| B5 | `#793` 默认封面（dist 新构建时选图/预览/清除回内置） | **部分通过** | dist 构建时间 20:52:33 晚于 `SettingsView.vue` 20:50:23，且含 `默认封面图片`/`[default-cover]`；线上设置→外观→封面区块三按钮+预览**已实测可见**；**选图/预览变化/清除回内置未自动化**（见 §2.5）；纯逻辑单测 **5/5** |

### 2.1 B1：分档实测（`[proxy-fail]` 原文 + wall）

```
[proxy-fail] host=127.0.0.1:18080 status=- timeout=1 cover=1 breaker=exempt ms=10206 u=http://127.0.0.1:18080/hang?i=0
[proxy-fail] host=127.0.0.1:18080 status=- timeout=1 cover=1 breaker=exempt ms=10204 u=http://127.0.0.1:18080/hang?i=1
[proxy-fail] host=127.0.0.1:18080 status=- timeout=1 cover=1 breaker=exempt ms=10203 u=http://127.0.0.1:18080/hang?i=2
[proxy-fail] host=127.0.0.1:18080 status=- timeout=1 cover=1 breaker=exempt ms=10202 u=http://127.0.0.1:18080/hang?i=3
[proxy-fail] host=127.0.0.1:18080 status=- timeout=1 cover=1 breaker=exempt ms=10201 u=http://127.0.0.1:18080/hang?i=4
```

- 第 6 条被 `coverFailureSampler` 的「每 host 60s 最多 5 条」限流丢弃；客户端侧 6 条全为 `10257/10260/10258/10257/10257/10350ms`。
- `retry=1`：未打印 `[proxy-fail]`（采样只记 `cover=1`），客户端 wall **10,212ms**。
- 普通代理：wall **20,230ms**；`range`（请求头 `Range: bytes=0-1`）：wall **60,228ms**。
- 四档实测落点 ≈ 10.2s / 10.2s / 20.2s / 60.2s，与 `proxy-timeout.ts` 的 `10_000 / 20_000 / 60_000` 对齐。

### 2.2 B2：`cover=1` 连续失败不计熔断

8 个并发封面打 `127.0.0.1:18084/hang`，全部 10.2s 超时：

```
[proxy-fail] host=127.0.0.1:18084 status=- timeout=1 cover=1 breaker=exempt ms=10214 u=http://127.0.0.1:18084/hang?b2=0
[proxy-fail] host=127.0.0.1:18084 status=- timeout=1 cover=1 breaker=exempt ms=10213 u=http://127.0.0.1:18084/hang?b2=1
[proxy-fail] host=127.0.0.1:18084 status=- timeout=1 cover=1 breaker=exempt ms=10213 u=http://127.0.0.1:18084/hang?b2=2
[proxy-fail] host=127.0.0.1:18084 status=- timeout=1 cover=1 breaker=exempt ms=10212 u=http://127.0.0.1:18084/hang?b2=3
[proxy-fail] host=127.0.0.1:18084 status=- timeout=1 cover=1 breaker=exempt ms=10210 u=http://127.0.0.1:18084/hang?b2=4
```

（同上，第 6~8 条被采样限流丢弃。）

`/api/diag` 同步读数：

```json
{"domain":"127.0.0.1:18084","inFlight":0,"limit":10,"breakerOpen":false,"fails":0}
```

`breakers.open` 在 B2 读数时为 **0**（唯一一次 `trips+1` 发生在之后的 B3）。

`data/server.log` 中 `域名熔断.*18084` = **0 条**；同一时段 18085 的熔断行见 §2.3，说明「不打熔断」只在封面路径成立。

### 2.3 B3：熔断开启期，普通被拒、封面照发

6 个**普通**代理（无 `cover`/`retry`，`Accept: */*`）打 `127.0.0.1:18085/hang`，20.2s 同时超时 ⇒ 熔断：

```
[net-guard] 域名熔断：127.0.0.1:18085 连续 6 次失败（timeout）⇒ 全局暂停 40s，之后以并发 3 半开恢复
```

随后同一 host：

- 普通请求 `/ok?...`：`{"ms":15,"status":500}` —— 熔断剩余冷却 > 20s 预算，直接失败不空转。
- `cover=1` 请求 `/ok?...&cover=1`：`{"ms":24,"status":200}` —— 照常发出并成功。
- 受控上游访问日志（证明请求真的出了网，不是缓存）：

```
2026-11-06T01:10:40.760Z port=18085 method=GET url=/ok?during=cover&t=1793927440758 range=- accept=*/* ua=Mozilla/5.0 (Linux; Android 14; Pixel 8)
```

- 同期 `diag.traffic` 该域仍 `breakerOpen=true limit=0` ⇒ cover 走的是 `host|bypass` 独立闸门（`traffic.ts` 的 `domainTotalGate/domainPoolGate`），**不占普通域内配额**；全局并发/RPS 仍照常约束。

### 2.4 B4：前端重试链路

[ReaderOverlay.vue](file:///f:/yuedu_PC/apps/web/src/components/ReaderOverlay.vue#L1152-L1159)：

```ts
return `${base}&_r=${n}&retry=1`;
```

`apps/web/dist/assets/index-y9imZ0Ta.js` 中同一表达式：`...`${Ue}&_r=${rt}&retry=1``。服务端 `retry=1` 档实测 **10,212ms**（§2.1）。结论：URL 构造正确，重试确实落 10s 档。

**限制**：本轮没有真实驱动浏览器点「↻ 重新加载」按钮（需要先制造一张正文图失败态）；只验证了「前端会生成这个 URL」+「该 URL 在服务端按 10s」。

### 2.5 B5：`#793` 默认封面

- dist：`apps/web/dist/assets/index-y9imZ0Ta.js` 等 **2026-11-05 20:52:33**；`SettingsView.vue` **20:50:23**；`#793` 提交 **20:55:11** ⇒ dist 晚于源码写入，包含新构建（未为此重建）。
- dist 内含 `默认封面图片` 文案与 `[default-cover]` 自定义读取失败回落日志，说明新逻辑在包里。
- 线上实测（浏览器自动化，设置→外观→封面）：**`默认封面图片` 标题、`选择图片…`、`恢复默认`、`清除` 三按钮、封面预览缩略图全部可见**；未设自定义图时后两个按钮为禁用态（符合 `hasCustomCover` 逻辑）。
- 纯逻辑单测：`npx tsx --test apps/web/tests/default-cover.test.ts` **5/5 pass**（校验/优先级/损坏回落/清除回内置）。
- **未做到**：真实「选本地图片 → 预览变化 → 清除回内置图」三步没有自动化跑通。原因：本机没有可设 `<input type=file>` 的浏览器驱动（playwright/puppeteer 均未安装），本轮也不允许为此重建 dist / 起新工具链；UI 侧只验到控件与预览位存在。

## 3. 交付边界

- 未改源、未写 `data/yuedu.db`、未重打 exe；未重启/停 3000。
- 临时脚本与受控上游只在 `tmp/` 与本轮验证用，不进入产品代码。
- 本轮提交不 push、不 amend。
</content>
