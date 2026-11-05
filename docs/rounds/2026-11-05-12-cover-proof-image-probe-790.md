# `#790` 真实取证轮：`#780` 封面 + `#782` 冷规则首图 worker（`#759` 残留）

> 2026-11-05 · 轮次 **790**（`node scripts/rounds-index.mjs --next` 返回 790；今日 `01`~`11` 已被其它会话占用，本文是当日第 12 篇）。
> 按用户要求的顺序：**先只测不改**（`#780` 真实封面取证 + `#779` diag 读数）→ **后改代码**（`#782`）。文档在测量与实现都完成后一次性落盘，避免与其它会话抢 `docs/rounds` 和 `backlog.md`。
> 运行态：3000 以 `above` 跑着，`#784` 之后重建的 bundle 已生效；封面全部走**真实页面**，**未人为制造失败**。

## 1. 结论（先看这个）

| 问题 | 结论 |
|-|-|
| `#780` 这轮有没有拿到真实失败码？是什么码？ | **拿到了，全是超时**：`data/server.log` 落 **5 行** `[proxy-fail]`，**全部 `host=s3.go2778.com status=- timeout=1 cover=1`**；**没有 404 / 429 / 5xx**。客户端侧同轮 **27 成 / 13 败**。 |
| 超时是多长的预算？ | `ms = 10.6 / 11.5 / 15.0 / 16.5 / 23.1s` ⇒ 落在 **20s 响应头预算**附近（最短两条 ~10.6s 与 10s 连接超时同量级），**不是 60s 体预算**。 |
| 失败 URL 形态 | 采样与枚举到的 40 张全是 `…/rs:fill:300:400:0/g:sm/<base64>`；**本轮没有** `_288x384` / `_600x800` 形态。 |
| `#779` 三个 sandbox block | `sandbox-host`、`sandbox-eval` **已真实触发**且字段（`kind/n/totalMs/maxMs`）正确；`sandbox-rpc-lag` **已注册未触发**（窗口内 rpc 延迟 <100ms）。 |
| `#782` | 实施**方案 B**（探测与下移合并为一次 worker 调用）：慢函数最坏主线程块 **3004ms → 32ms**，4 张总耗时不变（12010 → 12015ms）。 |

## 2. `#780` 真实取证（只读，未发合成请求）

### 2.1 做法

- 复用 `tmp/probe787-ab.mjs`（真实哔咔页面：分类页 → 详情 → 等 40 张封面加载完），参数 `PROBE787_LABEL=780 PROBE787_ROUNDS=1 PROBE787_SPINNERS=0`；
- 只跑 **1 轮**：客户端计数 `ok=27 fail=13`、封面阶段 `≈58.47s`、单张最慢 `23.09s`，已满足「至少一次失败样本」，未再追加轮次；
- 服务端证据取自 `data/server.log`（TTY 启动使 `installOffloadedLogSink` 生效）。

### 2.2 `[proxy-fail]` 原文（5 行，全量）

```
[proxy-fail] host=s3.go2778.com status=- timeout=1 cover=1 ms=15046 u=https://s3.go2778.com/static/tobeimg/XzRWgEtlu6Vrx0qS1C5f2FqgvI2vLF5nu6qSxGhKRW8/rs:fill:300:400:0/g:sm/aHR0cH
[proxy-fail] host=s3.go2778.com status=- timeout=1 cover=1 ms=10663 u=https://s3.go2778.com/static/tobeimg/raKab8K8XLGl2K1Ou37lgzRbETtq8R9AmN4eYYwAlIM/rs:fill:300:400:0/g:sm/aHR0cH
[proxy-fail] host=s3.go2778.com status=- timeout=1 cover=1 ms=16487 u=https://s3.go2778.com/static/tobeimg/KFa3RB8a1ZTv_2EU3ENIWynne2-pUF8EE0ITB7VIfXQ/rs:fill:300:400:0/g:sm/aHR0cH
[proxy-fail] host=s3.go2778.com status=- timeout=1 cover=1 ms=23060 u=https://s3.go2778.com/static/tobeimg/Cw7vo6AS9xlZMaDFfOJP_dY3z52Trw8iCuX0bS7He9g/rs:fill:300:400:0/g:sm/aHR0cH
[proxy-fail] host=s3.go2778.com status=- timeout=1 cover=1 ms=11458 u=https://s3.go2778.com/static/tobeimg/6KmuvGBdtupFmt7DRH3qKWpJyv6egupvNUaKPdlkahY/rs:fill:300:400:0/g:sm/aHR0cH
```

### 2.3 按用户要求的四类汇总

