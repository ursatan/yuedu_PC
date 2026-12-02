# 2026-12-02-08 直播清单导入修正（#920）

> 用户实机：源管理 →「导入源 → 选择本地文件」选 `data/IPTV`：
> ① `.m3u` 在文件选择里不显示；② `直播源1320dgtv.txt` 被判成 maccms，一次导入 1200+ 条站源。
> 期望：整份清单 = **一个直播源**，名称取文件名，进「直播」页源下拉并带「本地」标识、能加载频道；
> 直播页标题与源下拉之间加入口（在线链接 / 本地 txt、m3u），直播源支持编辑/复制/删除。

## 根因

- 文件选择 `accept` 只有 `.json,.txt,.csv,.js`，`.m3u` 被系统过滤。
- `parseImportText` 在非 JSON 文本上先跑 `tryCmsLines`：直播 txt 的 `名称,地址` 与 CMS 批量清单同形，
  `#genre#` / `#group#` 标记未被识别 ⇒ 全部展开成 maccms 行。
- `live-store` 只认 http(s) URL，没有「本地文件清单」与内容快照的落盘位置。

## 改动

- `packages/facade/importer.ts`：新增 `detectLivePlaylistText`（`#EXTM3U` / `#EXTINF` → m3u；
  `,#genre#` / `,#group#` → txt；`名称,流媒体地址` 占比 ≥60% → txt），在 JSON / CMS 文本清单**之前**判定；
  返回 `format:'live'` + `live:{format,name}`，`rows=[]`。显式选「直播清单」但内容不符时如实报错。
- `apps/server/live-store.ts`：记录增加 `kind/file/format/sourceName/fetchedAt`；清单快照落
  `DATA_DIR/live-playlists/<id>.<ext>`；新增 `saveLocal`（同名重复导入=更新）、`saveRemote`、
  `cachePlaylist/readPlaylist`、`update`、`copy`；`remove` 同步删快照。
- `apps/server/index.ts`：导入预览/提交识别 `format==='live'` ⇒ 只写一条直播源（不碰源库）；
  新增 `POST /api/live/sources`（在线链接先抓取+存快照；本地文件传 text）、
  `PUT /api/live/sources/:id`、`POST /api/live/sources/:id/copy`。
  在线源播放列表抓取后自动存快照；抓取失败有快照则 `stale` 降级。
- `apps/web/ImportSourcesDialog.vue`：`accept` 加 `.m3u/.m3u8`；格式条加「直播清单」；
  预览显示「1 个源 / N 分组 / N 频道」，不显示站点三分类与勾选表。
- `apps/web/LiveView.vue`：标题与源下拉之间加「＋ 在线链接 / ＋ 本地文件」；源下拉与元信息显示「本地」；
  顶栏加编辑/复制/删除；编辑支持名称/地址/分组/UA/EPG（本地源地址只读）。

## 自查（临时端口 3107 + `YUEDU_DATA_DIR=tmp/e2e-920-data`，不重启 3000；未重建 dist）

- `pnpm --filter @yuedu/server typecheck` ✅ / `pnpm --filter @yuedu/web typecheck`（vue-tsc）✅
- `pnpm --filter @yuedu/server exec tsx --test src/__tests__/live-store.test.ts` 8/8 ✅
- `pnpm --filter @yuedu/facade test` 168/168 ✅ / `pnpm --filter @yuedu/web test` 745/745 ✅
- `pnpm check:docs` ✅（backlog 5855 / 7500）
- 真实语料 HTTP 自查 42 项断言全过：
  - `直播源1320dgtv.txt` 预览 → `format=live`、`parsedTotal=1`、`rowCount=0`、`live.total=1291`、`groups=29`；
  - `直播源1303.m3u` 预览 → `format=live`、`rowCount=0`、`live.total=1284`、`groups=40`；
  - 两步都走 `POST /api/sources/import`（async job）→ `total=1`、只 `inserted=1`（不产生站源行）；
  - `GET /api/live/sources`：名称去扩展名（`直播源1320dgtv` / `直播源1303`）、`kind=local`、`format=txt|m3u`；
  - `GET /api/live/playlist/:id`：`local=true`，分别返回 1291 / 1284 个频道；
  - `PUT` 改名、`POST .../copy`（副本快照可出频道）、`DELETE` 副本均生效；
  - `POST /api/live/sources` 在线链接（本地静态 HTTP 服务真实 txt）→ `kind=remote`、解析 1295 频道、
    `GET playlist` 可用、`?refresh=1` 重新拉取成功、删除成功。
- 临时 server 已停：`Port 3107` 释放；临时语料/脚本在 `tmp/e2e-920*`，未入库。

## 遗留

- 直播源备份仍按 http(s) 条目过滤，本地文件源的清单快照未随备份迁移（后续需要再开）。
