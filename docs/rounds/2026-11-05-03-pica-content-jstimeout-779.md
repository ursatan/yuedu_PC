# #779 · 哔咔 `content` `JS_TIMEOUT@parse`：源脚本 / 引擎预算 / 队列挤占 归因

> 2026-11-05 · 只读：未改代码、未重打 bundle、未重启 3000、未发新请求、未写真实库。轮次 `#779`（`rounds-index --next` 当前 `#784`）。
> 现场：`data/server.log` 2026-11-04T14:44:50–14:45:25Z（22:44–22:45 本地，777 窗口）；源规则 `https___picaapi.picacomic.com____`（`readOnly` 查询 `data/yuedu.db`）。

## 1. 结论（三选一 + 组合）

| 候选 | 判定 | 依据 | 置信度 |
|-|-|-|-|
| **源侧脚本自身超时/死循环** | **否** | 内容规则无 `java.ajax`，纯计算；同窗口**另有 attempt 正常跑完**并输出 `PICADIAG v84 图数=40`（`server.log:11697`）⇒ 规则非确定性失败；且 `JS_TIMEOUT` 只由 worker 池产生（L1 是 `L1_TIMEOUT`） | 高 |
| **引擎预算（worker 求值上限）** | **是，主因** | 内容规则不含 HTTP ⇒ `js.ts:6410` **不给** `timeoutMs`，落到池默认 **10s**（`worker-pool.ts:3981`）。`#769` 的 75s 只在 `action==='detail'`（`hub.ts:2482`），**content 不适用** | 高 |
| **HTTP/域名队列挤占** | **否** | 封面在 `s3.go2778.com`、content/detail 在 `picaapi.picacomic.com`；池也分开（content 走 `content` 池，detail/封面走 `detail` 池），`globalMaxConcurrent=180` 未触顶；且 worker 的**排队时间不计入**求值预算（`runChunk` 派发时才起 deadline） | 高 |
| **宿主 RPC / worker 槽挤占（放大器）** | **可能是组合项** | content 对 40 张图逐张调 `picac_imgUrl → picac_parseThumb`，其中 `Packages…Base64.decode`、`new Packages.java.lang.String`、`source.get` 都是宿主同步 RPC；同一时刻主机正被 40 封面请求 + 图片解密占据 ⇒ RPC 排队拉长「实际耗时」。若暂停返还口径覆盖不全，就会以 `JS_TIMEOUT` 收尾 | 中（需 diag 佐证） |

**一句话**：这是**引擎侧 worker 的 10s 纯计算预算**到顶，不是 75s detail 预算、也不是源脚本死循环；封面洪峰期的**宿主 RPC 排队**是可疑放大器（组合项），HTTP 队列挤占可以排除。

## 2. 判定依据（逐条可复核）

