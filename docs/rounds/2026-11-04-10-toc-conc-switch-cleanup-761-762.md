# 2026-11-04-10 · #761 TOC 并发口径统一 + #762 开关清理

> 范围：只动必要代码与文档；未碰 `data/yuedu.db`、未 revert 他人改动。实验端口 3691/3692，跑完已释放。

## 1. 结论

| 项 | 现状 | 决定 |
| --- | --- | --- |
| `#761` `YUEDU_TOC_CONC` | 代码默认 `4`，`start-server.bat` 注入 `auto` | **统一为 4**：删掉 bat 注入；`auto` 保留为显式实验开关 |
| `#762` `YUEDU_VAULT_KEY` | 仅 `facade/secret-vault.ts` 读取，测试零引用 | **删除**（环境变量分支 + `scrypt` 派生辅助函数） |
| `#762` `YUEDU_BOOK_DIR` / `YUEDU_CMS_DIR` | 产品代码零读取；桌面端仍无条件注入（目录存在时） | **删除**桌面端注入与两个无用常量 |
| `#762` `YUEDU_SYNC_FETCH=auto` | 代码本无独立分支（`auto` 与缺省都走 worker） | **删除文档/注释中的 `auto` 说法**；`worker`/`curl` 保留 |

## 2. #761 实测（七猫官方源，真实网络）

方法：临时实例（`YUEDU_DATA_DIR` 副本）分别以 未设置 / `4` / `auto` 启动，
每档每本背靠背 3 次，取中位；`[toc]` 行来自服务端日志。

| 配置 | 书（章数） | wall 中位 | `[toc]` 中位 | conc | route | stall |
| --- | --- | --- | --- | --- | --- | --- |
| 未设置 | 我师兄实在太稳健了（790） | 629ms | 0.39s | 4 | fixed | 0 |
| 未设置 | 牧神记（1917） | 1077ms | 0.91s | 4 | fixed | 0 |
| `4` | 790 | 642ms | 0.44s | 4 | fixed | 0 |
| `4` | 1917 | 1068ms | 0.89s | 4 | fixed | 0 |
| `auto` | 790 | 585ms | 0.38s | 4 | fast（探测 1~2ms） | 0 |
| `auto` | 1917 | 1081ms | 0.90s | 4 | fast（探测 1ms） | 0 |

- 两次样本差（±60ms）落在七猫接口抖动内，**没有任何一档「明显更稳」**。
- 这两本书的目录是 `fast-expr`（`fast=790/1917, l1=0, worker=0`）⇒ `auto` 探测后仍选 4。
- 因此按「优先代码默认与 bat 注入一致」收口：**默认 4**，bat 不再注入。`auto` 只留给 worker 路由/实验。

## 3. #762 逐项确认

### 3.1 `YUEDU_VAULT_KEY` ⇒ 删除

- `rg 'YUEDU_VAULT_KEY\b'`（排除历史 rounds/logs/archive/tmp）：仅 `packages/facade/src/secret-vault.ts` 读取，**无测试引用**。
- 删除后默认链路不变：`<DATA_DIR>/vault.key`（首次生成，0600）；换机恢复仍可用 `YUEDU_VAULT_KEY_FILE` 指向已有密钥文件。
- 已有数据不受影响：密文由 `vault.key` 生成，删除的是「用环境变量当密钥」的旁路。
- 回归：`secret-vault-616.test.ts` **7/7**（含加密往返、旧明文迁移、换密钥不崩、无密钥 fail-open）。

### 3.2 `YUEDU_BOOK_DIR` / `YUEDU_CMS_DIR` ⇒ 删除

- `#651` 后源只从 `data/yuedu.db` 的 `sources` 表读，`packages/` 与 `apps/server` **零读取点**。
- 删除 `apps/desktop/main.js` 的 `bookDir`/`cmsDir` 常量与两行 `env.*` 注入；`prepare-dist.mjs` 注释同步。
- 剩余引用：历史 `docs/rounds|logs|archive`、旧 `scripts/probe-*.mjs`（仍会设置这两个变量，但已无人读取，属无操作）。
- `scripts/baseline-segmented.sh` 是当前在用的基线脚本，已移除注入。

### 3.3 `YUEDU_SYNC_FETCH=auto` ⇒ 删除说法

- `defaultSyncFetch` 只对 `curl` 分支特判；`auto` 与未设置都走 worker，**代码本就没有 auto 分支**。
- 删除 `sync-fetch-worker.ts` 头部与函数注释中的 `auto`；保留 `worker`（默认）与 `curl`（显式旧路径）。
- 回归：`sync-fetch-worker.test.ts` + `sync-fetch-failure.test.ts` **15/15**。

## 4. 验证

| 项目 | 结果 |
| --- | --- |
| `pnpm -r typecheck` | 8/8 workspace 项目通过 |
| server 全量 | **208/208**（58.2s） |
| facade `secret-vault-616` | 7/7 |
| core `sync-fetch-*` | 15/15 |
| engine-legado `toc-conc-630` | 8/8 |
| `pnpm check:docs` | 290 个 md，超标 0（backlog 未破 7500） |
| `pnpm check:probes` | 162 个脚本语法通过 |

### 4.1 产物

- 重打 `apps/desktop/server-bundle.mjs`：**20,365,561 B**（旧 20,365,893 B，**-332 B**）；构建 14.22s。
  该文件在 `.gitignore:30`，不入库，仅本地生效。

### 4.2 真实场景回归（新 bundle，端口 3692）

| 场景 | 结果 |
| --- | --- |
| 七猫目录（790 章） | 200，1.37s；`[toc] 790 章目录 0.69s · conc=4 · fixed · fast=790` |
| DOM 源（爱丽丝书屋 350 章） | 200，2.42s，目录 350 条 |
| 图片解密源（51漫画） | 封面 200 / 47,663 B / `image/jpeg`（`ffd8ffe0`）；detail 200 |

## 5. 改动文件

- 代码：`apps/desktop/main.js`、`apps/desktop/prepare-dist.mjs`、`packages/core/src/net/sync-fetch-worker.ts`、
  `packages/facade/src/secret-vault.ts`、`start-server.bat`、`scripts/baseline-segmented.sh`
- 文档：`docs/live/backlog.md`（只删 `#759/#761/#762` 三行）、`docs/live/project-status.md`、
  `docs/live/handover/README.md`、`docs/live/notes-probe.md`、`docs/live/notes-rss-content-images.md`、
  `docs/live/legado-parity-2026-10-24.md`、三个 `skills/*/SKILL.md`
- 产物：`apps/desktop/server-bundle.mjs`（本地重打，未入库）

## 6. 用户侧动作

1. 重启 3000 服务端（`start-server.bat` 已不再注入 `auto`，行为回到默认 4）。
2. 桌面端若有正在跑的实例：重启；要发版则按 `#764` 重打 exe（本轮未做）。
3. 若历史上曾用 `YUEDU_VAULT_KEY` 起实例：改用 `YUEDU_VAULT_KEY_FILE` 指向原有 `vault.key`，已有密文可直接读。

## 7. 仍未完成

- `#764` 便携 exe 重打包（本轮只重打了 bundle）。
- 旧 `scripts/probe-*.mjs` 中仍写着两个已退役变量（无消费者、不影响运行），未做批量清理以免扩大改动面。
- `auto` 在 worker 路由下的上限档（16）仍保留；本轮语料是 fast 路由，未覆盖该分支。
