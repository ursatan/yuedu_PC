# 2026-11-07-20 · #852 第二批轻量入口（2/4）：源订阅 + 强制预览（B21）

> 任务来源：用户拍板「B21 订阅（做）：强制预览——订阅源在可更新时要能预览到更新内容，可新增条目也要能在预览里看到；预览与确认流程和『源管理 → 导入源』一致（同一套预览/确认交互，不要另造一套）」。
> 编号说明：开工取号后并行会话先占 `#851`（reader-b8-autopage），按「撞号顺延」取 **`#852`**，序号用 `20`。

## 1. 需求口径

| 诉求 | 实现 |
|---|---|
| 订阅源 | 「源管理」新增「📡 源订阅」入口：远程源列表 URL 地址簿（名称 / URL / 格式提示 / 最近确认时间） |
| 可更新时预览更新内容 | 每条订阅的「更新（预览）」不静默拉取写入，而是用该 URL 打开**同一个** `ImportSourcesDialog`：抓取 → 预览 → 勾选 → 确认 |
| 可新增条目也能在预览里看到 | 预览本来就列 `新增 / 更新 / 重复 / 错误` 四类；默认勾选「新增 + 更新」 ⇒ 远端同时有可更新与可新增时，两类逐行可见、可一起导入 |
| 与导入源同一套交互 | 复用 `ImportSourcesDialog` 的 `initialUrl / initialFormat`（开箱切 URL 通道并自动预览），零复制第二套预览 UI |

**强制预览的证据**：确认前关闭对话框，服务端源数量不变、订阅 `updatedAt` 仍为 0；再次点更新仍先出预览。

## 2. 实现

### 2.1 服务端（地址簿，不缓存源内容）

- 新增 [source-subscriptions.ts](file:///f:/yuedu_PC/apps/server/src/source-subscriptions.ts)：
  - 存储 `YUEDU_DATA_DIR/source-subscriptions.json`，独立文件，不污染引擎库；
  - 写入「临时文件 + rename」原子替换；最多 200 条；
  - 只接受 `http/https` URL、拒绝重复 URL（整批 400，不静默丢订阅）；格式仅 `auto | legado | maccms`。
- [index.ts](file:///f:/yuedu_PC/apps/server/src/index.ts) 新增：
  - `GET /api/source-subscriptions` → `{ items }`；
  - `PUT /api/source-subscriptions`（body `{ items }`）→ 整体替换。
- **不做**后台轮询/服务端静默更新：订阅只是地址簿，所有写入必须经过导入源的预览确认。

### 2.2 前端

- 新增 [SourceSubscriptionsDialog.vue](file:///f:/yuedu_PC/apps/web/src/components/SourceSubscriptionsDialog.vue)：
  - 地址簿增 / 改 / 删；URL 校验与重复校验；
  - 行内「更新（预览）」→ `emit('refresh', sub)`；
  - 文案明确「更新前强制预览：新增与可更新条目都先看得到」「只记地址，不缓存源内容」。
- [SourceManagerView.vue](file:///f:/yuedu_PC/apps/web/src/views/SourceManagerView.vue)：
  - 顶栏加「📡 源订阅」入口；
  - `openSubRefresh(sub)` 关闭地址簿、带 `initialUrl + initialFormat + subId` 打开 `ImportSourcesDialog`；
  - 确认导入后回写该订阅 `updatedAt`（失败只提示，不影响导入结果）；
  - 关闭导入框时清理 `importInitial`，避免下一次普通导入误带订阅上下文。
- [api.ts](file:///f:/yuedu_PC/apps/web/src/api.ts)：`SourceSubscription` 类型 + `getSourceSubscriptions / putSourceSubscriptions`。

## 3. 机制来源（独立实现）

- 参考上游 Legado（`F:\legado`，GPL-3.0）`RuleSubActivity` 的**机制**：订阅列表只存 URL，点条目打开**带 URL 的导入对话框**做抓取与预览，不在订阅入口直接写库。
- 本项目未拷贝其代码：地址簿存储、校验、API、UI 均为按本项目现有 `ImportSourcesDialog` 接口重新实现。

## 4. 验证

### 4.1 静态

- `pnpm --filter @yuedu/server typecheck` 通过。
- `pnpm --filter @yuedu/web typecheck` 通过。
- `pnpm --filter web build` 通过。

### 4.2 真实 Chromium 实测（临时端口 `3410` + 临时 `YUEDU_DATA_DIR` + 本地 fixture 源站 `3420`）

探针 `tmp/probe851-b21.mjs`（跑完已删除；临时目录/进程已清理，未触碰用户 3000）。

| 用例 | 结果 |
|---|---|
| `PUT` 非法 `ftp://` URL | 400「订阅地址必须是 http/https」 |
| 地址簿空态 / 添加 / 名称与格式标签 | 正常，空态文案可读 |
| 刷新页面后订阅仍在 | 通过（服务端 JSON 持久化，非 localStorage） |
| 点「更新（预览）」 | 打开同一 `ImportSourcesDialog`，URL 已带入、格式=自动识别 |
| 首次预览（远端 2 条全新） | 新增 2 / 更新 0 / 重复 0，逐行「新增」，默认勾选 2 条 |
| 关闭预览不导入 | 服务端 0 个测试源写入；订阅 `updatedAt` 仍 0 |
| 确认导入 | 服务端写入 2 源；订阅 `updatedAt` 回写 |
| 远端改为「A 改名 + C 新增 + B 不变」 | 预览 **新增 1 / 更新 1 / 重复 1**；逐行同时显示「新增」与「更新」；默认勾选 2 条 |
| 确认导入 | A 更新为 v2、C 新增、B 保留 |

**36/36 通过，0 失败。**

## 5. 约束遵守

- 未改 `ReaderOverlay.vue`、`apps/desktop/**`。
- 不 push、不 amend、未用 `git add -A`；只暂存本轮文件。
- 未重启用户 3000；实测全程临时端口/数据目录，跑完已清理。
