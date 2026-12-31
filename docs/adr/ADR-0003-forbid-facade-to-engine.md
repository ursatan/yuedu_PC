# ADR-0003：禁止新增 facade → engine 依赖

- **状态**：已采纳
- **日期**：2026-12-17
- **适用**：`packages/facade/**`、`apps/server/**`

## 背景

依赖方向的设计目标是：

```text
apps/web ──HTTP──> apps/server ──> packages/facade ──> packages/core
                                   apps/server ──> packages/engine-* ──> packages/core
```

即 **facade 只做门面与编排，不认具体引擎；引擎由宿主（apps/server）装配后注入。**

现状有两处需要说清：

1. `packages/facade/package.json` 的 `dependencies` 是 `@yuedu/core` 与 `@yuedu/tvbox-config`。**例外已清零**（2026-12-18，R22）：导入器需要的 TVBox 配置判据（`isTvBoxConfig` / `normalizeConfig` / `triageSite` / `toCmsSource` …）已抽成独立**配置层** `@yuedu/tvbox-config`，facade 依赖的是「配置层」而不是「引擎」。
2. `packages/facade/src/hub.ts` 的 import 列表里**没有**任何 `@yuedu/engine-*`；引擎实例是 `apps/server/src/app.ts:47-61` 引入、装配后交给 Hub 的。`app.ts` 同时从 `@yuedu/facade` 取 `EngineHub`（`:19`）。

如果没有明确规则，最容易发生的退化是：某个引擎特有的归一逻辑「顺手」写进 `hub.ts`，于是门面开始依赖引擎 A 的实现细节，引擎 B/C 的等价逻辑被漏掉，最终 facade 变成第二个 `app.ts`。

## 决策

1. **例外已清零，基线表为空**：`packages/facade/src/__tests__/arch-04-engine-imports.test.ts` 的 `BASELINE_ALLOWED` 必须为空（R22 起；「名单不许腐烂」机制与空表校验保留）。facade 对 TVBox 的需求只允许走 `@yuedu/tvbox-config`（无网络、无状态的配置层纯函数）；不得在 facade 内 `new` 引擎、不得调用引擎的 `run/detail/content`。
2. **禁止新增** `@yuedu/engine-*` 到 `packages/facade/package.json`，也禁止在 `hub.ts` 里 `import` 引擎实现。
3. 引擎装配、能力声明、动作分发所需的引擎实例，一律由 `apps/server` 注入；Hub 只依赖 `EngineRegistry` 这类**契约**（`packages/core/src/contract/engine.ts`）。
4. 需要跨引擎共享的纯逻辑，下沉到 `packages/core`；TVBox 配置层若将来要脱离 engine-tvbox，迁到 core 或独立配置包（R22 已落地为 `@yuedu/tvbox-config`，见「修订记录」），迁完即删例外。
5. 评审判据：`packages/facade/**`（**含测试文件**）不得出现 `@yuedu/engine-`（`git grep` 0 命中）；`packages/facade/package.json` 的 dependencies 变动必须在本 ADR 的「修订记录」里说明。

## 后果

**收益**

- 门面保持引擎无关，新增引擎不需要改 facade；`apps/server` 是唯一装配点，路由注册顺序与引擎注册顺序仍是一处契约。
- 引擎实现细节不会从 facade 泄漏到 Web/桌面端；core 的契约层仍是唯一共享面。
- 单测可以用假引擎测 Hub 的编排，不需要拉起四个引擎。

**代价**

- `importer.ts` 对 TVBox 纯函数存在编译期依赖，打包时 engine-tvbox 会进 facade 的依赖图；这是已知例外，不是零成本。
- 某些「跨引擎归一」如果确实需要引擎知识，只能通过 core 契约表达，短期会多一层类型定义。
- 审计需要一条可执行判据（见验收），否则规则会随人员更替失效。

**验收**

```bash
# 1) 整个 facade（含测试）不得出现 engine-*：repo → 0 命中
git grep -n "@yuedu/engine-" -- packages/facade      # 期望无输出
# 2) facade 的 dependencies 不含 engine-*
node -e "const p=require('./packages/facade/package.json');console.log(Object.keys(p.dependencies).filter(k=>k.includes('engine')))"
# 期望 []
```

新增例外必须同时更新本 ADR，并在 PR 描述里说明「为什么不能下沉到 core」。

## 替代方案

1. **让 facade 直接编排四个引擎**：会把「引擎注册/能力矩阵/错误归一」全部堆进门面，`app.ts` 的装配契约失去唯一性。否决。
2. **新建 `@yuedu/orchestrator` 包承载装配**：方向正确但当前 `apps/server` 已承担该职责，新增包只会多一层间接。暂不做；若将来出现第二个宿主（CLI/批处理）再评估。
3. **把 TVBox 分诊复制进 facade**：会制造两份判据（本仓已多次因「两处各写一份」漂移）。否决。

## 修订记录

- 2026-12-17：首版。现有例外 `@yuedu/engine-tvbox` 予以保留，未在本轮移除。
- 2026-12-18（R22）：**例外清零**。TVBox **配置层**（`config/{model,triage,guard,cms,shell,paths}.ts`，以及 facade 也要用的仓库形态判据 `detectRepoScope`）抽成 `@yuedu/tvbox-config`（`packages/tvbox-config`，`private`，依赖只有 `@yuedu/core`）；`@yuedu/engine-tvbox` 原样 re-export 保住公开 API，`@yuedu/facade` 改依赖该配置包并删除 `BASELINE_ALLOWED` 的唯一例外。
  - **包名与范围修订**：决策 4 原写的逃生路线是「迁 core 或独立 `@yuedu/source-triage` 包」；实际搬迁的是**整个配置层**（模型/分诊/Guard 映射/CMS 投影/外壳/路径），不止 triage ⇒ 包名定为 `@yuedu/tvbox-config`。
  - **验收口径**：由「只看 `hub.ts` 的 import」收紧为 **repo 级** `git grep -n "@yuedu/engine-" -- packages/facade` ⇒ 0 命中；`BASELINE_ALLOWED` 断言必须为空。
