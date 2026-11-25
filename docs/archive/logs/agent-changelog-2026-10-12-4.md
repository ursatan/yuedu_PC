# 第四十八批（同日追加）：用户拍板 A/B 都做 + 两条新缺陷（`#419`~`#423` + `#416`/`#418`）

> 用户拍板：**#417 的 A 与 B 都做**（并授权我直接改源规则）· #415 启动页**单独立号**（`#418`）·
> #416 给了实测可用的安卓 UA · 另新增两条缺陷（18AV 正文 hex / 逆次元嗅探）。

## `#419` 18AV 正文「Illegal hexadecimal character "<"」（`76e4010`）

- **根因**（离线 + 真机双向复现）：`fetchContentPage` 漏了两件**列表面 `buildFeedRequest` 早就做了**的事：
  ① **不跑 link 里的 `@js:` 段** —— 18AV 的正文 link 是
  `https://mjv006.com/zh/…/JUR-710.html@js:'data:;base64,<路径字节>,{"type":"18av"}'`，
  不跑 JS 就**整串当 URL 发**（真机复现请求 URL 里赫然带着 `@js:`）⇒ 站点回一张 HTML 错误页
  ⇒ `java.hexDecodeToString("<html…")` 抛错；
  ② **不透传 URL 选项 `type`**（`#408` 的响应体字节 hex 通道）⇒ `bodyAsHex=false` ⇒ 拿到文本而非 hex。
- **修**：正文面复用 core `applyUrlRuleJs`（唯一实现）+ 透传 `type`/`charset`。
- **复验**：离线（mock 渲染层）→ 请求变成 `GET data:;base64,… rt=arraybuffer`；真机 → 过闸 + `content OK html=16835 字`。
- **锁**：`#419` +2（data: URL 必须被请求 + `rt=arraybuffer`；无 `@js:` 尾的普通过 link 原样）。

## `#421` 七猫高清 `.v-item` 0 条 ⇒ 列表回落渲染层（B，`76e4010`）

- **真因**：站点已改 **mogo 系 SPA** —— `/list.html?cid=…` 静态 HTML 只有 2363B 空壳
  （`<div id="list-root">` + `<script>`），卡片由页面 JS 从**加密 JSON API** 渲染 ⇒ 静态页里没有 `.v-item`。
- **修**：`listArticles` 在「静态规则 0 条 **且** 有 `ctx.webRenderer` **且** feed 是 http(s)」时
  渲染一次再按同一规则解析。**只在已经失败时触发** ⇒ 零回归；结论（含失败原因）并进
  `SELECTOR_MISS` 的 message（不静默）。
- **真机**：渲染层跑了但页面仍 2872 字（≈空壳）⇒ 站点对无头浏览器另有拦截 ⇒ **B 不足以救七猫**，
  故 A 是主路径（B 保留为「同类 SPA 站点的通用兜底」）。这条结论写进了 message，用户/排障可见。
- **锁**：`#421` +3（渲染后出卡片 / 能出结果**不渲染** / 无渲染层保持 SELECTOR_MISS）。

## `#417A` 七猫高清源侧规则（真机验证后**已写入 data/**）

`ruleArticles` = `<js>java.ajax(API) → Packages.javax.crypto.Cipher('AES/CBC/PKCS5Padding') 解密</js>` +
`$.data.records[*]`（key `NHboMHZerxFQ401E` / iv `i7JeCEIMVrj2W9xN`，从站点 `/static/mogo/js/cores.min.js` 提取）；
并补 `ruleTitle=$.title`、`ruleLink=/poster.html?viewkey={{$.viewKey}}`、`ruleImage=$.poster`、`rulePubDate=$.releaseDate`。
- **真机 temp 实例复验**：`status=200 · 40 条 · 0.9s`（首条 title/link/cover 全对）。
- ★ 关键：`java.ajax` + `Packages.javax.crypto` **同在一条规则里也能跑**（此前担心 L1 同步 HTTP 不可用）——
  本机实测通。

## `#422` 逆次元_动漫「嗅探播不了」（`76e4010`）—— 用户原话「嗅探没有带 header」

- **根因**：`stores/player.ts` 的 `openDirect` 把 `session.sourceId` **写死 `''`**
  ⇒ `MediaPlayer` 经 `imgSrc({sourceId:''})` 打 `/api/proxy` 时**不带 `sid`**
  ⇒ 服务端 `sourceProxyHeaders(sid)` 拿不到源 ⇒ Referer/UA/Cookie **一个都不注入** ⇒ 防盗链 403。
  **分叉对照**：正文 iframe 的 NET 桥是**带 sid** 的（`html-shell.ts`）—— 这正是「正文内能播、嗅探播不了」。
