# 2026-11-07-22 · #856 第二批轻量入口（4/4）：备份轮转 + 恢复方式（B7）

> 任务来源：用户拍板「B7 备份轮转（做，按评估结论）：① 是否保留这个功能自行评估；② 是否有加密必要自行评估；③ 提供选择入口，让用户决定合并还是覆盖；④ 提供入口让用户设置保留份数 1~10，默认 1（只保留最新）」。
> 编号说明：开工取号 `#854`，但并行会话先占 `#854`（page-curl）与 `#855`（reader-b18-mini），按「撞号顺延」取 **`#856`**，序号用 `22`。

## 0. 两项评估结论（先给结论，再动手）

### ① 是否保留备份功能：**保留**

依据：
- 「整库备份」与「导出 / 导入」**不是同一件事**：导出是用户手动存到本机，备份是**自动写到已配置的 WebDAV**，能覆盖手滑/换机/误删后的整库恢复（含分组、书签、规则、设置）。
- 项目已经为阅读进度配置 WebDAV；备份复用同一套账号与目录，边际成本低，且**恢复走非累加管线**能把删掉的书迎回来（本地导出导入做不到这一点）。
- 与「源管理 → 导入源」的重复仅在「源」这一块，而源本来就不在整库备份里（`UNSUPPORTED_BACKUP_OPTIONS` 明确排除）⇒ 不构成重复功能。

### ② 是否有加密必要：**不新增「整份 zip 加密」；保留现有的「敏感项口令加密」**

威胁模型：
- 备份文件落在**本地磁盘 / 同步盘 / WebDAV 服务端**。整份加密能防的是：拿到文件但拿不到口令的人（共享网盘的其他账号、丢失的笔记本、同步服务商侧读取）。
- 它**防不了**：WebDAV 账号本身被盗（攻击者可读远端）、同一台机器上的恶意进程 / 内存抓取、口令与备份放在同一处、以及用户自己忘记口令导致备份作废。
- 现有实现已对**真正敏感**的两类内容（Cookie 登录态、源变量）做口令加密，且只在勾选时才需要口令；其余内容（书架、阅读进度、书签、规则、阅读设置）属于**低敏感度个人数据**。
- 再加一层整份加密 = 第二个口令入口 + 恢复流程多一步「先解密」，收益主要是「同步盘里少一份明文」，代价是用户容易把备份做成打不开的包。权衡后**不做**；文档明确写出「zip 本身不加密，敏感项已单独加密」。

## 1. 需求口径

| 诉求 | 实现 |
|---|---|
| ③ 合并 or 覆盖 | 设置页备份区新增「恢复方式」单选项：**覆盖**（默认，同主键用备份替换）/ **合并**（只补缺失、不覆盖现有）。恢复确认文案随选择变化，结果文案标明实际模式 |
| ④ 保留份数 1~10，默认 1 | 设置页新增「保留份数」下拉（1~10，1 标注「默认 · 只保留最新」）；**每次备份成功后**按份数清理更早的备份 |
| 轮转只删备份 | 只对 `backup` 前缀文件生效（与列备份同一判据），目录 / 其它文件一律不碰 |
| 删除失败不谎报 | 单份删失败继续删其余；清理失败单独回 `rotationError`，明确「备份本身已成功」 |

## 2. 实现

### 2.1 服务端

