# 2026-12-10 · `#1010` 国产黑料（优）播放页直链解析 + 阅读页手动嗅探兜底

## 1. 症状

用户报「国产黑料（优）」进入正文后一直 `⏳ 正在抓取视频流...`，约 20s 后变成
`❌ 后台解析超时`；同一页也没有「嗅探」按钮。用户已授权修改源规则。

## 2. 根因（源规则原文 vs 目标页结构）

- 源 `ruleContent` 是一段 `@js:` 自绘页：只轮询 `source.get('hijacked_video_url')`，
  每 1s 一次、最多 20 次；拿不到就显示「后台解析超时」。
- `hijacked_video_url` 只由源的 `preloadJs` 写入：它调
  `webViewGetSourceAwait("", targetUrl, null, ".+\\.(m3u8|mp4).*", true, 15000)`，
  即**依赖 WebView 网络层嗅探**。
- 本仓 RSS 引擎的能力边界明确写着 **preloadJs 不执行**
  （`packages/engine-rss/src/engine.ts` 文件头与 `compile()` 的 warn）：
  服务端不跑页面内 JS / 跳转拦截。因此 `hijacked_video_url` 永远为空，
  规则页必然在 20s 后报超时 —— **不是选择器失效，也不是站点结构变化**。
- 目标播放页其实**不需要滑动/点击**：`/vodplay/<id>-1-1` 返回 200，HTML 里直接内嵌
  `var player_aaaa={"flag":"play","encrypt":0,…,"url":"https:\/\/aoskkzzay.com\/…\/index.m3u8",…}`。
  即 m3u8 在**首屏 HTML 的播放配置 JSON** 里，服务端完全拿得到。

## 3. 规则改法（字段级）

数据在 `data/yuedu.db` 的 `sources` 行（id
`https___vj3v0-49267-7bejnw.guochanheiliao131a-5.com_heiliao__ck_`），
已通过运行中的 `POST /api/sources/save` 写入（不重启 3000）。

| 字段 | 改前 | 改后 | 为什么 |
|---|---|---|---|
| `ruleContent` | `@js:` 轮询 `source.get('hijacked_video_url')` 的自绘页 | `@js:` 直接解析 `result`（播放页 HTML）：先找 `player_aaaa` 的 JSON 并 `JSON.parse`，再兜底 `"url"/"url_next"` 键、裸 `m3u8/mp4`；返回自带 `<video>` + `Hls.isSupported()/new Hls()` 的播放页 | 服务端引擎不跑 `preloadJs`，但播放页首屏已有直链；去掉跨上下文依赖 |
| `preloadJs` | WebView 嗅探 `hijacked_video_url` | **保持原样** | 不再被 `ruleContent` 依赖；保留给 Legado 移动端，本仓 RSS 引擎本来也不执行 |
| `ruleLink` | `a@href##voddetail/(\d+)##vodplay/$1-1-1` | 未改 | 实测 `/vodplay/271753-1-1`（无尾斜杠）返回 200 且含 `player_aaaa` |
| `sourceUrl` | `https://…/heiliao/?ck=` | 未改 | 站点侧镜像域，未变 |

新 `ruleContent` 的关键判据：

```js
var key = html.indexOf('player_aaaa');
var start = html.indexOf('{', key);
var end = html.indexOf('</script>', start);
var cfg = JSON.parse(html.slice(start, end).replace(/;\s*$/, ''));
var u = String(cfg.url || cfg.url_next || '');
```

拿不到直链时不再无限等待：直接返回「未从播放页解析到视频地址 + 🌐 打开原网页」。
`source.put/get` 与 1s 轮询已删除。

## 4. 嗅探入口（已有 + 新增兜底）