- **修**：`openDirect` 接受并透传 `sourceId`；`ReaderOverlay.openSniffPlayer` 三处入口传 `r.sourceId`。

## `#420` `/api/proxy` 206 体积护栏「起点写死 0」（`1b60b3d`）

用户日志：「区段响应被体积护栏截断 → content-range 改写为部分内容」。旧实现一律改写 `bytes 0-<M-1>/*`，
而客户端拖动/分段发的是 `Range: bytes=<start>-`（上游 206 数据**从 start 开始**）⇒ 播放器把
「第 start 字节」当成「文件第 0 字节」⇒ 时间轴/续取全错。**修**：起点优先取上游 `Content-Range`、
其次请求 `Range`，都取不到才回落 0。
（深层限制仍在：代理是**缓冲式**（32MB 上限）不是流式 —— 超大文件分段仍要多次往返，另立号再谈。）

## `#423` 18AV 登录界面「打开就是不渲染」（`76e4010`）

- **根因**：脚本型 `loginUi`（`@js:`/`<js>`）的行要**求值脚本**才有；`GET /api/sources/:id/login`
  只回 `classifyLoginUrl` 的静态 `plan.fields`（脚本形态恒空）⇒ 前端只显示「该源登录界面由脚本动态生成，
  直接点『登录』执行」⇒ **空表单**（上游 Legado 是打开即渲染）。`#411` 修的是「求值失败要看见原因」，
  没修「打开就要求值」。
- **修**：core 加显式伪动作 `LOGIN_UI_RENDER_ACTION`：引擎收到它**只渲染 `loginUi`、不执行任何登录脚本**
  （两个引擎各一行早退，在一切脚本之前）⇒ 读接口**零副作用**；server 的 GET 用它填 `uiFields`。
  为什么不直接 `hub.login(id)`：`loginFormGate` 在「用户已存登录信息」时放行 ⇒ GET 会真跑 `login()`。
- **真机复验**：`GET /login` → `uiIsScript=true · uiFields=16`（ArtPlayer V5.4.0 / 订阅源版本 / 8 个 toggle…）。
- **锁**：`#423` +2（伪动作出 16 行且**不执行**登录脚本 / 不带伪动作时闸门语义不变）。

## `#416` 91视频（源侧 UA，`76e4010`）

用户实测：桌面浏览器把 UA 换成 `Mozilla/5.0 (Linux; Android 10; K) … Chrome/152.0.0.0 Safari/537.36` 就能打开
⇒ 已把源 `header` 的 `User-Agent` 换成该值（写入 `data/`）。
⚠️ **本机 node 侧仍不通**（如实记录）：`cn1.91short.com` `dns.lookup` **ENOTFOUND**（`cn8.x-91short.com` 可解析）；
直连 `cn1`/`cn8` 都回 502「您的域名并未添加白名单」**且换 UA/补全套浏览器请求头也不变** ⇒ 该 WAF 很可能还看
**TLS/JA3 指纹**（非浏览器客户端过不去）。**待用户复测**；若仍不行需换可用镜像域。

## 提交 / 基线

`76e4010`（`#419`~`#423` 代码 5 包 8 文件）· `1b60b3d`（`#420` 单独编号）。
基线：core **692** · engine-rss **112** · engine-legado **236** · facade **76** · web **439** · server **120**；
`tsc`/`vue-tsc` 全 **0**。
真机复验：18AV 正文 16835 字 · GET /login 16 行 · 七猫 API 规则 40 条/0.9s。
源侧改动（`data/imported-sources.json`，**不入 git**）：七猫高清 rules 重写 · 91视频 UA。

## 挂账

- **`#418`** LOFTER 启动页 java 桥（`java.ajax` 是同步语义 ⇒ 需离线 RPC 设计）；
- 若 91视频 复测仍不通 ⇒ 需用户给可用镜像域（`cn1` 本机解析不出）；
- 代理 `#420` 的**流式化**（去 32MB 缓冲上限）留作后续。`#405③` 咚漫 genre 页（站点侧/需 WebView）维持挂账。

---

# 第四十九批（同日追加）：媒体流式（`#424`）+ 七猫封面/正文（`#417` 补全）+ 18AV 取流定位（`#425`）

> 用户复测三条「仍未修好」：七猫封面/正文 · 18AV 无视频 · 逆次元嗅探仍报 32MB 截断
> （并直接质询「媒体，流式？边加载边播放？页面内自己就能播，为什么嗅探反而不能？」）。

