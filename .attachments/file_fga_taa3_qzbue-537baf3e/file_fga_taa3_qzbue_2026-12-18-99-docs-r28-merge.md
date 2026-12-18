# R28 合并回执 · 文档与口径同步

> 日期：2026-12-18 · base `11e063a`（R27 快照，tree `7af2c95`）· 交付 `0d6d9e4`（6 commit / 6 patch）
> 分支 `agent/docs-r28-20261218` · 合并后本地 tip `<TIP>`

## 1. 落地方式（含一处补丁冲突）

- 6 个补丁全 LF，`git am` 前 3 个干净；**`0004` 失败**：其 `package.json` hunk 基于公开快照（根 scripts 被
  `build-public-tree.mjs` 裁剪过），与内部树的 scripts 上下文不一致。
- 处理：`git apply --exclude=package.json` 取出新脚本 → 手工在内部 `package.json` 加 `"docs:check"` 一行 →
  `git am --continue`（`0005`/`0006` 随原队列自动接上）。
- 结果：**6/6 全落地**，`git diff 766beec..HEAD --stat` = **6 文件 / +275 / −53**
  （交付报 +276/−54，差 1 行来自被裁剪的根 scripts 上下文，内容等价；`docs:check` 已存在、脚本 160 行完整）

## 2. 我方合并期修正（`scripts/check-docs-numbers.mjs`，commit `3a0f1c7`）

交付的校验脚本在**内部工作树**上直接 `exit 1`，两个取数点错，与文档内容无关：

| 取数点 | 问题 | 修法 |
|---|---|---|
| `workspaceDirs()` | 把 `apps/data`（运行期数据目录，无 `package.json`）当包 ⇒ 内部 13 vs 公开 12 | 目录必须含 `package.json` 才算 workspace 包 |
| `docFiles()` | 内部树 802 篇（含 `docs/rounds` 505 篇），公开快照才 12 篇 ⇒ 天天红 | 检测到 `docs/rounds` 即 SKIP 并注释说明口径 |

修后：**8 处核对 / 8 处一致 / 1 处（docs-count）SKIP，`exit 0`**。

## 3. 四处偏差裁决

| # | 偏差 | 裁决 |
|---|---|---|
| ① | Task 3 三册数字对齐 **75 行**（预算 60） | **接受**。多出的 15 行是为保住「逐包表」（把 12 个包的用例数逐个列出），信息量正向，不是排版膨胀 |
| ② | BASELINE 的「主 chunk 775.10 kB」不可复现，实测 **795.65 kB** | **接受，是我写错**。我抄了 Vite 打印值（按 1000 进制标 kB），实测 `814,750 B ÷ 1024 = 795.65 KiB`，交付用 `ls -l` 取字节再换算，方法正确。已在手册第 280 行按实测更正 |
| ③ | 「vm 下 `console` 可见」与实现不一致 | **文档对，我任务书写错**。查 `__yueduWebGlobals()`（`worker-pool.ts:2492`）：注入表 14 项（`URL/URLSearchParams/TextEncoder/TextDecoder/atob/btoa/structuredClone/performance/crypto/AbortController/fetch/setTimeout/clearTimeout/setInterval/clearInterval/queueMicrotask`）**没有 `console`**，规则脚本应使用 `java.log`。R25 探针那格 `console=object` 属测量口径差（探的是 worker 主作用域而非 vm realm 内）⇒ 排入 R29 Task 2 修正探针 |
| ④ | 6 个补丁全 LF、无需 `--keep-cr` | **核对属实**（本章 §1 的失败原因与行尾无关，是 `package.json` 上下文） |

## 4. 门禁（本机全量实测）

| 门禁 | 结果 |
|---|---|
| `pnpm -r typecheck` | 11/11 |
| `pnpm -r --workspace-concurrency=1 --no-bail test` | **4,245 例 / 4,243 pass / 0 fail / 2 skip**（与 R27 相同，本轮零实现改动） |
| `pnpm --filter @yuedu/web test:mount` | **152/152**（124.6s） |
| `pnpm --filter @yuedu/web build` | exit 0；首屏 1,893.38 kB / 636.29 kB（不变） |
| `node apps/desktop/build-server.mjs` | 20.6 / 12.4 / 17.9 MB，补丁 6/6/6 |
| `node scripts/docs-size.mjs` | **802 篇 / 超标 0** |
| `node scripts/cycle-check.mjs packages/core` | SCC 0 |
| `node scripts/check-docs-numbers.mjs` | **8/8 一致 + 1 SKIP，exit 0** |
| inject 快照 | **与 R27 逐字节相同**（`ROUTE_LINES=211`、`5XX=0`） |

## 5. 公开快照

- 快照 **`2e557da`**（tree `5c623e0`，父 `11e063a`，**1,445 文件 / 15 份文档**），脱敏通过
- 脱敏检查**误报一处并已修**（我方，`scripts/check-public-desensitize.mjs`，commit `eb50313`）：
  手册新增的示例 `` `token=***` `` 被「凭据字段」规则当成真凭据。规则改为**只在值不是 `***`/`<...>` 占位时**才报，
  并做自检：`token=abc123def456` 仍匹配（真实凭据照拦）。理由：掩码值不含任何凭据，属误报；
  但我没有放宽其它任何一条（外链白名单等原样）。
- 推送 `20.6.7.17` 一次成功，API 复核 `main = 2e557da` ✔

## 6. 远端分支与遗留

- `agent/docs-r28-20261218` 远端 tip **`297cbc6`**；`git diff 该分支 HEAD -- packages apps` **零输出**（本轮零实现改动，符合预期）
- 已打 `archive/agent-docs-r28-297cbc6` → 删除远端分支 → 待 API 复核只剩 `main`

1. **R29 排期**：ElementPlus 按需引入（先评估后落地）、探针 `console` 口径修正、`traffic-guard` 并行抖动诊断。
2. `docs:check` 的 SKIP 提示语沿用了首屏那条文案（"首屏未构建属正常"），措辞会在 R29 一并修掉。
3. 首屏底座（vue + element-plus + CSS）仍 ~1.6 MB；本轮的 795.65 kB 是入口 chunk，不含 vendor。

## 7. 回滚

```bash
git reset --hard 766beec
```