| 类别 | 行数 | 说明 |
|-|-|-|
| `status=-`（超时） | **5 / 5** | 全部 `timeout=1`；`ms` 10.6–23.1s，无 60s 体预算样本 |
| `429` | **0** | 采样与 `[proxy] 上游 4xx` 均无 429 |
| `5xx` | **0** | 同上 |
| `404` | **0** | 404 会走「换 Referer 重试」并必留 `[proxy] 上游 404` 日志，本轮 0 条 |

- 采样上限：`createCoverFailureSampler` 每 host **60s 最多 5 行**，所以 13 次失败只留下 5 行；**不代表只失败 5 次**。
- 形态来源：全部 `s3.go2778.com`，全部 `rs:fill:300:400:0/g:sm` ⇒ 失败面集中在镜像站这一种封面规格。
- 附带观察：本轮 13 败**没有**再打新的 s3 熔断行（最近两条 s3 `[net-guard] 域名熔断` 是更早的轮次）；与「成功穿插导致连续失败计数被重置 / 60s 时间窗滑出」一致，也再次说明此前「40s 全局暂停」的文案会误导（实际是**按域名**冷却）。

### 2.4 判读

- 既有 `#780` 结论里的「404 排除」继续成立；本轮把「429/5xx vs 超时」这一格补上了**真实样本**：**没有限流/上游 5xx 证据，就是取不到响应（挂起直到超时）**。
- 影响面：拖慢同批封面的墙钟（最坏 ~58s），不拖累 `picaapi` 的详情/正文（不同域名）。
- `#780` 不再需要「再造失败」，后续按 `[proxy-fail]` 自然采样即可。

## 3. `#779` 侧：diag 的 sandbox block

测量阶段读 `/api/diag`：

| block | 状态 | 读数 |
|-|-|-|
| `sandbox-host` | **已触发** | `n=5`、`maxMs≈1378` |
| `sandbox-eval` | **已触发** | `n=1`、`188ms` |
| `worker-spawn` | 已触发（原有） | `n=4` |
| `sandbox-rpc-lag` | **已注册未触发** | 阈值 100ms，窗口内无超阈样本 |

- 字段形态为 `kind / n / totalMs / maxMs`，与 `recordBlock` 一致；`blocksText` 走同一条渲染。
- 该轮 content 虽然有 `NETWORK@request` 错误，但 sandbox 统计确实采到了 ⇒ 「`JS_TIMEOUT@parse` 的画像已落」这句可以保留。
- 复核时进程已重启（pid 20260）：`blocks=[]`、`net.requests=0` ⇒ 这些计数是**进程内累计**，重启归零属预期，不是登记失效。

## 4. `#782` 现状复核：那个「唯一一次」到底多贵

`YUEDU_IMAGE_DECODE_WORKER=auto` 的旧判据是「图 ≥512KB 或该函数在 **L1** 实测 ≥80ms」：

- 要判「慢」，就必须先在主线程同步跑一次 —— 慢函数的首图会完整吃掉这 3s 级阻塞；
- 实测最坏场景（4 张 400KB 密文、解密 `while(Date.now()-t<3000)`、解出约 1MB）：**maxMainGap=3004ms**，每进程（准确说每个未进缓存的解密函数）各一次；
- 结论：这不是「有界小抖动」，而是**与最慢单张解密等长的一次主线程冻结**，正是 `#759` 的残留。

## 5. 三个方案与实测（沿用 1MB + 3s×4）

`tmp/bench-782.ts`（探针，不提交）：4 张 400KB 输入、解密烧 3s，5ms 心跳量最大主线程间隔；另用 30ms 便宜函数做对照。

| 场景 | 方案 | 最大主线程块 | 4 张总耗时 | L1 / worker |
|-|-|-|-|-|
| 慢 3s×4 | **old（#782 前）** | **3004ms** | 12010ms | 1 / 4 |
| 慢 3s×4 | **new（方案 B，已实施）** | **32ms**（另一轮 22ms） | 12015ms | 0 / 5 |
| 慢 3s×4 | 方案 A（一律 worker） | 58ms（另一轮 37ms） | 12012ms | 0 / 5 |
| 快 30ms×4 | **old** | 0ms | 124ms | 4 / 1 |
| 快 30ms×4 | **new（方案 B）** | 19ms（另一轮 15ms） | 126ms（另一轮 124ms） | 3 / 2 |
| 快 30ms×4 | 方案 A | 18ms | 138ms（另一轮 131ms） | 0 / 5 |

### 5.1 方案逐条

