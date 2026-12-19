# R31 交付报告 · 两处偶发红收口 / per-chunk 硬门槛 / 三册数字锚点 / inject 正式化

> base：`5b5febb`（tree `1b0b701`，1,447 文件 / `scripts/` 6 个）
> 分支：`agent/r31-20261219`（4 个提交，见 `commits.txt`）
> 环境：Linux / Node v22.23.4 / pnpm 11.24.0 / 5 核
> 交付目录：`delivery-r31/`（**未提交**，不进公开树）

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| `traffic-guard` 偶发红 | **已定位并修复**：真因在**生产代码** `packages/core/src/net/semaphore.ts` 的 `RateGate` 丢唤醒（不是预算不够）。改前 1/30 + 1/15 红，改后 **0/30 + 0/15**，另有确定性复现脚本改前 HUNG / 改后 resolved |
| `hybrid-worker-source.test.ts:20` 偶发红 | **8 轮共 115 次注入（30 串行 + 15 并发 + 30 加压 + 30 单核绑定）全部绿，未能复现**；按任务书纪律（禁止只加 timeout / 重试）**不盲改**，证据与已排除项见 §1.3 |
| per-chunk 门槛 | 已加：`vendor-element-*.js ≤ 220,000` / `index-*.js ≤ 830,000`；closure 门槛 `2,621,440 / 819,200` 一字未改；两次自检都 `exit 1` |
| 三册数字 | 重算 6 处（测试基线 / 侧栏 / el 组件面 / scripts 清单 / docs 篇数 / 根脚本数），新增 **3 条**锚点（侧栏 13、el 14 种、el 51 处）；错一位 exit 1 → 改回 exit 0；公开树实体 exit 0 |
| inject 正式化 | `scripts/inject-snapshot.mts` + `scripts/inject-endpoints.json` 进树；内部树与公开树实体都 **211 路由 / 5XX=0 / TIMEOUT=0**，两侧 sha256 逐字节一致 |
| 首屏字节 | **仍是 1,166.85 / 405.96 kB**（1,194,856 / 415,708 B），未变 |

## 1. Task 1：两处偶发红

### 1.1 `traffic-guard.test.ts` —— `#200 单任务 RPS 上限`

#### ① 红率（改前 / 改后，同口径同机器）

| 档 | 改前 | 改后 |
|---|---|---|
| 单文​件连跑 30 次（无外部负载） | **1/30**（第 23 次红） | **0/30** |
| 并发档 3 并发 × 5 轮 = 15 次 | **1/15**（round2 p1 红） | **0/15** |
| 3 份 core 全套 × 5 轮（15 次套件） | —— | **0/15**（另有两处非本轮目标的红，见 §7.6） |

#### ② 失败证据（逐字）

`/tmp/r31/logs/before-traffic-serial/23.log`：

```text
not ok 4 - \#200 单任务 RPS 上限
  duration_ms: 1000.909496            ← 恒等于 RateGate 窗口长度 1000ms
  location: '.../traffic-guard.test.ts:111:1'
  failureType: 'cancelledByParent'
  error: 'Promise resolution is still pending but the event loop has already resolved'
...
not ok 5..11 - #200 熔断… / 404… / 清零… / 半开… / 熔断期… / 快照… / 默认配置…
  duration_ms: 0 / failureType: 'cancelledByParent'      ← 陪葬
# pass 3 / # cancelled 8 / # fail 0
```

并发档 `before-traffic-conc/r2p1.log` 同一条：`duration_ms: 1000.120827`，同一个用例、同样 8 条陪葬。

**时长恰好等于 1000ms 窗口**（不是用例预算、也不是 assert 失败）⇒ 按 R30 口径就是「丢唤醒」，不是「预算不够」。

#### ③ 真因：**生产逻辑**（`packages/core/src/net/semaphore.ts` 的 `RateGate.acquire`）

```text
① setTimeout 在窗口边界**早 1ms** 醒来（定时器抖动 + Date.now() 整数毫秒）
② 被唤醒者重算 now - windowStart = 999 < 1000 ⇒ 窗口没滚，重新入队
③ 此刻 this.timer 已被回调清成 null，而【等待分支从不 arm】⇒ 再也没有人唤醒它
```

