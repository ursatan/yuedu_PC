# MANIFEST · R31

base `5b5febb`（tree `1b0b701`）→ 分支 `agent/r31-20261219`，4 个提交。

## 提交

| # | 提交 | 主题 | 文件 |
|---|---|---|---|
| 1 | `832a28d` | fix(core): RateGate 丢唤醒 | `packages/core/src/net/semaphore.ts`（+14/−0） |
| 2 | `5c4535e` | feat(web): per-chunk 硬门槛 | `apps/web/scripts/check-bundle-budget.mjs`（+87/−3）、`apps/web/tests/bundle-budget.test.ts`（+22/−4） |
| 3 | `4744d4b` | feat(scripts): inject 快照正式化 | `scripts/inject-snapshot.mts`（新增 181）、`scripts/inject-endpoints.json`（新增，28,610 B）、`package.json`（+1 行） |
| 4 | `63d9b5d` | docs: 三册数字 + 锚点 | `docs/guides/README.md`、`docs/guides/developer-guide.md`、`docs/guides/user-guide.md`、`scripts/check-docs-numbers.mjs`（+45） |

`git diff --stat 5b5febb..HEAD` 见 `diffstat.txt`：10 文件 / +1,629 / −23。

## 文件清单（白名单对照）

| 任务书白名单 | 本轮是否改 | 说明 |
|---|---|---|
| `packages/core/src/__tests__/traffic-guard.test.ts` | 否 | 真因在生产代码，用例未动 |
| `packages/core/src/__tests__/hybrid-worker-source.test.ts` | 否 | 未复现（0/115），无证据不改 |
| `apps/web/scripts/check-bundle-budget.mjs` | 是 | per-chunk 门槛 + `--json` 加字段 |
| `scripts/check-docs-numbers.mjs` | 是 | +3 条 METRICS |
| `scripts/inject-snapshot.mts` | 新增 | 见任务书 §4 |
| `scripts/inject-endpoints.json` | 新增 | 库内基线（211 条） |
| `scripts/build-public-tree.mjs`（仅 KEEP 两行） | **不可改** | 该文件不在公开快照（内部工具），见 REPORT §7.3 |
| 根 `package.json`（一行） | 是 | `inject:snapshot` |
| `docs/guides/*.md`（只改数字与清单） | 是 | 3 册 |
| 生产代码例外（≤40 行） | 是（14 行） | `packages/core/src/net/semaphore.ts`，理由见 REPORT §1.1④ |
| **例外报备**：`apps/web/tests/bundle-budget.test.ts` | 是 | 用例④ fixture 必须跟着单块门槛改，否则门禁必红（REPORT §7.5） |

禁区内文件**均未触碰**：`gatekeeper*`、`data/`、`TVBox/`、`tvbox-assets/`、`browser-profiles/`、
`.github/workflows/`、`packages/core/src/sandbox/worker-pool.ts`（含 CRLF）。
`pnpm-lock.yaml` 未变动（`git diff --name-only` 不含它）；零新依赖；全程未联网（inject 的 2 条出网路由跳过）。

## 交付物

| 文件 | 内容 |
|---|---|
| `REPORT.md` | 红率表 / 失败栈 / 真因 / 自检输出 / 门禁全量数字 / 偏差报备 |
| `MANIFEST.md` | 本文件 |
| `diffstat.txt` | `git diff --stat 5b5febb..HEAD` |
| `commits.txt` | 4 条提交标题 |
| `patches/000{1..4}-*.patch` | `git format-patch 5b5febb..HEAD` |
| `r31-delivery.zip` | 以上文件的打包 |

## 行尾

全部改动文件 LF（逐文件 `grep -c $'\r'` = 0）。
`packages/core/src/sandbox/worker-pool.ts` 仍是 **CRLF**，但本轮未改 ⇒ 补丁**不需要** `git am --keep-cr`。

## 复算命令

```bash
git am delivery-r31/patches/*.patch                       # 或 git cherry-pick 832a28d..63d9b5d
pnpm -r typecheck
pnpm -r --workspace-concurrency=1 --no-bail test
pnpm --filter @yuedu/web test:mount
node apps/web/scripts/check-el-registry.mjs
pnpm --filter @yuedu/web build                            # 内含 check-bundle-budget
node apps/web/scripts/check-bundle-budget.mjs --json
node scripts/docs-size.mjs
node scripts/check-docs-numbers.mjs
node scripts/cycle-check.mjs packages/core
npx tsx scripts/probe-sandbox-r25.mts
pnpm inject:snapshot tmp/r31.json                         # = tsx scripts/inject-snapshot.mts
```
