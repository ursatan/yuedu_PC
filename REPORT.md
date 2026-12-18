# R29 交付报告 · ElementPlus 按需评估 + 两处观测校准

> base `2e557da`（tree `5c623e0`）· 分支 `agent/eval-r29-20261218` · 2026-12-18
> 性质：**评估为主，只动两个脚本**。`apps/**`、`packages/**` 零改动；零新依赖；根 `package.json` 未动。

## 0 一句话结论

| 项 | 结论 |
|---|---|
| Task 1 ElementPlus | **建议做，选方案 B**（手写最小注册表 + 深路径）：`vendor-element` 917.39 → 190.86 KiB，首屏 1,893.38/636.29 → **1,166.87/405.77 kB**。方案 A 默认配置 **JS 收益为 0**（只省 CSS）且要新增 1 个 devDependency（实测带进 ≈31 个包）⇒ 不建议现在做 |
| Task 2 探针 | 已校准：realm 内求值 + 与注入表交叉核对；**注入表实测 16 项（不是 14）**；`console=object` 是 **Node vm 运行时注入**，R28「测在 worker 主作用域」的判断被推翻 |
| Task 3 docs:check | **阻塞**：`scripts/check-docs-numbers.mjs` 不在 `2e557da`（scripts/ 实测 5 个文件，文档却写 6 个）⇒ 无法在本快照落地，附可直接套用的 ≤10 行补丁 |
| Task 4 traffic-guard | **0/10 红**（5 次并行全量 + 5 次满载单文件）；并行真正红的是 `#105 分片`（3/5）。结论取 **(a) 相对判据**，并给 `#105` 的修复点 |

## 1 Task 1 · ElementPlus 按需引入评估（只读）

完整文档：[docs/ref/elementplus-ondemand-2026-12-18.md](docs/ref/elementplus-ondemand-2026-12-18.md)。

### 1.1 方案 A / B 对比

| 维度 | A：`unplugin-vue-components` + `ElementPlusResolver` | B：手写最小注册表 |
|---|---|---|
| 改动文件 / 行数 | `vite.config.ts` +3 行、`main.ts` −3 行（+ 生成 `components.d.ts`） | **`main.ts` 1 个文件 +30/−3** |
| 新依赖 | **+1 devDependency**；实测 `npm i` 后 `node_modules` 顶层 32 项（≈+31 包）⇒ 与「零新依赖」冲突 | **0**（`pnpm-lock.yaml` 零变动） |
| JS 收益（默认） | **−2,557 B（−0.27%）**：`ElementPlusResolver` 的 `from` 是 `element-plus/es`，与今天同一个根入口 | **−743,967 B（−79.2%）** |
| CSS 收益 | 364,058 → 80,432 B | 364,058 → 80,432 B |
| 服务式 API（`ElMessage/Box/Notification/Loading`） | 组件解析器**不管**函数式调用；本仓实测 **0 处**，本轮无需 `unplugin-auto-import`；将来要用须手写 `element-plus/es/components/message/index.mjs` + `message/style/css` | 同上，两行手写 |
| 可调试性 | 注册在构建期，失败静默 | 注册表在 `main.ts`，肉眼可审 |
| 与 `manualChunks` | 深路径仍归 `vendor-element`；带 `?` 的虚拟模块被 `vite.config.ts:59` 排除 ⇒ 可能落进入口 chunk | 纯静态 import，归组与今天一致 |

### 1.2 三口径收益（实测）

| 口径 | 基线 | A（默认 resolver） | **B（深路径）** |
|---|---|---|---|
| `vendor-element` JS | 939,407 B / 917.39 KiB | 936,850 B | **195,440 B / 190.86 KiB（−79.2%）** |
| `vendor-element` CSS | 364,058 B / 355.52 KiB | 80,432 B | **80,432 B / 78.55 KiB（−77.9%）** |
| 首屏 closure raw | 1,938,818 B / 1,893.38 KiB | 1,936,167 B（−0.14%） | **1,194,874 B / 1,166.87 KiB（−38.4%）** |
| 首屏 closure gzip | 651,556 B / 636.29 KiB | 650,410 B（−0.18%） | **415,511 B / 405.77 KiB（−36.2%）** |
| 占门槛 | 74.0% / 79.5% | 73.9% / 79.4% | **45.6% / 50.7%** |