`acquire()` 只在「放行」分支调 `arm()`；等待分支 `await new Promise(r => waiters.push(r))` 之后不再挂定时器。
所以「早 1ms 醒」这一种时序一旦出现，`acquire()` 就**永不 settle**（worker/服务端表现为出站请求永远挂着，不吃 CPU 也不报错）。

**确定性复现**（不提交，`/tmp/r31/rate-gate-repro.mts`：可控假时钟，把时钟在定时器醒之前定格在 `T+999`）：

```text
改前：RateGate 第二次 acquire: HUNG(4000ms)   exit=1
改后：RateGate 第二次 acquire: resolved        exit=0
```

#### ④ 最小修复（+14 行，全部在 `semaphore.ts` 的注释与一行 `this.arm()`）

```ts
      const waitMs = Math.max(10, 1000 - (now - this.windowStart));
      // …（注释：为什么等待前必须 arm，以及 1000.9ms 的实测症状）
      this.arm();                       // ← 唯一的行为改动；arm 幂等（timer 存在即返回）
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
      });
```

**为什么不能只改用例**（任务书要求单列）：

1. 挂住的不是测试的 promise，而是**生产闸门**的 `acquire()`。用例只是第一个受害者；
   线上同一条路径是「一次 `/api/*` 出站请求永远挂着」，而它**不占 CPU、不抛错**，
   只会在上游超时后变成「内容获取失败或者为空」——正是本仓最怕的静默失效。
2. 用例侧能做的只有「加 timeout / 加重试 / 放宽等待」——三者都被任务书 §1 明文禁止，
   且都会把这条丢唤醒继续埋在测试里（R29 已经因为误判对象白跑一轮）。
3. 修复点在 `RateGate` 内部、与用例语义无关：`waitMs` 计算、窗口推进、放行顺序都没变。

**回滚点**：`git revert 832a28d`（单文件 14 行，无 API 变化；`Semaphore` 未动）。
**CRLF**：`semaphore.ts` 是 LF（`grep -c $'\r'` = 0），补丁不需要 `--keep-cr`。

### 1.2 `hybrid-worker-source.test.ts:20` —— `getKey 应可用`

#### ① 红率（改前 / 改后）

| 档 | 改前 | 改后 |
|---|---|---|
| 单文件 30 次 | **0/30** | **0/30** |
| 并发档 3 并发 × 5 轮 = 15 次 | **0/15** | **0/15** |
| 加压（3 并发 + 2 个 CPU 打满，10 轮 = 30 次） | **0/30** | —— |
| `taskset -c 0` 单核绑定 5 并发 × 6 轮 = 30 次 | **0/30** | —— |
| 3 份 core 全套 × 5 轮（15 次套件） | —— | 该用例 **0/15** |

合计 **0/115 次注入、0/15 次全套并发**，一次都没红 ⇒ **没有可归因的失败栈**。

#### ② 已排除项（按代码证据，不是猜测）

| 任务书怀疑点 | 实测 | 证据 |
|---|---|---|
| 「前后用例 `destroy()` 竞态」 | **本快照不存在**：`createWorkerSandboxPool` 返回对象只有 `eval`（+ 两个 `defineProperty` 标记），**没有 `destroy` / `close`** | `worker-pool.ts:4701-4753`；两个用例各自的 `destroy?.()` / `close?.()` 恒为 no-op |
| 「共享 `sourceLabel`」 | 两个用例都没传 `sourceLabel`；worker 只在 `javaMemberDiag` 里用它，且走 `rpcNoWait`（无回包） | `worker-pool.ts:3057`、`:3671`；`js.ts:6557` |
| 「单片回包丢位」 | 单片握手是「先写数据 → 再写 len → 再置 status=1 → notify」，worker 侧「wait → 读 len → 复位 status → 解码」，且每次 rpc 前 status 恒为 0（三条回包路径 1/2/3 都复位） | `worker-pool.ts:4194-4215`（host）、`:1394-1414`（worker） |
| 「pool 串行性」 | `size:1` 池的 `flush()` 只把作业派给 `busy=false` 的 worker ⇒ 同一 worker 上不可能有两条求值并发 | `worker-pool.ts:4425-4448` |

#### ③ 结论与处置