1. **错误码来源**：`JS_TIMEOUT` 只在 [worker-pool.ts](file:///f:/yuedu_PC/packages/core/src/sandbox/worker-pool.ts#L4170-L4185) 抛；L1 路径抛的是 `L1_TIMEOUT`（[js.ts](file:///f:/yuedu_PC/packages/core/src/selector/js.ts#L746-L753)）⇒ 走的是 worker。
2. **10s 而不是 20s**：`const httpTimeoutMs = opts.syncTimeoutMs ?? 15_000; …(HTTP_API_RE.test(code) ? { timeoutMs: httpTimeoutMs + 5_000 } : {})`。哔咔 `ruleContent.content` 首行是 `JSON.parse(result)`，**没有** `java.ajax/java.get/…` ⇒ 不加 5s，落 `defaultTimeoutMs = 10_000`。错误文本里的 `var _j = JSON.parse(result);` 只是 `rule` 前 60 字（`code.slice(0,60)`），**不是**卡在 JSON.parse。
3. **75s 不适用**：`actionBudgetMs = action === 'detail' ? max(timeoutMs, 75_000) : timeoutMs`；content 仍用宿主 `timeoutMs=60_000`（ctx 级行动预算），但 ctx 预算管不到 worker 的 10s 求值闸——**先到者生效**。
4. **时长对齐**：`server.log:11694` `src… content 已 8s`（stall 打印）→ `11695` 立即报 `JS_TIMEOUT@parse` ⇒ 总时长约 10s，与池默认吻合；而 75s/60s 预算都远未到。
5. **规则可完成**：`server.log:11697` 同窗口 `PICADIAG v84 图数=40 池数=10`（说明 40 张图 URL 生成完毕、规则执行到底）⇒ 排除「源脚本必挂」。
6. **非网络熔断**：11-04 当天 `picaapi.picacomic.com` **0 次**域名熔断（三条 picaapi 熔断都在 11-03，`server.log:8078/10386/10453`）；s3 的熔断（14:45:04Z）只暂停封面镜像域，不挡 content 的 picaapi 请求。

## 3. 需要实机复现才能定的（“待复现”部分）

1. **一次单章 content** 的 `evalMs` 与路由（worker vs L1）：跑 `/api/diag` 或临时 `console.log`（不改代码可用现有 `blocks`/`[stall]` 的 `worker` 计数近似）。
2. **宿主 RPC 排队**是否计入暂停返还：同一 40 图内容 + 同时 40 封面洪峰，采 `[stall]` 的 `freeze/sandbox:post` 与 worker 计数（`worker-spawn`/`n`）；若暂停返还正常仍报 10s，则 10s 是真计算。
3. **40 图 × Base64 解码**的单次耗时：本机脱网 mock 40 张 `tobeimg` 路径跑 `picac_imgUrl`，看纯计算 ms（预期 ≪1s）；若 >5s，说明 worker 侧 Java shim 的 Base64 实现异常。

## 4. 最小改法（未落地，等拍板）

| # | 改法 | 改动量 | 风险 |
|-|-|-|-|
| A | 在 `js.ts` 给「纯计算但批量重」的规则一个**显式 20s**（如 engine 传 `computeTimeoutMs`，或 content/stage 白名单），不动死循环默认 10s 保护 | ~10 行 + 2 用例 | 死循环脚本多占 10s worker；池小的话会拖慢其他求值 |
| B | 把 **`Packages.*` / `source.get` 等宿主 RPC** 也纳入「含 RPC 脚本」判定（`HTTP_API_RE` 旁加一条规则），使 `timeoutMs = 15s+5s` | ~5 行 + 回归锁 | 放宽面较大（多数源都用 Packages），需按源灰度和开关 |
| C | **源侧减重**（非引擎）：`picac_coverMode(SRC)` 在规则开头取一次传入，避免每张图 1 次 `source.get`；40 张变 1 次 | 改源规则 | 源规则升级需重新导入；不改引擎 |
| D | 维持现状，仅在诊断层标注「10s 纯计算」并输出 `evalMs`（把误判成本降下来） | 日志 | 无 |

建议顺序：**D 先补证据 → C（若 RPC 排队是主因）→ A（若确为纯计算到顶）**。不要在未复现前直接把全局默认从 10s 抬高（会把死循环保护一起放宽）。

## 5. 与 `#780` 的关系

- 两条现场同一窗口，但**不同域、不同池**：封面 `s3.go2778.com`（`low` 优先、图片代理），content `picaapi.picacomic.com`（`content` 池）。s3 的 40s 熔断**不会**直接挡 content 请求。
- 共同压力是**宿主资源**（主线程图片解密 + 40 封面 RPC），这也解释了为什么 `#780` 的封面洪峰与 `#779` 的 JS 超时在时间上重合，但因果链是「资源挤占 → RPC 排队 → 10s 计算预算到顶」，而不是「熔断 → content 被拒」。

## 6. 本轮未做

- 未改 `packages/core/src/selector/js.ts`（另一会话 D1 正在改该文件及其测试）；未跑任何新请求；未重打 bundle、未重启 3000。