## `#424` 音视频 `/api/proxy` 改**流式**（`a53856b`）

- **用户质询的答案**：页面内 `<video>` 不经本代理（或其播放器自己按 Range 续取），而嗅探走的
  `/api/proxy` 是「一次性 arraybuffer 全量」+ 体积护栏（`YUEDU_NET_MAX_BODY_MB`×4 = **32MB**）
  ⇒ 大 mp4 被**静默截断**（cmd: `[net-guard] 响应体超过上限 32MB，已截断`）⇒ 播不了。
  **#420 只改对了 content-range 的起点，没解决「缓冲式」这个根**。
- **修**：core `HttpRequestOptions.responseType` 新增 `'stream'` —— 在 `readBodyLimited` **之前**返回
  undici 的 web ReadableStream（**不缓冲**）；server `/api/proxy` 对**媒体扩展名**（不含 `.m3u8`）用
  `Readable.fromWeb` 直接管道给客户端，透传 `content-type/content-length/content-range/accept-ranges`。
  Referer 阶梯重试保留（错误状态先 `cancel()` 流再重试）。
- **真机复验**：本地 60MB mp4 上游 + 临时实例 ⇒ 整段 **62914560 字节全量**（旧通路 32MB 截断）、
  `accept-ranges=bytes`、`Range: bytes=1000000-1999999` → 206 + 正确 `content-range`；无截断日志。
- **锁**：core `stream-media-424` **3/3**（流式全量 · arraybuffer **对照确实截断**（防空转）· 206 透传）。

## `#417` 七猫高清 封面 + 正文（源侧，真机复验）

- **封面**：`poster` 是 `.txt`，内容是「把 `/` 换成 `\`、且带换行的 `data:image/jpg;base64,…`」
  （站点 JS 自己反转义）。修：`ruleImage` = `$.poster@js:java.ajax(String(result)).replace(/\\/g,'/').replace(/\s/g,'').replace('data:image/jpg','data:image/jpeg')`。
  ★ **必须双段式**：单段 `@js:` 里 `result` 是 **item 对象**（`[object Object]`）而不是上一段结果 ——
  实测第一版就踩了这个（`java.ajax('[object Object]')` 回站点首页 HTML，封面变成一串 HTML 文本）。
  复验：封面 = `data:image/jpeg;base64,…`（20339 字）。
- **正文**：补 `ruleContent` —— `java.ajax('/app/movie/getDetail?viewKey=…')`（经 java.ajax 拿到的是**密文**，
  同 getList 的 AES 键/iv）→ 解密 → `data.sourceInfoListVO[0].playUrl` → 产出 `<video src="…">`。
  复验：`media={url: …/index.m3u8, format: m3u8}`。
- （两处都已写入 `data/imported-sources.json`，不入 git；备份 `.bak3`/`.bak4`。）

## `#425` 18AV「抓取 m3u8 失败 srcurl=0」—— 定位完成，待重写源侧提取（挂账）

- **hex 通道与页面抓取都正常**（探针：`uu=/zh/chinese_content/336505/JUR-710.html` · `surl=https://mjv006.com` ·
  `java.ajax` 回来 **84370 字真页面** —— 说明过闸也通）。
- **断点**：整页里**没有** `.m3u8` / `.mp4` / `player_aaaa`。真形态是**播放器 iframe**：
  页面用 `mvarr[...]` 把 `id` 编成 `u` 分隔的字符码，再拼出
  `//mjv006.com/js/player/play.php?numresolution=1080&lo=on&id=<混淆id>` —— 真正的 m3u8 在那个
  `play.php` 页面里。源 jsLib 只有 `surl/rrcheck/gets/tkey`，**没有 `playu`** ⇒ 提取逻辑得重写
  （按混淆 id 拼 `play.php` 再抓 → 或直接渲染该 iframe）。
- **状态**：`#425` 挂账（源侧逆向一轮，或走 WebView 渲染）。

## 提交 / 基线

`a53856b`（#424 core+server 4 文件）。
基线：core **695** · engine-rss **112** · engine-legado **236** · facade **76** · web **439** ·
server **119/120**（`login-window` 那条需真 Chromium —— 单跑 **1/1 通过**，属环境抖动）。tsc 全 0。

## 挂账

- `#425` 18AV 取 m3u8（源侧重写）；`#418` LOFTER 启动页 java 桥；`#416` 91视频待用户复测（本机 node 侧仍白名单拦截）。