- 现有证据**不足以**指向任何单条缺陷（既没有测试自身未 settle 的 promise，也没有生产漏 resolve 的路径：
  该用例里所有 promise 都由 `pool.eval` 的 onMessage/onCrash/onBudgetExhausted 三条出口 settle）。
- 按任务书「先量化再动手」与「禁止只加 timeout / 重试」：**不改代码**。改 timeout/重试会把未知竞态埋掉，
  改生产代码则是无证据改动（`packages/core/src/net/` 与 `sandbox/` 都是敏感区）。
- 下一步取证手段（建议 R32）：在 `rpc()` 里校验 `Atomics.load(i32,0) === callId`，把「读到错位回包」
  从静默变显式；本轮并发档**另外两处红**（§7.6）给了这条方向两个独立样本。

## 2. Task 2：per-chunk 硬门槛

改 `apps/web/scripts/check-bundle-budget.mjs`：

| 项 | 值 |
|---|---|
| 新增 `CHUNK_LIMITS` | `vendor-element-*.js ≤ 220_000`、`index-*.js ≤ 830_000`（按文件名前缀匹配，忽略 hash） |
| 原有 closure 门槛 | `RAW_LIMIT = 2_621_440` / `GZIP_LIMIT = 819_200` **一字未改** |
| `--json` | 只加 `chunks[]`（file/name/rule/rawBytes/limit/ok）与 `chunkLimits[]`，旧字段 `rawBytes`/`gzipBytes`/`files`/`limits`/`ok` 全保留 |
| 失败文案 | `分块超标 …：938913 B > 上限 220000 B（规则 vendor-element-*.js，超出 718913 B）` + 「改 ElementPlus 注册表请跑 `node apps/web/scripts/check-el-registry.mjs`」 |

### 自检 A：`main.ts` 临时改回根导入 ⇒ exit 1（打印实测字节与上限）

```text
$ python3 ...  # 临时加 import ElementPlus from 'element-plus' + app.use(ElementPlus)
$ pnpm --filter @yuedu/web build
dist/assets/vendor-element-CYpLbKwx.js   938.91 kB │ gzip: 301.86 kB
✓ built in 26.73s
分块超标 assets/vendor-element-CYpLbKwx.js：938913 B > 上限 220000 B（规则 vendor-element-*.js，超出 718913 B）
改 ElementPlus 注册表请跑 node apps/web/scripts/check-el-registry.mjs（= pnpm --filter @yuedu/web check:el-registry）核对「用了哪些 el-* / 注册了哪些」；单个分块涨大通常是某处又改回根导入 `import ElementPlus from 'element-plus'`。
[ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL] @yuedu/web@1.0.26121501 build: `vite build && node scripts/check-bundle-budget.mjs`
Exit status 1
```

> 注意：closure 只涨到 ~1.9 MB，**旧门槛（2.5 MB）依然通过** —— 这正是本条门槛要拦的场景。

### 自检 B：把 `vendor-element` 上限临时调成 190,000 ⇒ exit 1

```text
$ node apps/web/scripts/check-bundle-budget.mjs
分块超标 assets/vendor-element-BjbhlvTM.js：195428 B > 上限 190000 B（规则 vendor-element-*.js，超出 5428 B）
改 ElementPlus 注册表请跑 node apps/web/scripts/check-el-registry.mjs（= pnpm --filter @yuedu/web check:el-registry）核对「用了哪些 el-* / 注册了哪些」；单个分块涨大通常是某处又改回根导入 `import ElementPlus from 'element-plus'`。
EXIT=1
```

改回 220,000 后：

```text
首屏 raw 1166.85 kB / gzip 405.96 kB（门槛 2.5 MB / 800 kB）
分块 assets/index-BA7Gdvn7.js 814935 B（上限 830000 B）
分块 assets/vendor-element-BjbhlvTM.js 195428 B（上限 220000 B）
EXIT=0
```

`main.ts` 已还原（`git diff` 对该文件为空），首屏字节与 R30 基线逐字节相同。

## 3. Task 3：三册数字重算 + 锚点扩容

### 3.1 重算点（都在 `docs/guides/`）