假设与区间：B 落地值区间 `vendor-element` 190~205 KiB、closure raw 1,167~1,185 KiB、gzip 406~414 KiB
（上界留给新增组件；剩余 190 KiB 是 select/menu/dropdown/tooltip 四族 + `@floating-ui`/`@vueuse` 的共享运行时）。
CSS 侧不受 tree-shaking 影响，可当硬预算：全量 CSS 735,431 → 451,805 B。

### 1.3 风险与建议

9 条风险（根导入陷阱、服务式 API、动态组件名、指令、主题变量/暗色、模板拼 `el-`、`manualChunks` 交互、
测试不覆盖漏注册、本轮首屏字节不变性）与回滚步骤见文档 §4；三步落地拆分（样式 → JS → 防漂移）见文档 §5，
每步都给硬验收值，**门槛 2,621,440 B / 819,200 B 不放宽**。

**建议**：先做样式（纯收益、风险最低），再做 JS（收益主体），最后补「模板标签 ⊆ 注册表」的静态断言。

## 2 Task 2 · 探针校准（`scripts/probe-sandbox-r25.mts`，+32/−8）

### 2.1 改前 / 改后两行输出

改前（R25 口径，`apps`/`packages` 未动，仅记录当时输出）：

```
| 隔离面 | vm 模式 process/require/Buffer/console/fetch | undefined,undefined,undefined,object,function |
| 隔离面 | 非 vm（YUEDU_JS_VM=0） | object,function,function,object,function |
```

改后（R29 校准，正常退出 exit 0）：

```
注入表 16 项（无 console）
realm 实测 console/process/require/Buffer/fetch = object/undefined/undefined/undefined/function
```

表格里多了两行：`vm realm 实测 …`（差异 0 处）与 `注入表 16 项` 全清单。

### 2.2 与 R25「worker 主作用域」口径差的说明（结论已改）

- **R25/R28 的判读不成立**：`pool.eval({vm:true})` 本就把源码交给 `vm.runInContext`
  （`worker-pool.ts:2469` `compile: (src) => vmmod.runInContext(src, ctx)`），两格一直是 **realm 内**的值，
  不是 worker 主作用域。
- **`console=object` 的真因**：Node 给**每个** vm context 注入宿主 `console`
  （复现：`node -e "vm.runInContext('typeof console', vm.createContext({}))"` → `object`，且它是宿主同一个对象）。
  它不在 `__yueduWebGlobals()` 里，也不受本仓控制。
- **注入表项数**：任务书与 R28 回执都写「14 项」，源码实测 **16 项**
  （`URL/URLSearchParams/TextEncoder/TextDecoder/atob/btoa/structuredClone/performance/crypto/AbortController/
  fetch/setTimeout/clearTimeout/setInterval/clearInterval/queueMicrotask`，`worker-pool.ts:2492-2512`）。
- **判据因此写实**：`realm 可见面 ⊆ 注入表 ∪ Node vm 基线`。表内项在 realm 不可见、或表外项在基线里也没有
  ⇒ 打印差异并 `exit 1`（已用临时改判据的副本验证过会真红：`console: realm=object vm基线=object 表=无` ⇒ exit 1）。
- **附带发现（未修，属 `packages/**`）**：realm 里的 `console` 是宿主对象，`java.log` 的脱敏
  （`worker-pool.ts:3052` 的 `__yueduRedact`）**不覆盖**它 ⇒ 规则脚本可用 `console.log` 绕过脱敏写宿主 stdout。
  建议 R30 在 `__yueduVmRealm()`（`worker-pool.ts:2423` 附近）建 context 后 `delete globalThis.console`，
  并把 console 并入「必须 undefined」清单。

