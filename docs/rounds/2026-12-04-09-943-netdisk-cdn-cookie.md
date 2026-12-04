# 2026-12-04-09 · `#943` 网盘直链 412：缺 Cookie 必须服务端代取

> 触发：用户同意「代点一次网盘播放」。一点就发现真问题——**地址拿到了，字节取不到**。

## 1. 症状

`/api/run` 的 `play` 对 至臻/虎斑 返回了真夸克直链（`https://dl-c-zb-u.drive.quark.cn/…`），
但浏览器/`fetch` 去打这条地址回 **412 text/html 262B**（HTML 报错页，不是视频）。

## 2. 真因（实测矩阵）

同一个 URL、同一时刻、同一个 `Range: bytes=0-1023`：

| 请求头 | 结果 |
|---|---|
| 无 | **412** `text/html` 262B |
| 桌面 UA | 412 |
| UA + `Referer: pan.quark.cn` | 412 |
| UA + `Referer: drive.quark.cn` | 412 |
| **`Cookie: <登录态>`** | **206** `video/x-matroska` 512B，魔数 `1a45dfa3`（EBML/MKV） |
| Cookie + 各种 UA/Referer 组合 | 206（结论不随 UA/Referer 变） |

⇒ 夸克 CDN 只认 **Cookie**。而浏览器里 `<video>` 设不了请求头、`hls.js` 也设不了 `Cookie`
（`xhrSetup` 里设 `Cookie` 会被浏览器拒绝），所以这类地址**必须服务端代取**。

## 3. 修法（三层，缺一层都不通）

| 层 | 改动 | 位置 |
|---|---|---|
| 识别 | `panPlatformOfUrl()`：按 host 后缀 + 主机形态判定（`dl-*` / `d.*` / `pcs.*` / `drive*`），网页地址（`pan.quark.cn`、`www.baidu.com`）不误判 | `packages/core/src/net/pan-cdn.ts`（新增，含 3 条用例） |
| 前端 | `MediaPlayer` 判定播放地址是网盘直链 ⇒ 强制走 `/api/proxy` 并带 `pan=1`（HLS 的子请求同样处理） | `apps/web/src/components/MediaPlayer.vue`、`utils/img.ts` |
| 服务端 | `/api/proxy` 收 `pan=1`：按 host 判平台，从 `tvbox-cookies.json` 的 `byPan` 取登录态注入 `Cookie`（另按平台补默认 `Referer`）；**Cookie 不出服务端、不进 URL** | `apps/server/src/index.ts`（`#943` 段） |

## 4. 实测（`/api/proxy` 直打，用 15:2x 抓到的真直链）

| 请求 | 结果 |
|---|---|
| 对照（不带 `pan`） | **412** `text/html` 262B，336ms |
| `pan=1` | **206** `video/x-matroska` 512B，魔数 `1a45dfa3`，166ms |

## 5. 未完成的部分（如实记）

- **当场再点一次播放失败**：spider 的转存任务回 `code:32003 / capacity limit[{0}]`
  ⇒ 用户夸克网盘**空间已满**（今天前面几轮测试转存进去的片子还在 `/TV`）。
  这是账号侧，不是代码：清掉网盘 `/TV` 目录后即可重新验证。
- UI 端（artplayer 实际起播）**未在真机上点过**：服务端链路已用 206 证明，前端只做了「按 host
  选路 + 加 `pan=1`」，属于低风险接线，但仍标 **未验证**。