| 位置 | 改前 | 改后 | 取数 |
|---|---|---|---|
| `README.md:20` 测试基线 | 4,129（4,124 通过 / 5 跳过；server 606 / web 877 / mount 148） | **4,245（4,243 通过 / 2 跳过；server 643 / web 895 / mount 152）** | 本轮串行全量 + `test:mount` |
| `user-guide.md:136` 侧栏 | 「五个区域」+ 5 行表（影视单列） | **4 个分组 · 13 项**（影视并入「我的库」） | `MainLayout.vue:160-196` 的 `groups[].items` |
| `developer-guide.md:773` 组件面 | 无此条 | 新增：81 个 `.vue` / **14 种** `el-*` / **51 处** / 注册 14 / 样式 15 条 | `check-el-registry.mjs` |
| `developer-guide.md:132-133` 快照裁剪 | 根脚本 5 个、`scripts/` 6 个 | 根脚本 **7** 个（含已存在的 `check:web-el-registry` 与本轮 `inject:snapshot`）、`scripts/` **8** 个 | `package.json` / `ls scripts/` |
| `README.md:39-42` 快照裁剪 | 根脚本 4 个、`scripts/` 3 个、`docs/` 1 篇 | 根脚本 **7** 个、`scripts/` **8** 个、`docs/` **12 篇（连根 3 篇共 15）** | 同上 + `docs-size.mjs` |

已对不动的（`docs:check` 实测一致）：包数 12、typecheck 11/11、SCC 0、首屏 1,166.85/405.96、worker-pool 4,754 行、java 方法 31。
`developer-guide.md:328-342` 的逐包表本轮实测**逐行一致**（desktop 119 / core 1548 / web 895 / engine-legado 366 / engine-maccms 62 / engine-rss 161 / engine-tvbox 182 / tvbox-config 59 / sidecar-jvm 16 / sidecar-py 4 / facade 190 / server 643），未改。

### 3.2 新增锚点（`scripts/check-docs-numbers.mjs`，3 条 METRICS）

| id | 锚点（唯一可检索词） | 取数 |
|---|---|---|
| `sidebar-items` | `侧栏导航` | `MainLayout.vue` 的 `groups[].items` 条数 |
| `el-tag-kinds` | `el-registry` | `check-el-registry.mjs` → `el-* 标签 N 种 M 处` |
| `el-tag-sites` | `el-registry` | 同上 |

### 3.3 自检

改错一位（51 → 52）⇒ exit 1：

```text
核对 12 处 / 一致 11 处 / 不一致 1 处
不一致清单：
  docs/guides/developer-guide.md:773  el-* 标签处数 文档=52 实测=51  取数：node apps/web/scripts/check-el-registry.mjs → "el-* 标签 N 种 M 处"
EXIT_WRONG=1
```

改回 ⇒ exit 0：

```text
核对 12 处 / 一致 12 处 / 不一致 0 处
EXIT_FIXED=0
```

公开树实体（`git archive HEAD | tar -x -C .pubtree`，含 27 个符号链接指向已安装的 `node_modules`）⇒ exit 0：

```text
核对 10 处 / 一致 10 处 / 不一致 0 处
[warn] 来源不可取数，已跳过：bundle-raw（首屏未构建属正常）、bundle-gzip（首屏未构建属正常）
DOCS_EXIT=0
```

## 4. Task 4：inject 快照正式化

| 项 | 结果 |
|---|---|
| 新文件 | `scripts/inject-snapshot.mts`（181 行）、`scripts/inject-endpoints.json`（211 条端点基线，28,610 B） |
| 根 `package.json` | 新增一行 `"inject:snapshot": "tsx scripts/inject-snapshot.mts"` |
| `build-public-tree.mjs` KEEP | **本快照里没有该文件**（内部工具，公开树不含），无法在本树改；两条 KEEP 应为 `scripts/inject-snapshot.mts`、`scripts/inject-endpoints.json` —— 见 §7.4 |
| 数据目录 | 每次 `mkdtemp` 到 `os.tmpdir()`，跑完 `rmSync`；全程只 `inject()` 不 `listen()`、不出网、不碰仓库 `data/` |

### 内部树

```text
ROUTE_LINES=211
5XX=0
TIMEOUT=0
SHA256=5D61F4A000624BA80A1481363E6AF3F122B8BA5417DDA04122C2DED1421102D4
SNAPSHOT=scripts/inject-endpoints.json
```

