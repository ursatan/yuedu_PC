# Agent 变更日志 · 2026-09

> 规则：**只追加，不修改已有条目**。每条格式：`[时间] 操作简述｜涉及文件｜快照/附件路径`。
> **新的条目写在最上面**（倒序，最新易读）。
> 本文件到 8000 字即新建 `agent-changelog-202610.md`，本文件保留不动。

---

[2026-09-28 14:45] **文档重构提交 `1165077`**（`docs: 存量文档整体重构（四区目录 live/logs/archive/ref）+ 建立长期维护规范`）｜
涉及 `docs/**`（新增 live 7 份 + README + logs；archive 7 份；ref 4 份 + `ref/legado-src/`）+
6 个旧文件改指针 + 引用点同步（`.agent-memory.md`、`packages/core/src/contract/user-data.ts`、
`packages/core/src/selector/java-bridge.ts`、skill `legado-source-triage`）。
补充事实：`docs/reference/legado`（上游 .kt 摘录）原被 `.gitignore` 的 `legado/` 规则**静默忽略**（`git mv` 报 "source directory is empty" 才发现），
已改名为 `docs/ref/legado-src/` 纳入版本库。

[2026-09-28 14:30] **执行存量文档整体重构（四区目录 + live 精简 + 归档/ref 分离）**｜
建立 `docs/{live,logs,archive,ref}/` + `docs/README.md` 总索引；
6 份存量文档全量快照入 archive（`00-从零开始` / `01-开发计划` / `02-交接文档` / `移植路线图` / `引擎接入规范` / `legado-capability-matrix`，后缀 `-snapshot-20260928.md`）；
新建 live 主文档 7 份：`handover-manual.md`（自举手册，新第一入口）/ `memory.md` / `project-status.md` / `dev-plan.md` /
`porting-roadmap.md` / `legado-capability-matrix.md` / `engine-integration-spec.md`；
抽出大块原始数据到 ref 2 份：`legado-capability-matrix-full-20260928.md`（能力矩阵全表）、`phase0-baseline-20260928.md`（Phase 0 实测基线）；
§4 历史批次记录抽到 `archive/handover-changelog-20260928.md`。
快照路径：`../archive/*-snapshot-20260928.md`；原始数据：`../ref/*-20260928.md`。

[2026-09-28 14:30] **旧路径改为指针文件**（保留原文件名避免外部引用断链）：`docs/02-交接文档.md` / `docs/01-开发计划.md` /
`docs/移植路线图.md` / `docs/引擎接入规范.md` / `docs/legado-capability-matrix.md` 内容替换为「已迁移 → 新路径」指引。

[2026-09-28 14:20] 代码提交 `a5b44f8`：阅读界面选中菜单**首帧跳动**（全局 fadein 关键帧的 transform 覆盖了菜单定位 transform）
+ 字典排序**撞号**导致新导入项移不动（`moveRule` 改为按显示顺序重编号）｜
`apps/web/src/components/ReaderOverlay.vue`、`apps/web/src/stores/dict.ts`、`apps/web/src/views/DictView.vue`、`tmp/probe-selmenu-dict.mjs`。

[2026-09-28 14:16] 代码提交 `40904b3`：选中菜单改为「松开鼠标才弹 + 贴选区上方」、修浮层被拖选误关（`click` 打公共祖先命中
`@click.self`）、字典窗尺寸减半 + 多 tab「点一个查一个」｜ `ReaderOverlay.vue`、`stores/dict.ts`、`views/DictView.vue`、`tmp/probe-selmenu-dict.mjs`。

[2026-09-28 13:5x] 代码提交 `85b2086`：书架未读角标显示完整数字 + 修「卡片复选框点击无反应」（`<label @click>` 包
`<input @change>` ⇒ 一次点击 toggle 走两遍）+ Add 反选 + 未开始画空槽｜ `views/ShelfView.vue`、`stores/reader.ts`、`tmp/probe-shelf-manage.mjs`。

> 更早的变更（第 1~23 批，含每批真因与实测数字）见 `../archive/handover-changelog-20260928.md`。
> 本 changelog 自 2026-09-28 文档重构后开始使用，此前变更记录散落在旧《交接文档》§4 中。