- [webdav-sync.ts](file:///f:/yuedu_PC/apps/server/src/webdav-sync.ts)：
  - `DEFAULT_BACKUP_KEEP = 1`、`MAX_BACKUP_KEEP = 10`、`clampBackupKeep`（非数字回落 1、小数向下取整、越界夹紧）；
  - 落盘结构新增 `backupKeep`（读时夹紧，手改坏值不影响配置本身）；
  - `put(config, syncProgress, backupKeep?)` **不传则沿用旧值**（同步/测试等只改配置的调用不会把份数冲回默认）；`setBackupKeep` 单独入口。
- [webdav-backup.ts](file:///f:/yuedu_PC/apps/server/src/webdav-backup.ts)：
  - `pruneBackups(configStore, keep)`：列备份 → 保留最新 N 份 → 逐份 DELETE；返回 `{ keep, kept, deleted }`；
  - `RestoreMode = 'overwrite' | 'merge'`；`restoreBackup` 的 `mode` 默认 `overwrite`，合并时传 `importSnapshot(..., { overwrite: false })`。
- [index.ts](file:///f:/yuedu_PC/apps/server/src/index.ts)：
  - `PUT /api/webdav` 允许 body 只带 `{ backupKeep }`（沿用已存配置，不必重填账号密码）；
  - `POST /api/webdav/backup` 成功后调用 `pruneBackups`，响应附 `rotation`，清理异常附 `rotationError`；
  - `POST /api/webdav/restore` 解析 `mode`，`merge` 才走合并。

### 2.2 前端

- [api.ts](file:///f:/yuedu_PC/apps/web/src/api.ts)：`WebDavState.backupKeep`；`putWebDav` 支持 `backupKeep`；备份返回 `rotation / rotationError`；`webDavRestore(name, password?, mode)`。
- [SettingsView.vue](file:///f:/yuedu_PC/apps/web/src/views/SettingsView.vue)：
  - 「保留份数」下拉（`data-bk-rotate`）改动即保存，失败回滚显示；
  - 「恢复方式」单选项（`data-bk-mode-overwrite` / `data-bk-mode-merge`）；
  - 备份结果追加轮转文案（清理了 N 份 / 没有更早的备份 / 清理失败但不影响备份）；
  - 恢复确认文案按模式区分，结果标明「覆盖 / 合并」。

### 2.3 顺带修的真 bug（B7 探针发现，属本功能可用的前提）

- [net/index.ts](file:///f:/yuedu_PC/packages/core/src/net/index.ts#L704-L717)：HTTP 请求体判据原为「**只有 POST** 才带体」（`#644` 防 GET/HEAD 带体）。但 WebDAV 备份走 **PUT + zip 二进制体** ⇒ 请求体被静默丢弃，**远端存下 0 字节 zip**，恢复必报「不是一份有效的备份 zip」。
  改为「**GET / HEAD 丢弃，其它方法原样带体**」，并补回归锁 [http-put-body-854.test.ts](file:///f:/yuedu_PC/packages/core/src/__tests__/http-put-body-854.test.ts)（真实本地 HTTP 服务断言 PUT 字节到达、POST 照常、GET 仍不带体）。

## 3. 机制来源（独立实现）

- 备份文件命名 `backup<yyyy-MM-dd>.zip` 与「按前缀识别备份」参考上游 Legado（`F:\legado`，GPL-3.0）`AppWebDav.kt` / `Backup.kt` 的**机制**（本项目 `#208` 已独立实现）。
- 轮转（保留 N 份）与合并/覆盖选项是本次按用户口径自行设计的交互，**未拷贝**上游代码。

## 4. 验证

### 4.1 静态

- `pnpm --filter @yuedu/server typecheck` 通过。
- `pnpm --filter @yuedu/web typecheck` 通过。
- `pnpm --filter @yuedu/core typecheck` 通过。

### 4.2 单测

- `apps/server/src/__tests__/webdav-backup.test.ts` 新增：merge/覆盖对照、默认保留 1 份、非备份文件不删、份数夹紧、单份删失败不阻断、未配置报错。
- `apps/server/src/__tests__/webdav-sync.test.ts` 新增：默认 1 / 1~10 夹紧 / 重启仍在 / 只改配置不冲掉份数 / 坏值回落。
- `packages/core/src/__tests__/http-put-body-854.test.ts` 新增：PUT 带体、POST 带体、GET 不带体。

**相关测试 26/26 + 1/1 通过。**

### 4.3 真实端到端（临时端口 + 临时 `YUEDU_DATA_DIR` + 本地 stub WebDAV，未触碰用户 3000）

探针 `tmp/probe854-b7.mjs`（跑完已删除；临时目录/进程已清理）。

| 用例 | 结果 |
|---|---|
| 未配置时 `backupKeep=1`、`configured=false` | 通过 |
| 保存配置 + `backupKeep=3` | 通过 |
| 首次备份：远端 5 份旧 + 新 1 份 | `rotation.keep=3`，删最老 3 份，剩 3 份 |
| 备份列表 | 3 份，最新在前 |
| 本机进度改到 9 后 **merge 恢复** | 进度保持 9（`kept=1, updated=0`） |
| 同备份 **overwrite 恢复** | 进度回到备份里的 1（`updated=1`） |
| 删书后 overwrite 恢复 | 书被迎回来（恢复 ≠ 合并导入） |
| 只改 `backupKeep=1` | 配置仍在（`hasPassword=true`） |
| 再备份 | `rotation.keep=1`，远端只剩最新 1 份 |

**20/20 通过，0 失败。**

## 5. 约束遵守

- 不 push、不 amend、未用 `git add -A`；只暂存本轮文件。
- 未重启用户 3000；端到端全程临时端口 / 临时数据目录，跑完已清理。
- B27 未实现，仅文档记录「用户决定不做，理由：书架已有未读数字」。
