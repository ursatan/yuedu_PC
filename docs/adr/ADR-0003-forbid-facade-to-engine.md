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

1. `packages/facade/package.json` 的 `dependencies` 只有 `@yuedu/core` 与 `@yuedu/engine-tvbox`。后者是**已存在的例外**：导入器要用 TVBox 的 `isTvBoxConfig` / `triageSite` 等**纯函数**做格式分诊（`packages/facade/src/importer.ts`）。
2. `packages/facade/src/hub.ts` 的 import 列表里**没有**任何 `@yuedu/engine-*`；引擎实例是 `apps/server/src/app.ts:47-61` 引入、装配后交给 Hub 的。`app.ts` 同时从 `@yuedu/facade` 取 `EngineHub`（`:19`）。

如果没有明确规则，最容易发生的退化是：某个引擎特有的归一逻辑「顺手」写进 `hub.ts`，于是门面开始依赖引擎 A 的实现细节，引擎 B/C 的等价逻辑被漏掉，最终 facade 变成第二个 `app.ts`。

## 决策

1. **冻结现有例外**：`@yuedu/engine-tvbox` 是 facade 唯一的引擎依赖，用途限定为**无网络、无状态的配置分诊纯函数**；不得在 facade 内 `new` 引擎、不得调用引擎的 `run/detail/content`。
2. **禁止新增** `@yuedu/engine-*` 到 `packages/facade/package.json`，也禁止在 `hub.ts` 里 `import` 引擎实现。
3. 引擎装配、能力声明、动作分发所需的引擎实例，一律由 `apps/server` 注入；Hub 只依赖 `EngineRegistry` 这类**契约**（`packages/core/src/contract/engine.ts`）。
4. 需要跨引擎共享的纯逻辑，下沉到 `packages/core`；TVBox 分诊若将来要脱离 engine-tvbox，迁到 core 或独立 `@yuedu/source-triage` 包，迁完即删例外。
5. 评审判据：`packages/facade/src/hub.ts` 的 import 段不得出现 `@yuedu/engine-`；`packages/facade/package.json` 的 dependencies 变动必须在本 ADR 的「修订记录」里说明。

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
# 1) hub 不得直接依赖引擎实现
grep -n "@yuedu/engine-" packages/facade/src/hub.ts        # 期望无输出
# 2) facade 的引擎依赖只允许 engine-tvbox
node -e "const p=require('./packages/facade/package.json');console.log(Object.keys(p.dependencies).filter(k=>k.includes('engine')))"
# 期望 ["@yuedu/engine-tvbox"]
```

新增例外必须同时更新本 ADR，并在 PR 描述里说明「为什么不能下沉到 core」。

## 替代方案

1. **让 facade 直接编排四个引擎**：会把「引擎注册/能力矩阵/错误归一」全部堆进门面，`app.ts` 的装配契约失去唯一性。否决。
2. **新建 `@yuedu/orchestrator` 包承载装配**：方向正确但当前 `apps/server` 已承担该职责，新增包只会多一层间接。暂不做；若将来出现第二个宿主（CLI/批处理）再评估。
3. **把 TVBox 分诊复制进 facade**：会制造两份判据（本仓已多次因「两处各写一份」漂移）。否决。

## 修订记录

- 2026-12-17：首版。现有例外 `@yuedu/engine-tvbox` 予以保留，未在本轮移除。
