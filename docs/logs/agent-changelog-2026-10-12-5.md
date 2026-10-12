# 2026-10-12（第五批 / 第四十一批）`#418` LOFTER 启动页 java 桥 · `#425` 18AV 取 m3u8

> 用户前置：`#424`（ACG 嗅探已通）· `#417`（七猫封面/正文已通）**结案**；本轮**授权修改源文件**。
> 继续 `#418`（LOFTER 启动页）与 `#425`（18AV 正文取 m3u8）。`#416` 用户已澄清＝插件改 UA 即可，不再找镜像域。

## `#418` LOFTER 启动页「按钮点击无法正确加载信息」

- **真因**（把 `rss/json/id/901` 的 74KB `startJs` 逐段读完）：启动页是一整页 SPA，缺的**不是**渲染而是**能力**：
  · `loadRank` / `loadSubscrCols` / `updateColCount` / `updateAuthor` 全走 `Host.ajax(url)` → **同步** `java.ajax`；
  · 标签/合集/历史走 `source.getVariable/putVariable/get/put`；`Host.getVariable()` 还决定是否显示「首次使用」按钮；
  · 而 `buildStartPageJavaShim` 当时**只垫 3 项**（`open`/`base64`/`toast`）⇒ 点按钮全部静默无效。
- **两条硬约束决定了修法**：
  ① `java.ajax` 是**同步**语义（`var s=java.ajax(u); JSON.parse(s)`）⇒ `postMessage` 回不来值，只能用 **`sync XHR`**；
  ② 沙箱 iframe 是 opaque origin ⇒ 连同源 3000 都是跨源 ⇒ 只能打 `/api/proxy`（`#326` 已对该路由在 `Origin: null` 时回 `ACAO: null`）。
- **修**：
  · `html-shell.ts` `buildStartPageJavaShim({origin,sid,variable})`：加 `java.ajax`（`url,{options}` 尾巴按 core `splitUrlOptions` 判据切分，GET 直连、POST 走新半边）、`java.openUrl/startBrowser/androidId/timeFormatUTC`、`open(kind,url,title)` 三名；加 **`window.source`**（`getVariable` 同步读预置值、`setVariable` 顺带回宿主落盘）与 `window.cookie` 空实现。
  · **server `/api/proxy` 加 POST 半边**（`app.post`）：只转发表单体 + 源级 header + Referer（`sourceProxyHeaders` + `refererChain`，与 GET 半边同一函数），CORS 例外**逐字相同**；垫片用 `Content-Type: text/plain` 发 ⇒ **CORS 简单请求不触发预检**，服务端再改写回 `application/x-www-form-urlencoded` 转发（另注册一个「原样保留字符串」的 urlencoded 解析器，顺带覆盖正文 NET 桥的 POST）。`cors.ts` 的 `/api/proxy` 预检 `allow-methods` 加 `POST`（+1 锁）。
  · **`start` 动作下发源变量**：`UnifiedStartResult.variable`（engine-rss `ctx.variables.get('sourceVariable')`）→ `loadStartPage` 存进 `b.startPage.variable` → 垫片预置。沙箱页读不到引擎 ctx，这是唯一同步通路。
  · `DiscoverView.onStartJavaMessage`：补 `openUrl|startBrowser`（系统浏览器）、`putVariable`（`POST /api/sources/:id/variable`）、`open('rss',url,title)`（走订阅源「直达阅读页」）、`open('search')`。
- **为什么不能只靠 POST 报错吞掉**：`fetchAuthor`/`updateColName`/`fetchArticle` 都是 `,{method:'POST'}` 形态 —— 只做 GET 等于半修。
- **验证（三重）**：
  ① 单测 `apps/web/tests/html-start-java.test.ts` **9/9**（真跑生成脚本：`source.getVariable()` 同步、`setVariable` 报文、GET/POST 的 XHR 形态与 URL、无 origin/非 http(s)/4xx ⇒ 空串不抛、`open` 三名、注入顺序、无反引号）；
  ② engine-rss `#418 start` 锁（`variable` 随 `start` 下发、未设置过 ⇒ **空串**不是 `'{}'`）；
  ③ **真 Chromium 沙箱 iframe**（`.tmp-411/probe-418-browser.mts`，父页 postMessage 回传结果）：
  `getVariable={"tags":["x"]}` / `ajaxLen=59656 ms=221`（真 LOFTER 榜单）/ `postLen=48`（POST 真打通 LOFTER API）· 控制台零错误。
