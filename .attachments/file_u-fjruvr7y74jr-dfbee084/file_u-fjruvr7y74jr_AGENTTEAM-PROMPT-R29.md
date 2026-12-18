# yuedu_PC 首屏底座与观测校准 R29 · AgentTeam 任务书

> base 快照：**`2e557da`**（tree `5c623e0`，R28 合并后）
> 性质：**评估为主、只动两个脚本**。ElementPlus 本轮**只出方案不改代码**。
> 一句话：把「再降首屏」的账算清楚，同时把两处观测口径校准。

## §0 已知事实

| 项 | 实测（R28） |
|---|---|
| 首屏 closure | **1,893.38 kB / gzip 636.29 kB**（门槛 2.5 MB / 800 kB，占 74.0% / 79.5%） |
| 入口 chunk | `assets/index-*.js` **814,750 B = 795.65 KiB** |
| vendor-element | **917.39 KiB**（`vendor-element-*.js`）—— 底座最大单块 |
| vendor-vue / editor / media / pdf / core | 110.17 / 475.86 / 720.11 / 435.06 / 70.17 KiB |
| 底座（vue + element-plus + 首屏 CSS） | ~1.6 MB，占 raw 门槛 96.7%（R24 结论） |
| 沙箱注入表 | `__yueduWebGlobals()`（`worker-pool.ts:2492`）**14 项，无 `console`** |

## §1 Task 1：ElementPlus 按需引入**评估**（只读，产出文档）

产出 `docs/ref/elementplus-ondemand-2026-12-18.md`，必须回答：

1. **方案对比**（至少两种）：
   - A：`unplugin-vue-components` + `ElementPlusResolver` 自动按需（含样式按需）
   - B：手写最小注册表（只 `app.use()` 用到的组件 + 手动引 4 个样式入口）
   - 各给：需要改的文件与行数、是否引入新 devDependency（本仓要求零新依赖 ⇒ 若必须新增要单独说明）、
     对 `ElMessage/ElMessageBox/ElNotification/ElLoading` 这类**服务式 API**的处置方式（它们不吃组件解析）
2. **收益预估**：给三种口径的预估区间 —— vendor-element 917 KiB → ?；首屏 raw → ?；gzip → ?。
   必须写明假设（tree-shaking 覆盖率、样式文件占比从当前 CSS 731 KiB 里占多少）。
3. **风险清单**（每条给后果与检测手段）：动态组件名（`<component :is>`）、`v-loading`/`v-infinite-scroll` 等指令、
   主题变量与暗色模式、`el-*` 在模板里拼字符串、SSR 无关但与 `manualChunks` 的交互、以及**回滚步骤**。
4. **落地拆分**：如果要做，建议分几步、每步的字节门槛验收值（不许放宽 2.5 MB / 800 kB）。
5. **结论**：给出「建议做 / 不建议做 / 先做哪一步」，用数据支撑。

> 本轮**不允许**改 `apps/web/**`。评估文档里可以贴实验数据，但实验必须在临时分支/临时目录完成且**不合入**。

## §2 Task 2：探针口径校准（`scripts/probe-sandbox-r25.mts` ≤20 行）

问题：隔离面那格 `console=object` 是**在 worker 主作用域**测的，不是规则脚本真正看到的 vm realm。
要求：

1. 改成在 **realm 内**求值（`vm` 上下文里 `typeof console/process/require/Buffer/fetch`），并与
   `__yueduWebGlobals()` 的注入表**交叉核对**（表里没有的必须 `undefined`）。
2. 输出两行：`注入表 N 项` + `realm 实测 console/process/require/Buffer/fetch`。
3. 若实测与注入表不一致 ⇒ 探针 `exit 1` 并打印差异（这是真 bug，不许只改文案）。

## §3 Task 3：`check-docs-numbers` 的 SKIP 文案按指标区分（≤10 行）

现在所有 SKIP 都打印「首屏未构建属正常」，对 `docs-count` 是误导。改成按指标给原因
（首屏 = 未构建；docs-count = 内部树含 `docs/rounds`，仅公开快照口径可比）。

## §4 Task 4：`traffic-guard` 并行抖动**诊断**（不改判据）

1. 复现条件写清（并行 `pnpm -r test` 时哪几条红、连跑 5 次的红率）；
2. 给证据：失败时的实测 RPS 与阈值、CPU 并发数、用例耗时分布；
3. 结论二选一：**(a)** 窗口算法对调度抖动敏感 ⇒ 给「相对判据」提案（阈值改为相对基线的比值 + 允许 1 次重试），
   **(b)** 用例本身有竞态 ⇒ 给最小修复点。
4. 本轮**只诊断**，不合并任何判据改动。

## §5 硬约束

1. 可动文件仅：`scripts/probe-sandbox-r25.mts`、`scripts/check-docs-numbers.mjs`、新增 `docs/ref/elementplus-ondemand-2026-12-18.md`。
2. `apps/**`、`packages/**` **零改动**（Task 4 若定位到测试代码问题，只写提案不落地）。
3. 不联网；不引入新依赖（`pnpm-lock.yaml` 变动即违规）。
4. 禁区不变：`net/`、`gatekeeper*`、`sandbox/`、`data/`、`TVBox/`、`tvbox-assets/`、`browser-profiles/`、`.github/workflows/`。

## §6 门禁

```bash
pnpm -r typecheck
pnpm -r --no-bail test
pnpm --filter @yuedu/web test:mount
pnpm --filter @yuedu/web build
node scripts/docs-size.mjs
node scripts/check-docs-numbers.mjs
node scripts/cycle-check.mjs packages/core
node --import tsx scripts/probe-sandbox-r25.mts
```

- inject 快照 **0 差异**；首屏 **exit 0**（本轮不该变字节，若变了说明误改 `apps/web`）。
- 沙箱探针三格不得回退（池恢复 true、崩溃后 <200ms、日志无 `SECRET-TOKEN`）。

## §7 交付与汇报

`REPORT.md` / `MANIFEST.txt` / `diffstat.txt` / `commits.txt` / patch；汇报必须含：

```
- ElementPlus 评估结论（方案 A/B 对比表 + 收益预估区间 + 风险 + 建议）
- 探针校准前后两行输出（注入表 N 项 / realm 实测五项）
- docs:check 三种 SKIP 文案各自的触发条件
- traffic-guard 诊断：红率、实测值、结论 (a)/(b)
- 门禁全量数字；inject 快照；首屏字节（必须与 1,893.38 / 636.29 kB 一致）
```