| 方案 | 做法 | 最坏块 | 代价 / 语义风险 |
|-|-|-|-|
| **A 静态预判 + 一律下移** | 「有解密规则 + 图源大」⇒ 首次就 worker，主线程只跑极小探测图 | 58ms | **无正确性风险**；但便宜函数被迫全走 worker：30ms 场景 124→138ms，`#759` 实测单张 13→42ms ⇒ 白花跨线程；「图源体型大」的静态特征需要按源/规则判断，容易误判 |
| **B 探测与下移合并（已选）** | 冷规则首图**直接**在 worker 跑，返回值照常使用；只把这次**往返墙钟**记成样本（≥80ms ⇒ slow 续用 worker；<80ms ⇒ fast 回 L1） | **32ms** | 无正确性风险（解密结果仍由同一段脚本产出）；唯一差异是快函数首图多一次往返（毫秒级）。worker 抛错仍回落 L1 |
| **C 按 sourceId 持久化「已判慢」** | 首次仍在 L1 实测，判定后落盘，重启后不再重测 | **3004ms（首次不变）** | 只省「重启后的重测」，**首图冻结照样发生**；还要引入持久化位置（KV/独立文件），存在污染源规则或与源更新错位的风险 ⇒ 收益/风险比最差 |

### 5.2 为什么选 B + 默认值

- **收益最大**：慢函数主线程块 3004ms→32ms（≈100 倍），与方案 A 同档但**不牺牲便宜函数**（快场景 126ms vs A 的 138ms）；
- **语义风险最低**：不改解密脚本、不改返回字节、不改「谁产出结果」，只改**在哪个线程执行**；worker 抛任何错仍回落 L1（`shouldRetryImageDecodeInL1`）；
- **默认值**：**不新增开关**，沿用 `YUEDU_IMAGE_DECODE_WORKER=auto` 并默认开启探测。理由：探测对快函数只多一次毫秒级往返（低于 80ms 判定线），对慢函数直接消掉秒级冻结；无需用户理解新变量就能受益。仍保留 `off`（回旧行为）与 `on`（强制全部下移）两档。

## 6. 实施（代码）

### 6.1 `packages/core/src/selector/image-bytes.ts`

- 新增 `imageFastRules`（探测后确认便宜）与 `imageProbingRules`（探测进行中）；
- `recordImageDecodeL1Cost`：进入即清探测标记（回落 L1 本身就是样本）；
- 新增 `recordImageDecodeProbeCost`：**只认第一份样本**；≥80ms 记 slow，<80ms 记 fast；已判定规则的新样本直接丢弃（不把 slow 覆盖成 fast）；
- 新增 `abortImageDecodeProbe`：worker 抛错 ⇒ 清标记，下次仍可重测；
- 新增 `planImageDecode`：返回 `{ useWorker, probe }`；`probe=true` 只发给冷规则的第一张；并发同函数只有一张 probe；
- `canDecodeImageInWorker` 的 `auto` 分支：冷规则/慢规则 ⇒ `true`（探测或续用 worker），`fast` 的小图 ⇒ `false`（回 L1）。

### 6.2 引擎接线（`engine-legado` / `engine-rss`）

```ts
const plan = planImageDecode(js, libText, req.bytes.length);
const started = Date.now();
const out = await new AnalyzeRule(env).runJs(
  js,
  plan.useWorker ? imageDecodeBindings(req.bytes, req.url) : { result: asImageStreamResult(req.bytes), src: req.url },
);
if (!plan.useWorker) recordImageDecodeL1Cost(js, libText, Date.now() - started);
else if (plan.probe) recordImageDecodeProbeCost(js, libText, Date.now() - started);
```

- catch 里：`plan.probe` ⇒ `abortImageDecodeProbe`；worker 抛错 ⇒ `shouldRetryImageDecodeInL1` 为真时回落 `runDecode(false)`（走老路，最坏只慢）。
- RSS 引擎同一接线，`lib` 固定 `''`（RSS 编译规则没有 jsLib 原文）。

## 7. 单测（`packages/core/src/__tests__/image-decode-worker-759.test.ts`，11/11 通过）

新增 `#782` 三条 + 改写 `#759 ⑧`：

| 用例 | 覆盖 |
|-|-|
| `#782 ①` | 首次判定：冷规则 `probe=true`；慢样本 ⇒ 后续 worker；快样本 ⇒ 后续回 L1；大图不探测、重复调用不再开探测 |
| `#782 ②` | 并发同函数只测一次：三次计划 `probe=[true,false,false]`，且后续样本不得把 slow 覆盖成 fast |
| `#782 ③` | 失败回落：`abortImageDecodeProbe` 后可重测；L1 样本（回落路径）直接定性为慢 |
| `#759 ⑧` | `auto` 路由三方口径（冷规则探测 / 慢续用 / 大图直下） |

运行：`pnpm exec tsx --test "packages/core/src/__tests__/image-decode-worker-759.test.ts"` ⇒ **11 pass / 0 fail**。
全仓 `pnpm typecheck` 通过。

