# 架构决策记录（ADR）索引

本目录记录**会影响代码写法**的架构决策。每条决策一页，状态默认为「已采纳」；推翻时新增 ADR 并在旧文标注「被 ADR-XXXX 取代」，不原地改写历史。

| 编号 | 决策 | 状态 | 日期 |
|---|---|---|---|
| [ADR-0001](./ADR-0001-web-tsconfig-strict-batches.md) | web 的 tsconfig 分三批对齐 `tsconfig.base.json` 的 strict 子项 | 已采纳 | 2026-12-17 |
| [ADR-0002](./ADR-0002-no-api-version-prefix.md) | 不做 `/api/v2` 版本前缀，按「新增路径 + 兼容字段」演进 | 已采纳 | 2026-12-17 |
| [ADR-0003](./ADR-0003-forbid-facade-to-engine.md) | 禁止新增 facade → engine 依赖；引擎装配留在 `apps/server` | 已采纳 | 2026-12-17 |
| [ADR-0004](./ADR-0004-freeze-reader-store-exports.md) | reader store 冻结新增导出，不拆成多个 store | 已采纳 | 2026-12-17 |
| [ADR-0005](./ADR-0005-error-codes-new-code-only.md) | 错误码只约束新代码，不回头统一存量形状 | 已采纳 | 2026-12-17 |

## 写法约定

1. 标题、状态、背景、决策、后果、替代方案六段齐全；不复制评估报告原文。
2. 「背景」只写与决策直接相关的事实，附 `文件:行号` 或可复现命令；行号以 base `c5be11f` 为准。
3. 「后果」必须同时写**收益**与**代价**，代价要能被后续轮次验收。
4. 每条 ADR 不超过 7,500 非空白字符（本目录自定上限；`docs-size.mjs` 对 `docs/adr` 归 `other` 桶，只统计不判超标）。
5. 决策落地后不回改正文；补充说明写在文末「修订记录」。

## 相关文档

- 三册指南索引：[../guides/README.md](../guides/README.md)
- 开发者文档「后续迭代」章列出了这些决策对应的待办项。