### 公开树实体（`git archive` 解包后跑同一脚本）

```text
ROUTE_LINES=211
5XX=0
TIMEOUT=0
SHA256=5D61F4A000624BA80A1481363E6AF3F122B8BA5417DDA04122C2DED1421102D4
GOLDEN_SHA256=5D61F4A000624BA80A1481363E6AF3F122B8BA5417DDA04122C2DED1421102D4
SNAPSHOT_MATCH=1
INJECT_EXIT=0
```

**sha256 与 R30 的 `3031D2A0…90C137` 不同 —— 这一点必须说明**：R30 的脚本与 JSON 只在内部 `tmp/`
（公开快照里 `tmp/` 被裁掉），其序列化格式（字段名/排序/缩进/是否带状态码）无从得知，
256 位摘要不可能靠"猜格式"复现。本轮给出的是**可复算的新口径**：
`routeLines + endpoints[{path,method,url,status}]`、按 path 排序、2 空格缩进、末尾换行 ⇒
任何一棵树跑出来的字节完全相同（`SNAPSHOT_MATCH=1`）。从 R31 起该摘要才是可对比的基线。

**实测踩到的坑（已写进脚本头注）**：第一版按「有 GET 用 GET，否则取第一个方法」注入，
`POST /api/system/restart` 被真的执行 ⇒ 进程被自己重启（`[restart] 已拉起新进程 pid=…`），
脚本永远跑不完。改成**只注入 GET**：只注册了 POST/PUT/DELETE 的路径命中 404 兜底，零副作用；
仍需出网的 2 条（`/api/tts/edge/voices`、`/api/webdav/backups`，实测 502）只登记不注入（`status: null`），
否则「不联网」的复算永远红。

## 5. 门禁全量数字（本轮实测）

| 门禁 | 结果 |
|---|---|
| `pnpm -r typecheck` | **11/11** 通过 |
| `pnpm -r --workspace-concurrency=1 --no-bail test` | **4,245 例 / 4,240 pass / 0 fail / 5 skip**（Linux；Windows 基线是 4,243 pass / 2 skip，差的 3 条是 engine-legado / sidecar-jvm / server 的平台跳过，见 `developer-guide.md:348`） |
| 逐包 | desktop 119(1 skip) · core 1548 · web 895 · engine-legado 366(1 skip) · engine-maccms 62 · engine-rss 161 · engine-tvbox 182(1 skip) · sidecar-jvm 16(1 skip) · sidecar-py 4 · tvbox-config 59 · facade 190 · server 643(1 skip) |
| `pnpm --filter @yuedu/web test:mount` | **152/152**，27 个 `.mount.ts` |
| `node apps/web/scripts/check-el-registry.mjs` | exit 0：`模板 81 个 .vue / el-* 标签 14 种 51 处 / 注册 14 个 / style/css 15 条 / --el-* 覆盖 8 个` |
| `pnpm --filter @yuedu/web build` | exit 0；**首屏 1,166.85 / 405.96 kB**（1,194,856 / 415,708 B）；per-chunk 两条均达标 |
| `check-bundle-budget.mjs --json` | exit 0；`rawBytes 1194856` · `gzipBytes 415708` · index 814,935（≤830,000）· vendor-element 195,428（≤220,000） |
| `node scripts/docs-size.mjs` | exit 0：合计 12 篇 / 超标 0 |
| `node scripts/check-docs-numbers.mjs` | exit 0：核对 12 处 / 一致 12 处 |
| `node scripts/cycle-check.mjs packages/core` | exit 0：376 文件 / 899 边 / **SCC 0** |
| `tsx scripts/probe-sandbox-r25.mts` | 见 §6 |
| `tsx scripts/inject-snapshot.mts` | 211 / 5XX=0（两棵树） |

## 6. 探针三格（不回退）

| 指标 | R30 基线 | R31 实测 |
|---|---|---|
| 池恢复 / RSS Δ | true / 11.3 MB | **true / 8.1 MB** |
| 崩溃后再求值 | 92 ms | **172 ms（<200 ms）** |
| 死循环切断 | 826/800 ms | **841/800 ms**，心跳 67 ticks |
| 注入表 | 16 项无 `console` | **16 项无 `console`** |
| realm（console/process/require/Buffer/fetch） | object/undefined/undefined/undefined/function | **同左** |
| C-5 | `["","","","",""]`，diag 1 vs L1 1 | **同左** |
| 日志 `SECRET-TOKEN` | 无 | **无** |