### 2.3 三格未回退

| 格 | 本轮实测 |
|---|---|
| 池恢复 | `true`（崩溃后 33 ms 再求值 = 42，RSS Δ 15.2 MB） |
| 死循环切断 | 807 ms / 800 ms 预算，主线程心跳 79 ticks，后续可响应 69 ms |
| 日志脱敏 | 三处无 `SECRET-TOKEN`（C-5 worker diag 1 / L1 参照 1） |

## 3 Task 3 · `docs:check` SKIP 文案按指标区分 —— **阻塞（快照缺文件）**

### 3.1 证据

```
$ git ls-tree -r --name-only HEAD scripts/
scripts/check-release-clean.mjs
scripts/cycle-check.mjs
scripts/docs-size.mjs
scripts/probe-sandbox-r25.mts
scripts/release-notes.mjs          # 共 5 个

$ node scripts/check-docs-numbers.mjs
Error: Cannot find module '.../scripts/check-docs-numbers.mjs'   # exit 1
```

`docs/guides/developer-guide.md:133` 与 `docs/guides/source-authoring.md:824` 都声称「`scripts/` 6 个文件，
含 `check-docs-numbers.mjs`」——**快照裁剪与文档不一致**（该文件只在内部树，R28 回执 §1 也证实它是在内部树手工
落地的）。本轮授权只允许改这一个脚本，**不允许我新建 160 行的校验器**（既超「≤10 行」预算，也会与内部树版本分叉）
⇒ 本轮**不落地**，只给可直接套用的补丁。

### 3.2 待套用的 ≤10 行补丁（按指标给原因）

```diff
-  if (skip) { console.log(`- ${name}: SKIP（首屏未构建属正常）`); continue; }
+  // SKIP 文案按**指标**区分（R29）：三类的触发条件互不相同，一句「首屏未构建」对 docs-count 是误导。
+  const SKIP_REASON = {
+    firstScreen: '首屏未构建（dist/index.html 缺失，属正常）',
+    'docs-count': '内部树含 docs/rounds，仅公开快照口径可比（本机不判定）',
+    default: '取数源不在本工作树（快照裁剪），该指标不可比',
+  };
+  if (skip) { console.log(`- ${name}: SKIP（${SKIP_REASON[name] ?? SKIP_REASON.default}）`); continue; }
```

| 文案 | 触发条件 |
|---|---|
| 首屏未构建 | 指标名 = `firstScreen`（或读 `apps/web/dist/index.html` 失败） |
| `docs-count` | 指标名 = `docs-count` 且工作树存在 `docs/rounds/` |
| 取数源不在本工作树 | 其它任何指标取不到数（`scripts/` 被裁剪、内部脚本缺失等） |

> 裁决建议：并入 R30，**在内部树**改（那里文件在），并同步修 `developer-guide.md:133` /
> `source-authoring.md:824` 的「6 个脚本」表述，或把该脚本纳入公开快照。

## 4 Task 4 · `traffic-guard` 并行抖动诊断（只诊断，不改）

### 4.1 复现条件与红率

环境：5 vCPU / 9 GB / Node 22.23.4，`pnpm -r --no-bail test`（包间并行，默认并发 4）。

| 轮次 | 结果 | 用例耗时 | 失败项 |
|---|---|---|---|
| run1 | **exit 1** | 7m46s | `#105 分片：5.2MB 的 java.ajax 回传必须完整` |
| run2 | **exit 1** | 6m59s | `#105 分片：连续两次大回传互不污染` |
| run3 | exit 0 | 6m48s | — |
| run4 | **exit 1** | 7m00s | `#105 分片：连续两次大回传互不污染` |
| run5 | exit 0 | 6m55s | — |

