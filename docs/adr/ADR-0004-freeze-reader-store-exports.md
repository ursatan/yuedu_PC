# ADR-0004：reader store 冻结新增导出、不拆多 store

- **状态**：已采纳
- **日期**：2026-12-17
- **适用**：`apps/web/src/stores/reader.ts`

## 背景

`apps/web/src/stores/reader.ts` 是 Pinia 的单个 `defineStore('reader', ...)`（`:291`），文件 **3,852 行**，内部有约 206 个顶层 `const`/`function` 声明，被 **59 个** `.ts`/`.vue` 文件引用（`grep -rn "stores/reader" apps/web/src | wc -l`）。

它同时承载了：书籍详情、目录、章节正文、翻页/滚动状态、书签、高亮、进度、缓存任务、换源、净化开关、阅读器 UI 状态（顶栏/面板/最大化）等。R13 已把**页内导航、HTML 壳、工具栏显隐**拆到三个 composable（`useReaderFrameNav.ts`、`useReaderHtmlShell.ts`、`useReaderToolbar.ts`），但 store 本身没有拆。

拆分看起来很美，但当前拆的代价被低估了：

- store 的 state 与 computed 互相引用（例如目录派生依赖详情、进度依赖章节键），拆开后要建跨 store 订阅，**响应式时序**会变；
- 59 个引用方大多直接解构 store，拆成多 store 需要改调用点，属于跨页面改动；
- 现有测试（web 877 例 + mount 148 例）大量以 store 为入口，拆分会让断言从「一个 store 的行为」变成「多个 store 的协作」，回归定位变难；
- 阅读器是**最高频路径**，任何时序变化都表现为「偶发丢进度/目录不刷新」，极难复现。

同时，新功能仍在往 reader store 里加东西（朗读、统计等），如果不设闸，文件会继续膨胀到 5,000 行以上。

## 决策

1. **冻结新增导出**：`reader.ts` 不再新增 `export`（类型、函数、常量都算）。修 bug 可以改内部实现，不得扩大公共面。
2. **不拆多 store**：本轮及后续可预见轮次内，保持单 `useReaderStore`；不按「详情/目录/正文/UI」拆成四个 store。
3. 新能力优先落到**独立 store 或 composable**：
   - 已有先例：`stores/read-aloud.ts`、`stores/audio.ts`、`stores/search.ts`、`stores/downloads.ts`；
   - 阅读器内部逻辑优先放 `composables/useReader*.ts`，由组件组合，不回流 store。
4. 需要复用 reader store 的状态时，通过**只读入参**传入新模块（例如把 `chapterKey` 作为参数），不让新模块反向 import store。
5. 例外流程：确需新增导出时，在 PR 描述里写「为什么不能放 composable/独立 store」，并在本 ADR 追加修订记录；连续两次例外即触发拆分评估。

## 后果

**收益**

- 阅读器核心状态只有一份，响应式时序不变，回归风险最低。
- 新功能默认落在独立模块，store 体积不再增长；`read-aloud` / `downloads` 已经证明这条路可行。
- 59 个引用方不需要改，R13 拆出的三个 composable 可以继续演进。

**代价**

- `reader.ts` 仍是 3,852 行的大文件，阅读与定位成本高；新人容易在文件里越加越多。
- 独立 store 之间会出现「谁先初始化」的顺序问题，需要约定：reader store 先于功能 store 建立，功能 store 只读不写 reader 状态。
- 「冻结导出」会让某些临时需求绕路（多传参数），短期不如直接加一个 getter 方便。

**验收**

- `git diff` 中 `apps/web/src/stores/reader.ts` 的 `export` 行数不增加；评审可直接数 diff 里以 `+export` 开头的行。
- 新增功能目录（`stores/*.ts` 或 `composables/useReader*.ts`）有对应测试；reader store 的测试不改断言口径。
- 若出现拆分提案，必须先给出「59 个引用方的迁移清单 + 响应式时序对比 + 回归用例」，否则不进入实施。

## 替代方案

1. **按领域拆成 4 个 store**：理论清晰，但需要重写 59 个调用点与大量断言，且阅读器时序风险最高。当前不做。
2. **把 reader.ts 改成多个 composable 再组合成 store**：文件会变小，但公共面仍是同一个 store，收益主要是可读性；可作为将来重构路径，不改变本 ADR 的「不新增导出」。
3. **引入状态机（XState 等）重写阅读器状态**：依赖新库、迁移成本高，且与现有 Pinia 生态不一致。否决。

## 修订记录

- 2026-12-17：首版。行数与引用方数量基于 base `c5be11f` 实测。