## 7. 与任务书口径的偏差（逐条报备）

1. **侧栏是 13 项，不是 14**。`MainLayout.vue:160-196` 的 `groups[].items` 实测 2+3+4+4 = 13 项（4 个分组，
   其中一个是无标题的顶层组）。R17 之后「影视」并进「我的库」，页面数没变。
   文档按**实测 13** 写，新锚点也按 13 校验 —— 若按任务书写 14，锚点会与代码永久不符。
2. **`node scripts/inject-snapshot.mts` 不能直接用 `node` 跑**：`apps/server/src/app.ts` 的
   import 是**无扩展名**（`./doctor-patrol`），Node 22 的 ESM 解析不了（`ERR_MODULE_NOT_FOUND`）。
   文档与脚本头注都写 `tsx`（根脚本 `pnpm inject:snapshot`）。任务书 §6 的 `node --import tsx` 形式等价可用。
3. **`tmp/inject-snapshot.mts` 与 `tmp/snap-endpoints.json` 在 base 快照里不存在**（`tmp/` 被公开树裁掉），
   `scripts/build-public-tree.mjs` 也不存在（内部工具）。所以本轮是**按验收口径新写**脚本与基线，
   而非"搬文件"；KEEP 两行的改动需要在**内部树**补（本树无该文件，无法改）。
4. **inject 的 sha256 无法与 R30 相同**（理由见 §4）。211 / 5XX=0 两条硬指标已对齐。
5. **`apps/web/tests/bundle-budget.test.ts` 的用例 ④ fixture 改了**（白名单外的唯一例外，报备）：
   它原先把 `RAW_LIMIT` 整块塞进一个 `index-kkk.js`（2,621,440 B），加了单块上限后
   会被 830,000 先拦下、测不到 closure 边界。改成「index 取到 830,000 + vendor-element 取到 220,000 +
   vendor-vue 补齐」后，closure 仍恰为 2,621,440 B、+1 B 仍 exit 1，**断言语义未变**。
   不改它则 `pnpm -r test` 必红（门禁要求全绿）。
6. **并发档额外暴露两处同类偶发红（不在本轮白名单，未修，留证据给 R32）**：
   - `source-lib-map-shim-601.test.ts:87`：`undefined !== 'u1'`（`getLoginInfoMap().get('账号')` 拿空）
   - `cache-cross-request.test.ts:140`：`'[object Object]' !== 'from-l1'`（worker 读到非字符串回包）
   两处都表现为「worker 的 RPC 回包值不对」，与 §1.2 的 `getKey` 症状同族；15 次全套并发里各出现 1 次
   （`/tmp/r31/logs/core3x/r4p3.log`、`r5p3.log`）。这给了「先在 `rpc()` 校验 callId」这条取证方向的实据。
7. **Linux 串行是 5 skip / 4,240 pass**，Windows 基线是 2 skip / 4,243 pass（`developer-guide.md:348` 已写明多出的 3 条平台跳过）。

## 8. 推送与补丁

- `git push -u origin agent/r31-20261219` 两次均失败：`could not read Username for 'https://github.com'`
  （本环境无凭据，`GIT_TERMINAL_PROMPT=0`）⇒ 按约定转补丁交付。
- 补丁：`delivery-r31/patches/`，`ls -1 *.patch`：

```text
0001-fix-core-RateGate-arm-1ms.patch
0002-feat-web-per-chunk-vendor-element-220-000-index-830-.patch
0003-feat-scripts-inject-scripts.patch
0004-docs-R30-3.patch
```

- **行尾**：4 个补丁涉及的 10 个文件**全部 LF**（逐文件 `grep -c $'\r'` = 0）；
  `packages/core/src/sandbox/worker-pool.ts`（CRLF）**本轮未改** ⇒ **不需要 `git am --keep-cr`**，
  直接 `git am delivery-r31/patches/*.patch` 即可。若后续轮次改 `worker-pool.ts`，须知它仍是 CRLF。
- 应用验证：`git apply --check --3way delivery-r31/patches/*.patch` 全部通过。