**`traffic-guard` 红率：0/5**（并行全量）+ **0/5**（`traffic-guard.test.ts` 单文件、同时开 5 个 CPU 满载进程）
= **0/10**。并行真正红的是 `#105 分片`：**3/5（60%）**，且两轮红的是同一族的**不同**用例。

`#105` 失败证据：

```
not ok 1033 - #105 分片：5.2MB 的 java.ajax 回传必须完整
  duration_ms: 20019.041606
  error: 'JS_TIMEOUT@parse: var r = String(java.ajax("https://h.test/big"))…'
  code: 'JS_TIMEOUT'
  stack: Timeout.onBudgetExhausted (packages/core/src/sandbox/worker-pool.ts:4521)
  用例位置: packages/core/src/__tests__/sab-chunked-rpc.test.ts:62
```

⇒ 不是断言写错，是**并行 CPU 争抢下 5.2MB 分片回传打穿了 20s 求值预算**。

### 4.2 `traffic-guard` 两条时间窗口用例的真实余量（实测）

用仓库外脚本（`/tmp/r29-t4/rps-stress.mts`）复刻用例核心断言，量「探针窗口抖动」与「实际放行时刻」：

| 场景 | 60ms 探针实际睡眠 | 第二个许可实际放行 | 半开 `limit` | 红 |
|---|---|---|---|---|
| 空闲 ×5 | 60 / 60 / 60 / 60 / 60 ms | 940 / 940 / 940 / 940 / 940 ms | 1 | 0/5 |
| 5 个 CPU 满载 ×5 | 62 / 60 / 60 / 60 / 60 ms | 936 / 941 / 944 / 940 / 940 ms | 1 | 0/5 |

- RPS 用例（`traffic-guard.test.ts:111-127`）的余量：`stillPending(blocked, 60)` 要**红**，需要 60ms 探针里
  真的滚过 **≥940ms** 的窗口（事件循环被冻结近 1 秒）。本机满载下事件循环延迟 ≤2ms ⇒ 碰不到。
- 半开用例（`:154-162`）不敏感：`domainLimitOf()` 在**同一次调用**里设 `steppedAt` 并算 `limit`
  （`net/traffic.ts:159-168`）⇒ 睡多久都不影响 `limit=1`。

### 4.3 结论：**(a) 相对判据**（附 `#105` 修复点）

1. **traffic-guard（判据层面）**：本身没有竞态，但断言绑在「60ms 内不许 settle」上，对**极端调度冻结**
   才敏感（余量 940ms）。提案（R30 落地，不改门槛语义）：
   ```ts
   // 把「60ms 未 settle」换成「放行时刻 ≥ 窗口下界」——相对判据，不再依赖探针窗口
   const t0 = Date.now();
   releaseTraffic(l1);
   const l2 = await blocked;
   assert.ok(Date.now() - t0 >= 900, `RPS=1 ⇒ 第二个许可必须等满窗口（实测 ${Date.now() - t0}ms）`);
   ```
   阈值取 900ms（= 1000ms 窗口 − 100ms 抖动余量），并允许 1 次重试。
2. **`#105 分片`（真正的并行红）**：竞态点在预算而非断言 —— 建议在
   `packages/core/src/__tests__/sab-chunked-rpc.test.ts:62` 显式给 `timeoutMs`（例如 60s，与并行 CI 对齐），
   或让分片回填按「一片多块」批量提交（`worker-pool.ts` 的 `sabReply` 路径）。本轮**不改**。

## 5 门禁（本机全量实测）