- **留账**：`source.get/put`（历史记录那套 CacheManager 命名空间）服务端**无对应端点** ⇒ 垫片内存态（单次会话内一致，跨会话丢）；已在函数头注写明。

## `#425` 18AV 正文取不到 m3u8（srcurl=0）

- **站点播放链逆出**（真浏览器在同一页面加载里同时取「密文 token ↔ 解密后 id」，`decr_sun`/`decrypto` 源码逐字拿到）：
  1. 内容页里有 `mvarr['10_1']=[[ '<a_iframe_id_…>', '<token>', '<iframe 开标签>', '//…/js/player/play.php?numresolution=1080&lo=on&id=', '', '></iframe>…' ]]`；
  2. `decrypto(token)`：按 `hcdeedg252` 进制切（分隔符 = `String.fromCharCode(HC+97)`，本轮实测 HC=22 ⇒ `'w'`；早前 21 ⇒ `'v'`）+ 逐段 `⊕ hadeedg252` ⇒ **108 字符 base64**（= 80B 密文）；
  3. `CryptoJS.AES.decrypt(b64, key=argdeqweqweqwe, iv=hdddedg252, Pkcs7)`（CBC）⇒ **明文 id**；
  4. `play.php?id=<id>` 的 HTML 里是 `https://cdn*.streamfastpro.com/a76d…/20/{1,2}/….m3u8`（多台等价 CDN 轮换，路径不变）。
- ★ **四个参数每次响应随机**，且页面里埋了**只差一两个字母的诱饵**（`hadeedd252`/`hdddedd252`/`argdeqweqweqww`/`argdeqweqweqwz`/`hcdeedd252`/`hcdeedf252`…）⇒ 取参必须**整名锚定 + 紧跟 `=`**（`\bhcdeedg252\s*=`），否则取到诱饵 ⇒ 解出乱码。
- ★ **m3u8 有 Referer 防盗链**：无 Referer → **404**；带 `https://mjv006.com/` → **200**（正文页同源）。⇒ 交给 `/api/proxy`（带 `sid` ⇒ 源 Referer），页面内 hls.js 的请求经 NET 桥本就带 sid。
- **修（源侧，用户本轮授权）**：`data/imported-sources.json` 的 **mjv006 版 18AV**（备份 `.bak5`）：
  · `jsLib` 追加 `mvdecode(webr)`（取四参数 → `decrypto` → `java.createSymmetricCrypto('AES/CBC/PKCS5Padding', KEY, IV).decryptStr(b64)`）与 `mvplay(webr, base)`（再抓 `play.php` 抽 m3u8）；
  · `ruleContent` 里 `let av18m3u8 = mvplay(webr, ssurl)` 并把值以 `var AV18_M3U8 = ${JSON.stringify(av18m3u8)};` 写进生成页；
  · 页面 `init()` 改 `let srcurl = AV18_M3U8 || source.get(...)`，取不到仍回落原 `playu(...)`（**保留留痕**：失败照旧弹「未获取到播放链接」+ 诊断框）。
- **验证（三环）**：
  ① Node 独立复现（`.tmp-411/probe-425-e2e.mjs`）：内容页 → 解码 id → `play.php` → 2 条 m3u8 → 带 Referer 拉清单 200（`#EXTM3U`/VOD）；
  ② **引擎真机**（`.tmp-411/probe-425-verify.mjs`，临时实例 4193 + temp 数据目录）：home→category 24 条 → `content` 返回页里
  `AV18_M3U8 = https://cdnhb.streamfastpro.com/a76d…/wmfv5FuCde5WGe4fCH_wLw.m3u8`（**真 m3u8**）；
  ③ **自家代理**：`GET /api/proxy?u=<m3u8>&sid=https___mjv006.com` → **200**、`application/vnd.apple.mpegurl`、278KB 清单。
- **判据教训（写进 project_memory）**：① 站点把「每响应随机的解码参数」与「同形诱饵」混在内联脚本里 ⇒ 正则必须整名锚定；
  ② `decrypto` 的进制与分隔符**绑定**（`chr(radix+97)`）⇒ 别把分隔符写死成 `v`/`u`（此前存档的 `u` 是另一轮的值）。

## 基线（本批）

- core 695 / engine-rss **113**（+1 新锁）/ engine-legado 236 / engine-maccms 40 / facade 76 / apps/web **448**（+9 新锁）/ apps/desktop 37 / apps/server **119/120**（`login-window.test.ts` 真 Chromium，单文件跑必过＝环境抖动例）。
- `tsc`/`vue-tsc` 零错误；`check:docs` 超标 0。