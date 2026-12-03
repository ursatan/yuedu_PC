# 2026-12-03-06 · #937 TVBox 站点源导入语义重构（单仓 / 多仓 / 单线路）

> 用户口径：列表只存「单仓」；多仓导入时拆成单仓；单线路当成一个单仓；同一地址重复导入拒绝。
> 导入阶段不做站源预览；启用某个单仓时才遍历仓内所有线路、按线路名分组入库，并展示「新增 / 重复 / 更新」预览。
> 典型错误：`本地仓库.json`（`urls` 26 条线路）被拆成 26 个仓；`lib/ksck.json`（`storeHouse` 多仓）被当成单仓。

---

## 1. 结构口径（按结构判定，不靠文件名/线路数量）

| 形态 | 顶层字段 | 处理 |
|---|---|---|
| 多仓 | `storeHouse: [{sourceName, sourceUrl}]` | 每个仓库拆成一条单仓 |
| 单仓 | `urls: [{url, name}]` | 原样一条单仓；`urls` 是仓内线路，启用时才展开 |
| 单线路 | `sites` / `lives` / `spider` | 原样一条单仓 |
| 其它 | 无上述字段 | 明确报错，不猜 |

`127.0.0.1:9978/file/TVBox/...`（TVBox 手机端本地服务地址）在 PC 服务端映射回 `data/TVBox`，
多仓拆出的子仓仍可被再次启用。

## 2. 交付

| 层 | 改动 |
|---|---|
| 服务端 | `tvbox-subscriptions.ts`：新增 `detectTvboxRepoShape` / `listStoreHouseEntries` / `listUrlLines` / `readTvboxAddress` / `resolveTvboxChildAddress`；`add` 整批新增；删除旧的多仓展开预览/merge 语义 |
| API | `POST /api/tvbox/subscriptions/import`（直接入库，重复地址 409）；`POST /:id/activate-preview`（展开线路逐站判定）；`activate` 复用新的线路遍历 |
| 前端 | `TvboxSubscriptionsPanel.vue`：导入不预览；列表显示仓库名 + 链接（hover 完整地址）；点启用先出线路/站源预览表，确认后入库 |

## 3. 实测（临时端口 3499，未碰 3000；临时 `YUEDU_DATA_DIR`，`YUEDU_TVBOX_ROOT=data/TVBox`）

- `clan://localhost/TVBox/本地仓库.json` → 导入 `added=1, kind=single`；再次导入 → 409「该仓已在列表中」。
- `clan://localhost/TVBox/lib/ksck.json` → `kind=multi`，拆出「云星在线仓库」；「可视本地仓库」因已在列表被跳过（`skipped=1`）；再次导入 → 409。
- `activate-preview` 本地仓库 → 26 条线路、1857 个站（1 条线路配置不合法，如实报错）；
  激活 → `inserted=1823 updated=34`（跨线路共享站覆盖），台账 `sourceCount=1823`。
- 激活后再预览 → `dup=1823 · update=34`（共享站跨线路 raw 分组不同），符合预期。

## 4. 自查

- `pnpm --filter @yuedu/server typecheck` ✅
- `pnpm --filter @yuedu/web typecheck` ✅
- `tsx --test src/tvbox-subscriptions.test.ts src/tvbox-active.test.ts`：16/16 ✅
- `node scripts/docs-size.mjs`：超标 0 ✅
- 未重启 3000、未重建 `apps/web/dist`。

## 5. 注意

- 旧数据里若已有多仓展开的线路条目，不做自动迁移；可删除后按新语义重新导入。
- 切仓清理逻辑未改（仍按台账 id + raw 指纹）。
- 多仓里部分子仓已存在时跳过已存在项、导入其余新仓；全部已存在才 409。