| 门禁 | 结果 |
|---|---|
| `pnpm -r typecheck` | **11/11** |
| `pnpm -r --no-bail test`（并行 ×5） | 每轮 **4,245 例**；run1 4,239 pass/1 fail、run2 4,239/1、run3 4,240/0、run4 **4,238/2**、run5 4,240/0；失败全部落在 `#105 分片`（见 §4） |
| `pnpm -r --workspace-concurrency=1 --no-bail test` | **4,245 例 / 4,240 pass / 0 fail / 5 skip**（7m26s，exit 0） |
| `pnpm --filter @yuedu/web test:mount` | **152/152**（28.7s） |
| `pnpm --filter @yuedu/web build` | **exit 0**；首屏 **1,893.38 kB / gzip 636.29 kB**（与基线逐字相同） |
| `node scripts/docs-size.mjs` | **13 篇 / 超标 0**（新增 1 篇 `docs/ref`，bucket=other 无上限） |
| `node scripts/cycle-check.mjs packages/core` | **SCC 0**（376 文件 / 899 边） |
| `node --import tsx scripts/probe-sandbox-r25.mts` | **exit 0**；注入表 16 项 / realm 五项 / 差异 0 |
| `node scripts/check-docs-numbers.mjs` | **exit 1（模块不存在，快照缺文件）** —— 见 §3 |
| inject 快照 | **无法复算**：`ROUTE_LINES` / 50004 B 的注入快照脚本不在公开快照（内部树专有）；替代证据：`git diff --stat -- apps packages` 为空 ⇒ 注入面不可能变化 |

## 6 偏差与裁决（先报）

| # | 偏差 | 我的裁决 |
|---|---|---|
| ① | 任务书 / BASELINE / R28 回执写注入表「14 项」，源码实测 **16 项** | **以源码为准**，探针从源码解析（不手抄），报告与输出都用 16 |
| ② | R28 判「R25 的 `console=object` 是测在 worker 主作用域」 | **不成立**：一直是 realm 内；真因是 Node 给每个 vm context 注入宿主 `console`（附复现命令） |
| ③ | 「表里没有的必须 undefined」相当于要求 `console=undefined` | 该前提在 Node vm 上不成立（空 context 也是 `object`）⇒ 判据写成「注入表 ∪ vm 基线」，差异仍 `exit 1`，并给出 R30 的 `delete globalThis.console` 修复点 |
| ④ | Task 3 目标文件 `scripts/check-docs-numbers.mjs` 不在 `2e557da` | **不落地**（授权只许改它，不许新建 160 行脚本）；给 ≤10 行补丁 + 三种 SKIP 触发条件表，建议 R30 在内部树应用 |
| ⑤ | 任务书预期 traffic-guard 并行会红，实测 0/10；真正红的是 `#105 分片` 3/5 | 两个都报；traffic-guard 取结论 (a) 并给相对判据提案，`#105` 另给修复点（不混为一谈） |
| ⑥ | 探针改动 **+32/−8**（代码 22 行 / 注释 7 / 空行 3），超出「≤20 行」预算 2 行 | 超出的 2 行用在硬要求「输出两行 + `exit 1`」上；未扩大范围（未新增文件、未动判定逻辑之外的东西） |
| ⑦ | 首屏基线里的「CSS 731 KiB」在本树实测 **735,431 B = 718.19 KiB** | 以实测为准；报告与文档统一用 718.19 KiB（并单独列 `vendor-element.css` 355.52 KiB） |
| ⑧ | 串行全量 skip 数 **5**（基线 2） | 均为**环境条件**跳过，与本轮无关：`data/yuedu.db` 为空（公开快照无源库）、缺 `data/TVBox` 语料、无 JDK、非 Windows、三产物未构建；比较口径时按 pass+fail 看即一致（0 fail） |

## 7 回滚

```bash
git reset --hard 2e557da        # 本轮 3 个 commit 全部丢弃（文档 + 脚本各一个，互不依赖）
# 或按项回滚
git revert --no-edit 69aca18    # Task1 文档（只读，无运行时影响）
git revert --no-edit 4c43be6    # Task2 探针（只读脚本，无运行时影响）
```

本轮**零** `apps/**`、`packages/**`、`pnpm-lock.yaml`、根 `package.json` 改动 ⇒ 回滚无副作用，
首屏字节回滚前后都应保持 1,893.38 / 636.29 kB。
