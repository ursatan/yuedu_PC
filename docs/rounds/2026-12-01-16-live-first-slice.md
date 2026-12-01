# 2026-12-01-16 · #914 直播第一个切片（导航 + 两栏页 + lives 导入）

> 用户本次要求：主界面侧栏在「全源发现 · RSS 订阅」下方增加「直播」入口；直播页左右两栏（左频道/分类，右播放区）；数据与实现参考 backlog `#914`（TVBox 源的 `lives` 段保留并导入直播）。本轮只改代码与测试，**不重打 dist/bundle、不重启 3000**，用临时端口自查。

## 1. 交付范围

| 层 | 改动 |
|---|---|
| TVBox 模型 | `TvBoxLive` 增 `ua / logo / warehouse`；`normalizeLives` 读回这四个字段；`isTvBoxConfig` 接受 `lives`-only 配置；多仓合并给 lives 打 `warehouse` |
| 导入解析 | `parseImportText` 新增 `lives: ImportLiveRow[]`；`expandTvBox` 按 `warehouse || 配置名` 给直播源分组；`hub.previewImport` 把 lives 带进预览 |
| 服务端 | 新增 `live-store.ts`（`data/live-sources.json`，按 url 合并、原子写）与 `live-playlist.ts`（m3u / txt 纯解析）；导入提交（同步 + D5 异步 job）落库直播源；新增 `GET /api/live/sources`、`DELETE /api/live/sources/:id`、`GET /api/live/playlist/:id?refresh=1`（服务端抓取 + GBK 解码 + 5 分钟缓存） |
| Web | 侧栏「全源发现」组 RSS 下方加「直播」（线性信号塔图标 `live`）+ `/live` 路由；新增 `LiveView.vue` 左右两栏；`MediaPlayer` 增 `ua` 透传；导入预览显示「另有 N 条直播源」，lives-only 配置也能点导入 |
| 测试 | `model.test.ts`（lives 字段 / lives-only 识别）、`importer-tvbox.test.ts`（lives 带出 / 分组 / 多仓 warehouse）、`__tests__/live-playlist.test.ts`、`__tests__/live-store.test.ts` |

## 2. 关键设计口径

- **直播源不塞进 `sources` 表**：直播没有目录/正文/搜索动作，也没有可编译的规则；作为独立 `live-sources.json` 落盘，避免源管理、体检、备份多出一种无法编译的 kind。
- **m3u / txt 两套格式**：m3u 认 `#EXTM3U` / `#EXTINF`（`group-title`、`tvg-logo`、相对地址补全）；txt 认 `分组,#genre#` 两段式。只收 http(s)（rtmp/rtsp 浏览器放不了）。
- **UA 随源存储**：`lives[].ua` 落库并在播放时经 `/api/proxy?ua=…` 透传（`MediaPlayer` 新增 `ua` 属性）；清单抓取默认 `okhttp/3.12.0`（TVBox 客户端默认 UA）。
- **重复导入不新增**：按 `url` 合并，同一条保留首次 `addedAt`；新配置没写 `ua/epg/logo` 时保留旧值，不静默清空。

## 3. 自查与验证

未触碰 `dist/bundle` 与 3000；临时实例：

```text
server: PORT=3111 YUEDU_DATA_DIR=tmp/live-selftest（临时目录，已删除）
web:    vite --port 5191，YUEDU_API_PROXY=http://127.0.0.1:3111
```

- 导入预览：lives-only 配置返回 `format=tvbox`、`rows=0`、`lives=1`（含 `ua/epg/logo/group`）。
- 异步导入（`async:true` + `selectedRows:[]`）：job 完成，`result.lives={added:1,updated:0,total:1}`。
- `GET /api/live/sources` 返回落盘记录；`GET /api/live/playlist/:id` 解析本地 m3u 样本为 2 组 3 频道。
- 浏览器（临时 5191）：侧栏「直播」紧邻「RSS 订阅」下方；两栏布局成立；左栏显示「自检频道（2）/ 备份（1）」。
- 测试：`@yuedu/engine-tvbox` 全量、`importer-tvbox.test.ts` 18 条、live 两个测试文件 9 条全部通过。
- `pnpm --filter @yuedu/engine-tvbox|facade|server|web typecheck` 全过。

## 4. 边界与未做

- 本轮是**第一个切片**：只做「导入 → 列表 → 播放」主链路。未做 EPG 节目单展示、频道台标列表图标、播放列表 JSON 形态、直播源备份/恢复、Windows 真机 m3u8 长时播放验收。
- 服务端播放列表缓存只在内存（重启失效），失败不缓存（下次进入会重试）。
- `data/` 现网数据未改；live 数据在本轮临时实例的 `tmp/` 下，验证后已删除。

## 5. 下一步

1. 重打 bundle / 重启 3000 后，用真实 TVBox 源实测导入 → 直播页换台（需用户另行安排，本轮按约定不做）。
2. EPG 节目单与频道台标（`tvg-logo` 已解析，UI 尚未在左栏展示）。
3. 直播源纳入全量备份 / WebDAV 同步。
