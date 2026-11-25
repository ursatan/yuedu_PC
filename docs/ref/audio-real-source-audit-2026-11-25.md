# 音频真实源抽测（A2 验证债）· 2026-11-25

> 对应 `docs/ref/shelved-items-schedule-2026-11-24.md` A2。目的：在「稳定缓存键 + Range 播放 + Referer 阶梯」改动之后，复测真实音频源的
> 「详情/目录 → `chapterUrl` → 手动缓存 → `/api/audio` Range 206 → 重启实例 → 跨会话命中」，给后续版本收口提供可复现的结论。
> 本轮只验证与取证，不修代码、不改源规则、不写用户源库。

## 测试环境与方法

- 隔离实例：`PORT=3791`、`YUEDU_DATA_DIR=tmp/a2-audio-data`（临时目录），`node apps/desktop/server-bundle.mjs`（2026-11-25 10:42 构建）。
- 源库：`data/yuedu.db` 的 **SQLite 只读 backup** 副本（17 个 `bookSourceType=1` 源，源总数 799）。
- 链路：`/api/run`（search/home/category → detail → content）→ `/api/audio/prefetch {mode:'manual', wait:true}` → `/api/audio` + `Range: bytes=100-199`；
  两阶段之间**停进程再起新进程**（同一数据目录），用**重启后重新解析出的 `chapterUrl`** 调 `/api/audio/status` 与 `/api/audio`。
- 上游可达性用 `/api/proxy`（与播放链路同一 Referer 阶梯）取证；`m3u8` 只记「不支持」，不计入失败率。
- 取证脚本与原始记录：`tmp/a2-audio-probe.mjs`、`tmp/a2-retry.mjs`、`tmp/a2-lizhi-isolate.mjs`、`tmp/a2-phase1.json`、`tmp/a2-phase2.json`。

## 结果总表（17 源）

| # | 源 | 媒体类型 | 目录/章节 | 上游 HTTP | 403 | 无媒体 | 手动缓存 | `/api/audio` Range | 重启后跨会话 | 归因 |
|---|----|---------|-----------|-----------|-----|--------|----------|--------------------|--------------|------|
| 1 | 喜马拉雅 | m4a | 1188 章 | proxy 206 | 否 | 否 | 成功 1,330,942 B | 206 | **命中**（chapterUrl 已轮换） | — |
| 2 | 书音M | mp3（`audio/mpeg`，URL 无扩展名） | 370 章 | proxy 206 | 否 | 否 | 成功 9,949,810 B | 206 | **命中**（chapterUrl 已轮换） | — |
| 3 | 潇社音乐 | mp3 | 1 章 | proxy 206 | 否 | 否 | 成功 4,027,739 B | 206 | **命中**（URL 未变） | — |
| 4 | 天天评书 | 无 | 365 章 | proxy 未发起 | 否 | **是** | 未进入 | 404 | miss | **解析/能力**：`content` 31.6s/61.7s 返回 0 段、无 `media`；章节 payload 的 `webView` 用中文引号，隔离 server-only 实例无浏览器渲染（diag `dom.enabled=false`） |
| 5 | 荔枝有声（优） | mp3 | 1 章 | proxy 206 | **prefetch 403** | 否 | **失败 `UPSTREAM_403`** | 404 | miss | **缓存/Referer（代码路径）**：同一 URL、同一时刻 `/api/proxy` 200/206，`prefetch` 两次（2020、2021 两个声音）均 403；直连 CDN 各 Referer 组合均 200 → 非源侧 |
| 6 | MP3流媒体电台合集 | mp3 | 95 章 | 未探（直播） | 否 | 否 | 不适用 | 404 | 不适用 | 直播流（`/live/…mp3`，无终点），不并入失败率 |
| 7 | 恋听网吧 | unknown | 69 章 | proxy 200 `text/html` | 否 | **是（伪媒体）** | 失败 `NOT_MEDIA:text/html` | 404 | miss | **解析**：`content` 返回的 `media.url` 是播放网页 `https://m.ting55.com/book/14872-1`，规则未提直链 |
| 8 | 猫耳听书 | unknown | 66 章 | proxy 403 `application/xml` | 是 | **是（地址残缺）** | 失败 `UPSTREAM_403` | 404 | miss | **解析**：`media.url` 仅为 `https://static.missevan.com/`（只有域名，无路径）；换第 2 个声音同样复现 |
| 9 | Hi歌曲音乐网 | unknown | 1 章 | proxy 200 `text/html` | 否 | **是（伪媒体）** | 失败 `NOT_MEDIA:text/html` | 404 | miss | **解析**：`media.url` 是播放页 `https://higequ.com/player/228908/…`，规则未提直链 |
| 10 | 华语中文 | mp3 | 1 章 | proxy 500（`FETCH_FAILED` 连接超时 10s） | 否 | 否 | 失败 `FETCH_FAILED` | 404 | miss | **源侧**：`imgcdn.4hty.com` 本机不可达（直连 11.3s `fetch failed`）；站点主域 `www.cnnovel.xyz` 正常 |
| 11 | 听友M | 无 | — | 未发起 | 否 | — | 未进入 | — | — | **解析**：search 两次均 0 条且无报错；站点为 NUXT 结构，搜索规则未命中（与 11-16 结论一致） |
| 12 | 有声骚麦 | 无 | — | search 502 | 否 | — | 未进入 | — | — | **源侧**：search `NETWORK@request`（HTTP 502）两次；explore 的 category 0 条 |
| 13 | asmr | 无 | — | search 502 / 连接超时 | 否 | — | 未进入 | — | — | **源侧**：search 38.2s `NETWORK@request`，home 33.8s、category 33.3s 均 0 条（上游不可用/超时） |
| 14 | 懒人听书 | 无 | — | search 200 JSON | 否 | — | 未进入 | — | — | **源侧（登录）**：搜索接口返回 `{"apiStatus":485,"msg":"你好，需要登录才能继续使用此功能"}`，规则无登录态时必然 0 条 |
| 15 | 枫叶音乐盒 | 无 | — | search 502 | 否 | — | 未进入 | — | — | **解析**：search `RULE_PARSE@parse`（规则把响应按 JSON 解析失败），explore 0 条 |
| 16 | 听蛙音乐 | unknown | 1 章 | proxy 404 `text/html` | 否 | **是（伪媒体）** | 失败 `UPSTREAM_404` | 404 | miss | **解析**：category 命中的是榜单页 `top/listen`，detail 仍返回榜单页，未到单曲页 → 媒体 404 |
| 17 | 哔哩哔哩听书 | 无 | **0 章** | detail 200 | 否 | — | 未进入 | — | — | **解析**：详情可打开（标题正常）但 `chapters=0` 且无报错，章节脚本未命中（重启后复现） |