## 8. 运行态与收尾

- bundle 重建：`node apps/desktop/build-server.mjs` ⇒ `server-bundle.mjs` 19.6MB / `dom-worker.mjs` 12.4MB / `batch-child.mjs` 17.5MB（各补丁 6 处）；
- 3000 重启：pid 20260、`PriorityClass=AboveNormal`、TTY 生效、`data/server.log` 在写（doctor 巡检行可证）；
- 未 push、未 amend、未改源规则、未写真实源库。

## 9. 留痕

- 代码：`packages/core/src/selector/image-bytes.ts`、`packages/core/src/selector/index.ts`、`packages/engine-legado/src/engine.ts`、`packages/engine-rss/src/engine.ts`、`packages/core/src/__tests__/image-decode-worker-759.test.ts`；
- 证据：`data/server.log`（5 行 `[proxy-fail]`）、`tmp/bench-782.ts`（三方案实测，不提交）、`tmp/probe787-ab.mjs`（真实封面轮，不提交）；
- 文档：本文 + `docs/live/backlog.md` 的 `#779` / `#780` / `#782` 三行。

## 10. 便携 exe 重打（`release-790`）

> 只承载 **bundle 侧**改动（`#784` 的 `[proxy-fail]` 采样 + 本轮 `#782`）；`YUEDU_CPU_PRIORITY` 属 `start-server.bat` / `run-node-cpu.ps1`，桌面端走 `apps/desktop/main.js`，**没有进 exe**。

```powershell
pnpm --filter @yuedu/desktop exec electron-builder --win portable --config.directories.output=release-790
```

| 项 | `release-764`（基线） | `release-790`（本轮） |
|-|-|-|
| exe 路径 | `apps/desktop/release-764/YueDu-portable.exe` | `apps/desktop/release-790/YueDu-portable.exe` |
| 体积 | 81,255,876 B | **81,263,022 B**（+7,146 B） |
| sha256 | `F22D2FAC655E3F3CB4B8FDD144FF8BAC6B23E7D47127F3B0B9BBE49D13463456` | `19C5E4645D5A465A0C5181611685B700B6022D67870DD4776E1094D763B0BD24` |
| 包内 `server-bundle.mjs` | 20,687,291 B（无 `[proxy-fail]`、无 `#782` 符号） | **20,710,592 B**（+23,301 B） |

体积变化原因：bundle 新增 `#782` 路由（`planImageDecode` / `recordImageDecodeProbeCost` / `abortImageDecodeProbe` 等）约 +23KB；便携包对 asar 内容做压缩，故 exe 只涨 7,146 B。

### 10.1 三验

1. **体积 + sha256**：见上表；与 `release-764` 明确对比，且包内 bundle 的字节数与工作区 `apps/desktop/server-bundle.mjs` 完全一致（20,710,592）。
2. **包内实际搜到新代码**（不只信构建日志）：
   - `release-790/win-unpacked/resources/app.asar.unpacked/server-bundle.mjs`：`formatCoverFailure`=2、`[proxy-fail]`=1、`recordImageDecodeProbeCost`=5；
   - 运行时解包目录（`%TEMP%\<hash>\resources\app.asar.unpacked\server-bundle.mjs`）同字节数、同命中数 ⇒ 新 bundle 确实进了 exe。
3. **启动一次**（临时数据目录 + 端口 3706，不碰 3000 / 真实 `data/`）：
   ```
   [yuedu] server listening on http://127.0.0.1:3706
   [batch] B1 批处理子进程已启用（YUEDU_BATCH_PROCESS=默认开）
   [yuedu] 用户数据存储：sqlite（…\yuedu790-exe\data）
   [render-bridge] 已注册到 http://127.0.0.1:3706（renderBridgePort=59327）
   ```
   `GET /api/user/_health` ⇒ `kind=sqlite`、`degraded=false`；日志中 `Cannot find module` 命中 **0**（`patch-bundle.mjs` 的 mdn-data 内联仍生效）。冒烟结束后进程随命令回收、3706 无残留监听。

### 10.2 进 exe / 没进 exe

- **进了**：`#784` `[proxy-fail]` 采样（`shouldNoteCoverFailure` + 调用点）、本轮 `#782` 冷规则首图 worker 探测、以及此前已合入 bundle 的引擎改动；
- **没进**：`YUEDU_CPU_PRIORITY` / Job 对象（`start-server.bat` + `run-node-cpu.ps1`）、`apps/web`（本轮未重建、未改动）、`docs/**`、`tmp/**`。
- 未 push、未 amend；`release-790` 为新目录，未覆盖 `release-764`。
