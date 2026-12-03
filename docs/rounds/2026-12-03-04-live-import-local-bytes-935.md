# `#935` 直播导入识别复查：7 频道真因、EPG 拒绝、本地文件按字节解码

> 承接 `#931`（rounds 12-03-02）。本轮用真实地址重新抓包复核，并补上「本地文件」这条
> 仍按浏览器 UTF-8 解码的缺口；未重启 3000、未重建 dist。

## 1. 真实清单结构（`https://iptv.zsdc.eu.org/home/iptv.m3u8`）

| 项 | 数量 |
|-|-:|
| `#EXTINF` 频道条目 | **155** |
| `rtsp://…/PLTV/…smil` | **148** |
| `http://192.168.100.1:4022/udp/…` | **7** |
| `#EXT-X-STREAM-INF`（master 变体） | **0** |

结论：它不是 master playlist，没有多级清单可展开；155 个频道里只有 7 个是 HTTP
（且是局域网组播转单播入口），其余 148 个是浏览器 / hls.js 放不了的 RTSP。
「导入后只有 7 个」是**协议过滤**，不是只解析了一层。既有口径保持不变：RTSP/RTMP
不入频道列表（收进来只会变死频道），但导入结果如实返回 `skipped=148`，直播页
左栏元信息与导入 toast 都会显示「跳过 N 个非 HTTP」。

## 2. EPG 误填「在线链接」

`https://epg.zsdc.eu.org/t.xml.gz` 响应 `Content-Type: application/gzip`、无
`Content-Encoding`，魔数 `1f 8b`。服务端先按魔数解压，再按内容判为 `xmltv`：
导入接口在**写入任何频道之前**返回 400：

> 这是一份 EPG 节目单（XMLTV），不是直播频道清单：请到「设置 → EPG」添加；
> 直播源只接受 txt / m3u / JSON 频道清单。未写入任何频道。

## 3. 本轮改动（`#935`）

- `apps/web/src/views/LiveView.vue` / `apps/server/src/index.ts`
  - 本地文件不再用 `File.text()`（浏览器固定按 UTF-8 解），改为 `arrayBuffer → base64`
    传原始字节；服务端复用与在线清单同一套 `decodeLivePayload`（gzip + GBK）。
  - 文件选择器补 `.gz`；本地 `.m3u.gz` 也能解压，本地 GBK 清单不再出现 `�`。
  - 左栏元信息常驻显示 `跳过 N 个非 HTTP`，不只是 9 秒 toast。
- `apps/server/src/live-payload.ts`
  - 新增 `decodeLivePayloadBase64()`，供本地文件导入使用。
- 测试
  - `live-payload.test.ts` 新增本地 base64 的 GBK / gzip 往返用例。

## 验证（临时端口 3101，未重启 3000）

| 场景 | 结果 |
|-|-|
| POST 在线链接 = `t.xml.gz` | **400** EPG 提示，源列表无新增 |
| POST 在线链接 = `iptv.m3u8` | **200** `total=7`、`skipped=148`、`format=m3u` |
| POST 本地 GBK `.txt`（base64 字节） | **200** 分组 `央视频道`，名称正常 |
| POST 本地 `.m3u.gz`（base64 字节） | **200** `total=1`，解压成功 |
| POST 本地 `.xml.gz`（EPG） | **400** EPG 提示，未写入频道 |

测试：`live-playlist.test.ts` + `live-payload.test.ts` 共 **31 通过 / 0 失败**。
`@yuedu/server` 与 `@yuedu/web` typecheck 均通过；`node scripts/docs-size.mjs` 退出码 0。

## 收尾

- 未 push、未 amend、未 `git add -A`，按显式路径提交。
- 保留既有口径：RTSP/RTMP 不入频道列表，但跳过数在导入结果与左栏常驻显示。