## 统计（m3u8 单列，不计失败）

- 全链路成功：**3/17**（喜马拉雅、书音M、潇社音乐）。
- 不适用：直播流 **1**（MP3流媒体电台合集）；`m3u8`：**0**。
- 失败：**13/17** —— 源侧 **4**（华语中文、有声骚麦、asmr、懒人听书需登录）；解析 **8**（天天评书、恋听、猫耳、Hi歌曲、听友M、枫叶、听蛙、哔哩哔哩）；缓存/Referer **1**（荔枝）。
- 在「已解析出单文件媒体直链」的 4 源中，缓存与跨会话命中 **3/4（75%）**；其中 **2 源在重启后 `chapterUrl` 已轮换（签名变化）仍命中**，说明稳定键与 Referer 阶梯对签名型直链有效。

## 关键结论

1. **缓存主链路没有出现新回归**：喜马拉雅（m4a 1.27MB）、书音M（mp3 9.49MB）、潇社（mp3 3.84MB）均一次手动缓存成功，Range 返回 206，重启后跨会话命中；喜马拉雅/书音M 的新 `chapterUrl` 与缓存时不同（`t`/`token`/`buy_key` 轮换），仍命中。
2. **失败集中在解析层**（8/13），不是缓存层：多数音频源规则返回网页地址、域名级地址或空列表；这类只能回归源规则/上游结构，不属于本次缓存改造范围。
3. **荔枝是可复现的代码路径差异，需要单独立项**：同一 URL、同一时刻，`/api/proxy`（不带宽请求）200、`Range` 206，而 `/api/audio/prefetch` 在 Referer 阶梯第 2 档（`http://cdn5.lizhi.fm/`）后仍落 403；直接对该 CDN 用 mobile/desktop UA × 5 种 Referer 组合做整段 GET 全部 200。即：**不是源侧防盗链，而是预取请求路径与代理路径的请求特征不一致**，属「能播不能离线」类缺陷。
4. **server-only 实例的能力边界要显式化**：天天评书这类依赖 `webView`/页面渲染的 `content` 规则，在无浏览器的隔离实例上会静默返回「无媒体」；本次只能记为「解析/能力」，建议在桌面端带浏览器复测后再定性，并考虑对「需渲染源」给出显式提示。
5. 源侧不可用项（华语 CDN 不可达、有声骚麦/asmr 502、懒人听书 485 需登录）与本次改动无关，属站点状态/账号要求。

## 代码问题（只报告，未在本项修复）

| 编号建议 | 问题 | 证据 | 建议 |
|----------|------|------|------|
| AUD-1 | 荔枝「能播不能离线」：预取 403、代理 200/206 | `tmp/a2-lizhi-isolate.mjs`、`tmp/a2-lizhi-headers.mjs`、`tmp/a2-phase1.json`（荔枝行）、隔离实例日志 `[audio-cache] 上游 403` | 单独立项，对比 `/api/proxy` 与 `prefetchAudioChapter` 的实际请求头/传输库差异（UA/Accept/HTTP 版本/连接复用），修完用同脚本复验 |
| AUD-2 | 依赖 `webView` 的音频源在纯服务端实例下静默「无媒体」 | `tmp/a2-phase1.json`（天天评书：0 段、无 media；diag `dom.enabled=false`） | 桌面端带浏览器复测后定性；若确有缺口，另立「需渲染源提示/降级」项 |
| AUD-3 | 猫耳等源规则输出域名级/网页级 `media.url` | 猫耳 `https://static.missevan.com/`、恋听/Hi 播放页 URL | 属源规则质量，不在本仓代码内修；如需改善由源侧处理并告知用户 |

## 未覆盖/遗留

- `m3u8`：本批 17 源未出现，未做 HLS 验证（按计划 P1 不支持）。
- 荔枝 AUD-1 本轮**未修**，按要求另开修复项；修复后需重跑本表第 5 行。
- 天天评书/恋听/Hi 等若在桌面端（带浏览器）复测结果不同，以桌面端结论为准，本表保留隔离实例口径。

## 清理

隔离实例（3791）已停止；临时数据目录 `tmp/a2-audio-data`（DB 副本 + 音频缓存）已删除；仅保留取证脚本与 `tmp/a2-phase1.json`、`tmp/a2-phase2.json`。全程未触碰 `data/`、用户源库与源规则。
