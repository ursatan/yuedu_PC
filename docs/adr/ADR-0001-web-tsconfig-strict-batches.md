# ADR-0001：web 的 tsconfig 分三批对齐 strict 子项

- **状态**：已采纳
- **日期**：2026-12-17
- **适用**：`apps/web/tsconfig.json`

## 背景

`apps/web/tsconfig.json` **不继承** `tsconfig.base.json`（文件头注释已写明「本仓一贯如此」），目前只打开了 `"strict": true`。根 `tsconfig.base.json:11-16` 另有五项更严的子项：

| 子项 | base | web 现状 | 直接打开的主要风险 |
|---|---|---|---|
| `noImplicitOverride` | 开 | 未开 | 少量类方法缺 `override`，机械可修 |
| `noFallthroughCasesInSwitch` | 开 | 未开 | 可能暴露真实逻辑缺陷，需逐处确认 |
| `noUnusedLocals` | 开 | 未开 | 重构残留变量，量大但零风险 |
| `noUnusedParameters` | 开 | 未开 | 事件回调签名普遍不用参数，需 `_` 前缀 |
| `noUncheckedIndexedAccess` | 开 | 未开 | 影响最大：数组/字典取值全部变成 `T \| undefined`，会扩散到数百处 |

同时，web 的 `lib` 已单独提到 `ES2024`（`apps/web/tsconfig.json:12`），原因是 `packages/core` 的 `worker-pool.ts` 使用 `Atomics.waitAsync` 需要 ES2024 声明。**这条差异必须保留**，不能为了「统一」把 web 改回继承 base。

一次性打开五项会让 `vue-tsc --noEmit` 产生无法按主题审阅的错误墙，且 `pnpm -r typecheck` 会长期红，掩盖真实回归。

## 决策

分三批推进，每批一个独立提交，批间以 `pnpm --filter @yuedu/web typecheck` 全绿为准：

1. **第一批（低风险、机械修复）**：`noImplicitOverride`、`noFallthroughCasesInSwitch`、`noUnusedLocals`、`noUnusedParameters`。只改 web 自己的 `tsconfig.json`，不碰 base；不使用 `// @ts-expect-error` 批量压制。
2. **第二批（局部收口）**：先对 `src/utils/**`、`src/composables/**` 打开 `noUncheckedIndexedAccess`，用局部 `tsconfig` 或文件级类型收窄验证成本，再决定是否推到 `src/views/**`。
3. **第三批（全量）**：全目录打开 `noUncheckedIndexedAccess`，与新代码同批评审；在此之前**新写的代码按第三批标准写**（取数组元素先判空）。

`lib: ["ES2024", ...]` 与「不继承 base」两条现状保持不变；本 ADR 只对齐**检查子项**，不改变模块解析与输出。

## 后果

**收益**

- 类型检查的错误量按批次可控，每批都能单独回滚。
- `noUnusedLocals/Parameters` 先清掉死代码，第三批的 diff 会小很多。
- 新代码提前按最严标准写，第三批不再是「一次性还债」。

**代价**

- 中间状态存在「base 比 web 严」的配置漂移，必须靠 ADR 与提交信息解释，不能靠读配置推断。
- 第三批未完成前，`pnpm -r typecheck` 全绿**不等于** web 已达到 base 标准；评审时不能把「绿」当成「等价」。
- 第二批如果证明 `views/**` 成本过高，需要再写一条 ADR 记录降级理由，不能默默停在半途。

**验收**

- 每批提交后 `pnpm --filter @yuedu/web typecheck` 通过，且该批打开的子项在 `apps/web/tsconfig.json` 中可见。
- 第三批完成后，`apps/web/tsconfig.json` 的检查子项与 `tsconfig.base.json:11-16` 逐项一致（`lib` 差异除外）。

## 替代方案

1. **直接继承 `tsconfig.base.json`**：一次打开五项，错误量不可按主题拆分，且会把 `lib` 差异一起带进来。否决。
2. **维持现状、只靠 ESLint**：`vue-tsc` 是当前唯一的前端类型门禁，ESLint 不能替代索引访问检查。否决。
3. **只做第一批，放弃 `noUncheckedIndexedAccess`**：会长期保留「数组越界靠运行时」的缺口，与 core 的严格度不一致。否决，但允许分批延后。

## 修订记录

- 2026-12-17：首版。三批的**实测错误数尚未统计**（本轮为纯文档轮），第二批的范围以实测为准。
