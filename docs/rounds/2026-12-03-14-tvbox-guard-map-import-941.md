# 2026-12-03-14 · `#941` / `D16` Guard 等价映射落地 + 两批 190 源清理

> 承接 `2026-12-03-12` / `-13`（ARM-only 结论与反编）。本轮按用户拍板做两件事：
> ① 导入时把 17/95 个 `csp_*Guard` 改写成标准 jar 等价类，其余 78 条明确报「ARM 加固、PC 不支持」；
> ② 清理两批共 190 条已导入的 tvbox 源与重导入新增的 2 条直播源。
> **未重启 3000、未重建 dist**。

## 0. 一句话结论

| 项 | 结果 |
|-|-|
| 标准 jar 等价映射 | 10 个 Guard 类 / **17 条站点**（Bili 7 + 豆瓣 2 + 大师兄 1 + 其余 7） |
| 未命中 | **78 条**，导入预览/导入结果均计入 `skipped` 并逐条给原因；不再出现「缺 jar」 |
| 真实 95 站配置验证 | `parseImportText` 实测：`parsedTotal=95 / rows=17 / skipped=78 / triage.jar=17` |
| 数据清理 | 190 条 tvbox 源已删（192 条→33 条），回收站 0；剩余 tvbox **33 条**（全部「影视仓」） |
| 直播源 | 重导入新增的 2 条已删，保留原有 1 条本地直播源 |
| 订阅 | `tvbox-subscriptions.json` 未改（仍为「影视仓」1 条） |

## 1. 映射表与落点

标准 jar：`http://118.89.172.248:8025/jar/tan2.php`
（SHA256 `0db21991380c90655773eea500309b5c13002d804a0d5b11152aa181a12243d3`，本机已缓存）。

| Guard 类 | 标准类 |
|-|-|
| `csp_NewDouBanGuard` | `csp_Douban` |
| `csp_BiliGuard` | `csp_Bili` |
| `csp_AiNewWoggGuard` | `csp_WoggSite` |
| `csp_AiNewHuaJuanGuard` | `csp_HjZhenCai` |
| `csp_AiNewJuTouGuard` | `csp_Star2` |
| `csp_WexAiGuaZiGuard` | `csp_Gz360` |
| `csp_WexAiJianPianGuard` | `csp_Jianpian` |
| `csp_WexAiReBoGuard` | `csp_AppRJ` |
| `csp_MusicAiTangDouGuard` | `csp_AppTd` |
| `csp_WexAppV7Guard`（仅大师兄） | `csp_DaShiXiong` |

`WexAppV7Guard` 同一类有 6 条站点，只有 `ext.config=AppV7Dsx`（或名字含「大师兄」）那条命中；
其余 5 条按未命中跳过。

## 2. 代码

- 新增 `packages/engine-tvbox/src/config/guard.ts`
  - `isArmGuardApi` / `guardEquivalentOf` / `toStandardGuardSite` / `armUnsupportedReason`；
  - `TVBOX_STANDARD_JAR` 与 `TVBOX_STANDARD_JAR_SHA256` 常量。
- `packages/engine-tvbox/src/config/triage.ts`
  - `csp_*Guard` 在通用 jar 分支前判为 `blocked`，原因「ARM 加固实现（wexguard），PC 不支持」；
  - `TriageCount` 新增 `skipped`（与运行时计数分开，`total` 仍是配置站点总数）。
- `packages/facade/src/importer.ts`
  - TVBox 展开前先做 Guard 解析：命中 → 改 `api` + 指向标准 jar；未命中 → `skipped++` + 逐条 error；
  - `ImportRow`/`ImportPreviewItem` 新增 `runtime`（预览表逐项显示 cms/jar/js/py）；
  - `ImportParseResult`/`ImportPreview` 新增 `skipped`。
- `apps/server/src/index.ts`
  - 同步/异步导入结果把「解析阶段跳过」并入 `skipped`（原因仍在 `parseErrors`）。
- `apps/web/src`
  - 预览类型列显示 `runtime`；分诊行新增「ARM 加固、PC 不支持，已跳过 N 条」。
- 测试：
  - `guard.test.ts`（10 类映射、大师兄特例、未命中）；
  - `importer-tvbox.test.ts`（95 站同构验证 17/78、标准 jar 指向）；
  - `triage.test.ts` 更新 Guard 文案口径。

## 3. 数据清理（桌面端 `%APPDATA%\@yuedu\desktop\yuedu-data`）

### 3.1 备份

```
tmp/yuedu-db-backup-20261203-224158/
  yuedu.db       14,888,960 B
  yuedu.db-wal   15,429,432 B
  yuedu.db-shm       32,768 B
```

### 3.2 删除方式

**走运行中 3000 的删除 API**（`POST /api/sources/delete` + `POST /api/sources/purge-removed`），
而不是直接改库 —— 这样 hub 内存态、源库、回收站同时一致，用户从 web 重新导入时不会看到 190 条「重复」。
- 删除：190/190 成功，失败 0；回收站 `sources_trash` 清理后为 **0**；
- 只删 `warehouse` 为 `未命名配置`（11-29 20:22:08 批）与 `tvbox.王二小放牛娃.top`（12-03 重导入批）的 tvbox 行；
- 「影视仓」33 条、其它 legado/rss/maccms 源、订阅、直播源文件均未动；
- 直播源：删除 `live-5b1b8bc03f18c3fb`（Kimentanm）与 `live-6a9fba7c43a75883`（综合直播），
  保留 `live-f0793b4cd7027cac`（直播源473，本地）。

### 3.3 清理前后

| 指标 | 前 | 后 |
|-|-|-|
| `sources` 总行数 | 1,076 | **886** |
| tvbox 行数 | 223 | **33** |
| tvbox 分组 | 未命名 95 + 王二小 95 + 影视仓 33 | **影视仓 33** |
| `sources_trash` | 0 | 0 |
| `yuedu.db` 主文件 | 14,888,960 B | 14,995,456 B（+106,496 B） |
| `yuedu.db-wal` | 15,429,432 B | 15,429,432 B（未变） |

> 主库变大是 WAL 页回写/索引页重排所致；逻辑行数已按预期减少 190。未执行 VACUUM（服务在跑）。

## 4. 验证

- `pnpm --filter @yuedu/engine-tvbox test`：**230/230 pass**。
- `pnpm --filter @yuedu/facade test`：**172/172 pass**。
- `pnpm --filter @yuedu/{engine-tvbox,facade,web,server} typecheck`：全部 exit 0。
- 真实 95 站配置（从清理前快照重建）跑 `parseImportText`：
  `parsedTotal=95 / rows=17 / skipped=78 / triage: jar=17, skipped=78`；17 条 `jar` 均指向 `tan2.php`。
- **未重启 3000、未重建 dist**；运行中的 3000 仍是旧 release bundle，映射代码要下次构建/重启后生效。
- 清理后的源库/回收站/直播源已核对（见 §3.3）。

## 5. 边界

- 标准 jar 只覆盖 17/95；其余 78 条仍需要 Android 端 wexguard（`D16` 的 C 方案）或另找纯 Java 配置。
- 映射按 `csp_*Guard` 类名判定，不依赖下载 jar；命中映射的站点后续重复预览/导入是幂等的。
- 未修改用户 95 条原始配置文本；仅清理已入库派生行。
