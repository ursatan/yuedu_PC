# R29 输入 · 基线（R28 合并后实测，2026-12-18）

> base 快照：**`2e557da`**（tree `5c623e0`，**1,445 文件 / 15 份文档**；R28 合并后的公开快照）
> 本地源码 tip：`0d6d9e4` + 我方 `3a0f1c7`（check-docs-numbers 口径）+ `eb50313`（脱敏误报）

## 测试与门禁基线

| 项 | 值 |
|---|---|
| typecheck | 11/11 |
| 全量串行 | **4,245 例 / 4,243 pass / 0 fail / 2 skip** |
| core / engine-legado / web / server | 1548 / 366 / 895 / 643 |
| mount | 152/152 |
| web build | exit 0；首屏 **1,893.38 kB / gzip 636.29 kB** |
| 入口 chunk | **814,750 B（795.65 KiB）** |
| vendor-element | **917.39 KiB** |
| 三产物 | 20.6 / 12.4 / 17.9 MB（补丁 6/6/6） |
| docs-size | 803 篇 / 超标 0（公开快照 15 篇） |
| docs:check | 8/8 一致 + 1 SKIP，exit 0 |
| cycle-check core | SCC 0 |
| inject | 211 条 / 50,004 B（`ROUTE_LINES=211`、`5XX=0`） |

## 沙箱基线（不得回退）

| 指标 | R27/R28 实测 |
|---|---|
| 池恢复 / 崩溃后求值 | true / 92 ms（RSS Δ 12.4 MB） |
| 死循环切断 | 814 ms / 800 ms，心跳 51 |
| P50 / P95 | 3 / 50 ms |
| C-5 | 返回值 `["","","","",""]`，worker diag 1 vs L1 1 |
| 日志脱敏 | 三处无 `SECRET-TOKEN` |
| 注入表 | `__yueduWebGlobals()` **14 项，无 `console`** |

## 关键位置

| 用途 | 文件 |
|---|---|
| 首屏门槛 | `apps/web/scripts/check-bundle-budget.mjs`（`--json` 给 rawBytes/gzipBytes） |
| vendor 分块 | `apps/web/vite.config.*` 的 `manualChunks`（6 块） |
| 沙箱注入表 | `packages/core/src/sandbox/worker-pool.ts:2492`（`__yueduWebGlobals`） |
| 沙箱探针 | `scripts/probe-sandbox-r25.mts`（隔离面在 worker 主作用域测，需改到 realm 内） |
| 文档数字校验 | `scripts/check-docs-numbers.mjs`（SKIP 文案需按指标区分） |
| traffic-guard | `packages/core/src/__tests__/` 里 RPS 时序用例（并行时抖） |

## 授权与禁区

- 可动：`scripts/probe-sandbox-r25.mts`、`scripts/check-docs-numbers.mjs`、新增 `docs/ref/elementplus-ondemand-2026-12-18.md`。
- **零改动**：`apps/**`、`packages/**`（ElementPlus 本轮只评估；traffic-guard 只诊断）。
- 禁区：`net/`、`gatekeeper*`、`sandbox/`、`data/`、`TVBox/`、`tvbox-assets/`、`browser-profiles/`、`.github/workflows/`。
