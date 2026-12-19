# R29 合并回执 · ElementPlus 评估与观测校准

> 日期：2026-12-19 · base `2e557da`（R28 快照，tree `5c623e0`）· 交付 `d1aaec3`（3 commit / 3 patch）
> 分支 `agent/…-r29` · 合并后本地 tip `680ec44`（本回执为第 9 个 commit）
> 补丁 `6 文件 / +498 / −8`（含交付文档 4 个），本轮 `apps/**`、`packages/**` **零改动**

## 1. 落地方式

- 3 个补丁全 LF，`git am --keep-cr` **3/3 干净**（`0001` 探针 → `0002` 评估文档 → `0003` 交付文档）。
- 落地 commit：`3369a62`（探针 realm 校准，+32/−8）、`51bd634`（`docs/ref/elementplus-ondemand-2026-12-18.md` 166 行）、
  `e0f229f`（REPORT / MANIFEST / diffstat / commits）。
- 无冲突、无 `package.json` hunk 问题（本轮不动根 scripts）。

## 2. 四条反馈的裁决

| # | AgentTeam 反馈 | 裁决 |
|---|---|---|
| ① | **Task 3 没落地**：`scripts/check-docs-numbers.mjs` 不在公开快照 `2e557da`（公开 `scripts/` 5 个 vs 手册写 6 个），和 `cycle-check` / `probe-sandbox` 一样被 KEEP 漏掉 | **接受，且由我修**（用户指示「Task3:->你来解决」）。见 §3-1：加进 `build-public-tree.mjs` 的 KEEP，并在**公开树实体**上跑通 `docs:check` |
| ② | **Task 2 推翻前两轮口径**：`console=object` 不是隔离面泄漏，是 Node 给每个 vm context 注入宿主 `console`；`pool.eval({vm:true})` 本就走 `runInContext`；注入表实测 **16 项**（任务书写 14），`process/require/Buffer=undefined`、`fetch/console=function/object` | **接受，是我写错**。R28 偏差③ 里我按「探针测错了作用域」下的结论不成立——探针本来就测在 realm 内，`console` 只是**表外但 Node 必带**。手册第 737 行已按实测改写（§3-2） |
| ③ | **Task 4 抖动对象错了**：`traffic-guard` 10 次全绿（0/10 红），真红的是 `#105 分片` 3/5、`JS_TIMEOUT@parse` 20,019 ms；建议 (a) 相对判据「放行时刻 ≥ 900 ms」+ 允许 1 次重试，`#105` 另给显式 `timeoutMs` | **接受**。我任务书把抖动归到 `traffic-guard` 是错的；修复排进 R30（§6） |
| ④ | **ElementPlus 方案 A 无效、建议 B**：A 的 `ElementPlusResolver` 的 `from` 仍是 `element-plus/es` 根入口，JS 一分不省（−0.27%），只省 CSS，还要多 1 个 devDependency（实测带进 31 个包）；B 深路径手写注册：`vendor-element` 917.39 → **190.86 KiB（−79.2%）**、CSS 364,058 → 80,432 B、首屏 **1,166.87 / 405.77 kB（−38.4% / −36.2%）** | **采纳 B**，且认可「只省 CSS 不算方案 A 的收益」这条判据。三步拆分（样式 → 深路径 JS → 防漂移脚本）原样进 R30，门槛 **不放宽**（2.5 MB / 800 kB） |

## 3. 我方合并期修正（5 处，均单独 commit）

| # | 问题 | 修法 | commit |
|---|---|---|---|
| 1 | 公开快照 `scripts/` 只有 5 个（`docs:check` 在公仓**永远跑不了**，手册「6 个」无人守） | `build-public-tree.mjs` 的 KEEP 补 `check-docs-numbers.mjs` ⇒ 公开 `scripts/` **6 个**，根 `docs:check` 不再被 `pruneRootScripts` 摘掉 | `1cdc10d` |
| 2 | 手册 `console` 口径两轮都写反（R25 写「可见」、R28 写「不可见但探针测错作用域」） | `developer-guide.md` 改为：注入表**不含** `console`，但 **Node 给每个 vm context 带宿主 `console`** ⇒ `console.log` 打得出来、但**不脱敏**、会绕过 `redact()`；规则要打日志用 `java.log` | `93a1040` |
| 3 | 探针在**子用例失败**时不是报错、而是父进程 `TypeError` 崩（`Cannot read properties of undefined (reading 'kind')`），真正错因被吞 | `mdTable` 只取跑通的用例、失败用例单列一行；末尾对 `{case,error}` 记 `exit 1` 并在 stderr 报「哪个用例 + 为什么」 | `6166175` |
| 4 | R28 遗留：`docs:check` 的 SKIP 提示全部套用「首屏未构建属正常」，`docs-count` 被跳时提示是错的 | 按指标给原因（`SKIP_NOTE`）：首屏两条 = 未构建；`docs-count` = 内部树含 `docs/rounds`、仅公开快照口径 | `046f2ad` |
| 5 | 交付 `0003` 把 `REPORT.md` / `MANIFEST.txt` / `diffstat.txt` / `commits.txt` 写进**仓库根**，`build-public-tree` 不剔根文件 ⇒ 会随公开快照把内部用例数、偏差清单、脚本名带出去（历轮 `git log main` 仅本轮有） | 从树里移出（交付产物留在交付目录/补丁里） | `680ec44` |

