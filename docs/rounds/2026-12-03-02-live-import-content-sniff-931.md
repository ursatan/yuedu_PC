# `#931` 直播导入识别：RTSP 清单计数、EPG/网页拒绝、gzip 与 GBK 解码

## 症状

1. 导入 `https://iptv.zsdc.eu.org/home/iptv.m3u8` 后只有 **7 个频道**（应为整份清单）。
2. 把 EPG 地址 `https://epg.zsdc.eu.org/t.xml.gz` 填进直播页「在线链接」后，被当成频道导入，
   且频道名乱码；错误格式文件没有明确提示。
3. 顺带复查：gzip 压缩的直播清单应能解压；GBK 清单不应乱码。

## 真因（真实抓包结论）

### 1. iptv.m3u8 不是 master playlist

直接抓取 48,073 字节原文：

| 项 | 数量 |
|-|-|
| `#EXTINF` 频道条目 | **155** |
| `rtsp://…/PLTV/…smil` | **148** |
| `http://192.168.100.1:4022/udp/…` | **7** |
| `#EXT-X-STREAM-INF`（variant） | **0** |

它是一份**完整频道清单**，不是只列少量 variant 的 master playlist，也没有多级清单可展开。
7 个频道的真因是解析器只收 http(s)（`isHttpUrl`），148 条 RTSP 被**静默丢弃** ——
功能口径没错（浏览器 / hls.js 放不了 RTSP），错在**没有告诉用户丢了什么**。

### 2. EPG 被当直播清单

`t.xml.gz` 响应头是 `Content-Type: application/gzip`、无 `Content-Encoding`，
旧链路把它按 UTF-8 解码后直接进 txt 解析器；XMLTV 文本偶尔能凑出「名称,地址」行，
于是产生一批乱码频道并落盘。导入前必须按内容类型拒绝。

### 3. gzip / GBK

- `.m3u.gz` 与 `.xml.gz` 一样走魔数 `1f 8b` 才能解压；fetch 对无 `Content-Encoding` 的 `.gz` 不自动解。
- 中文老清单常无 charset 头；旧口径直接 UTF-8 解码 ⇒ 整份 `����`。

## 改动

- `apps/server/src/live-playlist.ts`
  - 新增 `detectLivePlaylistKind()`：按内容判 `m3u / txt / json / xmltv / html / unknown`
    （XMLTV 认 `<tv>` / `<programme>` / `<!DOCTYPE tv>`，网页认 `<!doctype html>` / `<html>`）。
  - `parseM3u` / `parseTxt` 统计 `skipped`（非 http(s) 线路），随 `LivePlaylist` 返回。
- 新增 `apps/server/src/live-payload.ts`
  - `hasGzipMagic` / `gunzipIfNeeded`：`1f 8b` 解压，失败给可读原因，解压后上限 32MB。
  - `decodeLiveText`：显式 charset → 严格 UTF-8 → **GBK 兜底**。
- `apps/server/src/index.ts`
  - `fetchLivePlaylistText` 改用 `decodeLivePayload`（gzip + GBK）。
  - `POST /api/live/sources` 与 `GET /api/live/playlist/:id` 在解析/写快照前先判类型：
    XMLTV 回 400「这是一份 EPG 节目单（XMLTV）…请到「设置 → EPG」添加；未写入任何频道」；
    网页 / 未知文本同样明确拒绝。导入结果返回 `skipped`。
- `apps/web/src/api.ts` / `LiveView.vue`
  - 导入结果带 `skipped`；跳过数 > 0 时 toast：
    「已导入 N 个可播放频道；跳过 M 个 RTSP/RTMP 等非 HTTP 频道（浏览器无法直接播放）」。
- 测试
  - `live-playlist.test.ts`：类型嗅探、rtsp 跳过计数。
  - 新增 `live-payload.test.ts`：gzip 解压、GBK 无头解码、gzip XML 识别为 EPG。

## 验证（临时端口 3101，未重启 3000、未重建 dist）

真实地址：

| 请求 | 结果 |
|-|-|
| POST 在线链接 = `t.xml.gz` | **400**「这是一份 EPG 节目单（XMLTV）…未写入任何频道」 |
| POST 在线链接 = `iptv.m3u8` | **200** `total=7`、`skipped=148`、`format=m3u` |
| GET 该源 playlist | `total=7`、`skipped=148`，频道名正常（湖南卫视4K…） |
| POST 本地 XMLTV 文本 | **400**，EPG 提示，源列表无新增 |
| POST 本地 HTTP 服务的 `.m3u.gz` | **200** `total=1`（gzip 解压成功） |
| POST 本地 HTTP 服务的 GBK txt | **200** 频道名 = `央视`（非乱码） |

测试：`live-playlist.test.ts` + `live-payload.test.ts` 共 28 通过 / 0 失败。

## 收尾

- `pnpm --filter @yuedu/server typecheck` 通过。
- 未 push、未 amend、未 `git add -A`，按显式路径提交。
- 保留既有口径：RTSP/RTMP 不入频道列表（会变成死频道），但导入结果如实报告跳过数。
