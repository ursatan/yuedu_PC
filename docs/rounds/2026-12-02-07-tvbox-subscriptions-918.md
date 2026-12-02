# 2026-12-02-07 · #918 TVBox 订阅链接独立页（源管理 → 导入源 → TVBox 站点源）

> 用户口径（两次补充后）：**不是**在源管理里新增入口，而是在「导入源」对话框里点「TVBox 站点源」
> 切到一个独立页；页面只管理 TVBox 订阅链接（地址簿 + 导入列表），**导入必须先预览**
> （每项标「新增 / 重复 / 更新」），用户确认后才落盘；启用/切换/清理留后续。
> 本地地址 `file://TVBox/...`、`clan://localhost/TVBox/...` 一律定位到 `data\TVBox`。

---

## 1. 交付

| 层 | 改动 |
|---|---|
| 服务端 | 新增 `tvbox-subscriptions.ts`：独立地址簿 `data/tvbox-subscriptions.json`；允许 http(s)/clan/file；多仓拆单仓、相对子仓按父清单补全、本地路径剥掉 `TVBox/` 前缀后落到 `data/TVBox` |
| API | `GET/PUT /api/tvbox/subscriptions`；`POST /preview`（只读，返回逐项 `new/dup/update`）；`POST /commit`（只写勾选项） |
| 前端 | `TvboxSubscriptionsPanel.vue`：名称/地址/导入；预览表（全选 + 默认勾新增/更新）；列表只显示名称，地址放 hover tooltip；编辑/复制/删除 |
| 入口 | `ImportSourcesDialog.vue` 新增 `mode='tvbox'` 独立页；点格式条「TVBox 站点源」或 tab 进入；普通导入预览/包导入流程不变 |

## 2. 判定口径

- **新增**：地址不在地址簿；
- **重复**：地址已存在且名称/父仓都没变（默认不勾）；
- **更新**：地址已存在但名称或父仓变了（默认勾，确认后改名）；
- 重复导入按地址去重；多仓展开出的子项名称取子仓名，忽略上方「名称」输入。

## 3. 实测（临时端口 3499，未碰 3000；`YUEDU_DATA_DIR` 用临时目录，`YUEDU_TVBOX_ROOT` 指向真实 `data\TVBox`）

- `clan://localhost/TVBox/本地仓库.json` → 预览 26 条，全部 `new`；勾选前 2 条 commit → `added=2`；
  再预览同地址 → `dup=2`、其余 24 条仍 `new`。
- `file://TVBox/lib/ksck1.json` → 预览 1 条 `new`，名称用输入值；commit 后改名再预览 → `update` + `existingId`。
- 本地文件不存在、非法协议（ftp）均返回明确错误，不写盘。
- 服务端单测 `src/tvbox-subscriptions.test.ts`：**10/10 通过**（含本地多仓相对路径、远程多仓相对子仓、`file://` 定位、去重、只提交勾选项）。
- `pnpm --filter @yuedu/server typecheck`、`pnpm --filter @yuedu/web typecheck` 均通过。
- `node scripts/docs-size.mjs`：超标 0。

## 4. 未做 / 注意

- 按用户要求**未重建 dist、未重启 3000**；服务端改动需重启 `start-server.bat` 才生效。
- 启用/切换/清理（把订阅变成可选源、切换当前订阅）不在本轮。
- 本轮未改 `source-subscriptions.json`（B21 Legado 订阅），两边地址簿互不污染。
- `apps/web/src/api.ts` 的 diff 里另含 `LiveChannelItem` 的 `urls` / `tvgName` 字段归位
  （原先错写在 `getLiveEpg` 形参/函数体里）；类型检查需要，未改行为。