- **已有入口**：阅读浮层底部 `rd-sniff-dock`，显示条件
  `sniffUrl = liveSniff.cur || navSniffMedia.url || chapter.media.url`
  （`ReaderOverlay.vue`）。旧规则产物里没有任何真实直链 ⇒ `media` 为空 ⇒ 嗅探条不出现。
  规则修好后引擎 `content` 下发 `media`，同一条嗅探条自然出现（无需改前端）。
- **新增兜底** `#1010`：对「RSS HTML 正文 + 原页地址是 `/vodplay|play|player/` +
  正文看起来像播放页 + 当前没有 media」的章节，右下角给一枚「嗅」徽标；
  点击 `manualSniff()` → `fetchWebPage(htmlBaseUrl, sourceId)` 后台取原页 →
  core `mediaFromRaw` 提取 m3u8/mp4 → `player.openDirect({sourceId})`（经 `/api/proxy`
  带源 Referer/UA/Cookie）。取不到时明确 toast，不静默。
  约束为窄口径：普通文章/图集（24MM/凹凸等）不显示，避免每页多一枚无用按钮。

## 5. 实测（修复前 / 后）

| 检查 | 修复前 | 修复后 |
|---|---|---|
| 旧 `ruleContent` 在真实播放页 HTML 上求值 | 3125 B，含「正在抓取视频流/后台解析超时」，`mediaFromRaw` = **undefined** | — |
| 新 `ruleContent` 在真实播放页 HTML 上求值 | — | 831 B，含 `index.m3u8`，`mediaFromRaw` = `{url: …index.m3u8, format: m3u8}` |
| 隔离 3411 + 临时 data（detail 12 章 → content） | — | `media` = `https://aoskkzzay.com/20260412/c58k8PLH/index.m3u8`，`html` 含 m3u8 |
| 用户 3000（保存后 detail → content） | — | 同上；`htmlLen` 5253，`media.format=m3u8` |
| `/api/proxy?u=<m3u8>&sid=<源>` Range 探测 | — | **200** `application/vnd.apple.mpegURL`，体以 `#EXTM3U` 开头（118 B，720p 子清单） |
| 手动嗅探路径（`/api/proxy` 取播放页 → `mediaFromRaw`） | — | 原页 200 / 134935 B → `{url: …index.m3u8, format: m3u8}` |

## 6. 同类源排查

- 全库扫描 `hijacked_video_url|webViewGetSourceAwait|正在抓取视频流|后台解析超时`：
  仅 **国产黑料（优）** 命中该套「preloadJs 嗅探 + source 轮询」模式；
  另两条 **18AV** 虽有 `preloadJs`，但 `ruleContent` 自己用 `cache.get`/`mvplay` 直取
  m3u8，不依赖 `hijacked_video_url`，不受本缺陷影响。
- 柚子短剧 / 24MM / 凹凸实测（3000 detail → content）：
  分别 24 章 22361 B / 32 章 10699 B / 32 章 20888 B，均返回 HTML；
  柚子自带 `<video>` + Hls 自绘播放器，24 系列是图集，**不是同一缺陷**。
  本次新增的手动嗅探兜底对它们不显示（URL/形态口径不匹配），避免误扰。

## 7. 门禁

- `packages/core` media-extract 用例 **23/23**（含新增 `player_aaaa` 与自绘播放页两条）。
- `@yuedu/web` 用例 **809/809**；`vue-tsc` 0。
- `pnpm --filter @yuedu/web build` 2m2s；3000 已返回新 `index-CJoyNTYr.js`（未重启）。
- `data/yuedu.db` 仅更新该源一行 `raw`/`updated_at`；旧 raw 留档在
  `tmp/heiliao-raw-before-3000.json`（未入库）。

## 8. 边界

- 站点若再改播放器（`player_aaaa` 改名 / `encrypt` 非 0 / url 变成播放器页），
  规则会走「未解析到视频地址 + 打开原网页」兜底，不会再现 20s 空转。
- 手动嗅探只做**静态 HTML 提取**；需要点击后才发请求的页面仍可能取不到
  （会 toast 说明），不伪造成功。