## 4. 门禁（本机全量实测）

| 门禁 | 结果 |
|---|---|
| `pnpm -r typecheck` | **11/11**（`Scope: 12 of 13`，desktop 无 `typecheck` 脚本） |
| `pnpm -r --workspace-concurrency=1 --no-bail test` | **4,245 例 / 4,243 pass / 0 fail / 2 skip**（`tmp\gate-test29.log`）<br>逐包：core 1548 · web 895 · server 643 · engine-legado 366 · engine-tvbox 182(1 skip) · engine-maccms 190 · engine-rss 161 · facade 62 · sidecar-jvm 59 · sidecar-py 16 · tvbox-config 4 · desktop 119(1 skip) |
| `pnpm --filter @yuedu/web test:mount` | **152/152**（27 文件，107.9s） |
| `pnpm --filter @yuedu/web build` | exit 0；首屏 **1,893.38 / 636.29 kB**（与基线逐字相同）；`vendor-element` 939,407 B（= 917.39 KiB，未动） |
| `node apps/desktop/build-server.mjs` | 20.6 / 12.4 / 17.9 MB，补丁 **6/6/6** |
| `node scripts/docs-size.mjs` | **804 篇 / 超标 0** |
| `node scripts/cycle-check.mjs packages/core` | 376 文件 / 899 边 / **SCC 0** |
| `node scripts/check-docs-numbers.mjs` | **8 处核对 / 8 一致 / 1 SKIP（docs-count），exit 0** |
| `node --import tsx scripts/probe-sandbox-r25.mts` | **exit 0**；注入表 **16 项**；`realm = object/undefined/undefined/undefined/function`（console/process/require/Buffer/fetch）；diff 0；池恢复 true（108 ms）、死循环 819/800 ms、C-5 worker 1 = L1 1 |
| inject 快照 | **与 R28 逐字节相同**（sha256 `3031D2A0…90C137`，`ROUTE_LINES=211`、`5XX=0`） |

> 探针一条实测限制（写下来免得再当红）：**不能与 `pnpm -r typecheck` 并跑**。本轮两次在 `vue-tsc` 满载时触发子进程 30 s 硬超时
> （c5 / bomb），串行单独跑 5/5、bomb 子进程 3/3 全绿（339–470 ms 崩溃、6–8 s 整轮）。§3-3 的修正让这类失败**报出原因**而不是崩在 `mdTable`。

## 5. 公开快照（Task 3 的直接证据）

- 新 tree **`3e9a7dd`**（`build-public-tree.mjs main`）→ **1,446 文件 / 15 份文档 / `scripts/` 6 个**；`REPORT/MANIFEST/diffstat/commits` 已不在树里。
- 脱敏检查：**通过**（1,446 文件 / 15 份文档）。
- **公开树实体复算**（`git archive` 解包到临时目录后直接跑）：`node scripts/check-docs-numbers.mjs` ⇒
  **7 处核对 / 7 一致 / 0 不一致，`exit 0`**（`bundle-raw`/`bundle-gzip` 因未构建跳过；`docs/guides/developer-guide.md:126` 的「docs 篇数 12」在公开树上也核对成立）。
  也就是说：`2e557da` 上「公仓 `docs:check` 永远跑不了」的问题**已消除**，不再是「手册写 6 个、实际 5 个」。

## 6. 远端分支与遗留

- `agent/…-r29` 远端同步后零差异 → 打 `archive/…` 标签 → 删除远端分支 → `git ls-remote --heads` 复核只剩 `main`。

1. **R30（已出任务书）**：ElementPlus 方案 B 三步落地（样式 → 深路径 JS → 防漂移脚本）、`#105 分片` 抖动修复 + `traffic-guard` 相对判据。
2. ElementPlus 收益是**评估实测**（临时改动后还原），落地后首屏基线将由 1,893.38 / 636.29 kB 变 **~1,166.87 / 405.77 kB**；届时手册第 280 行、BASELINE、门槛占比三处数字要同步（`docs:check` 会自动抓第 280 行）。
3. 探针的子进程硬超时（c5/bomb 各 30 s）在满载机器上仍偏紧；若 CI 与构建并跑，需再放宽或加重试（本轮只让它报错，不改阈值）。
4. `docs-size` 804 篇（R28 是 802）：+2 为 R28/R29 两份回执。

## 7. 回滚

```bash
git reset --hard f83c2dc   # R29 交付前（R28 回执补快照后的本地 tip）
```
