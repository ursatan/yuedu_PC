---
name: site-recon
description: 对「站点把内容/播放地址藏起来」的源做逆向勘察的固定流程（yuedu_PC）。当某个源的发现页/正文拿不到数据、卡片 0 条、播放地址为空（srcurl=0 / 未取到媒体地址）、站点改成 SPA 或加密 JSON API、播放链要经过混淆 id 与中间播放器页时使用。覆盖：抓页取证（必须走 /api/proxy 带 sid）→ 认 SPA/加密形态 → 扫内联脚本与外部 JS → 扫全局变量与「疑似解码参数」（含同形诱饵的判据）→ 找锚点/选择器 → 找媒体与 iframe/播放器页 → 逆解码链（hex 通道 / 自定义进制+异或 / AES-CBC / base64）→ 拼播放链 → 落成源侧规则（ruleXxx / jsLib）。工具入口：规则工坊右侧调试区的「站点探查」。关键词：加密链、解码 id、mvarr、token、混淆、JS 单页应用、AES、CBC、PKCS5、CryptoJS、radix、异或 XOR、base64、data URI、hex 通道、播放链、play.php、m3u8 拿不到、嗅探按钮不出现、iframe 播放页、防盗链 Referer、@js: 段、,{options} 尾巴、jfun、decr_sun、looks-like-global。
agent_created: true
---

# 站点逆向勘察（**先取证，再归因，最后才改源**）

项目：`F:\yuedu_PC`（core + engine-legado + engine-rss + engine-maccms + apps/server + apps/web）。

**三条铁律**
1. **结论必须有原始数据**：URL、状态码、字节数、响应片段、节点数、解码中间值。禁止「看起来像 / 大概是」。
2. **先分清「站点侧」与「内核侧」**：站点改版 = 源侧规则重写；同一形态在多源出现 = 内核能力缺口（修引擎）。
3. **落到源侧时优先「直取」而不是「让页面自己解」**：页面里跑得通的解密，搬到 `ruleXxx` / `jsLib` 里
   （引擎侧有 `java.ajax` + `java.createSymmetricCrypto`）才能进列表/正文；沙箱页里能跑的代码
   在列表阶段根本不会执行。

## 0. 前置：**必须走 `/api/proxy`，不要用裸 fetch 下结论**

本机的 DNS/代理与「引擎实际走的那条路」**常常不是同一条**：
- `net-agent.ts` 关了 Happy Eyeballs、双栈逐地址回落；
- 系统代理（`#386`）只在来自设置页开关时才生效；`curl` 与 `node fetch` 行为也可能不同；
- 实测（2026-10-12）：`18av.luoyacheng.ip-ddns.com` 裸 `node fetch` → `ENOTFOUND`，而**同一台机器上的服务端**能取到列表页。

```bash
# 抓页（服务端注入源级 Referer/UA/Cookie；Origin 为 null 时回 CORS）
curl -sS 'http://127.0.0.1:3000/api/proxy?u=<encodeURIComponent(目标URL)>&sid=<源id>' | head -c 800
# 只看状态/长度
curl -sS -o /dev/null -w '%{http_code} %{size_download}\n' 'http://127.0.0.1:3000/api/proxy?u=...&sid=...'
```
`sid` = `GET /api/sources` 里的源 id（形如 `https___mjv006.com`）。**没有 `sid` 就没有源的 Referer/UA/Cookie**，
带防盗链的站会 403/404，而你会误判成「站点没有这个资源」。

> 图形化入口：**规则工坊 → 右侧「单源调试」卡片下方的「站点探查」**（抓页 / 脚本 / 全局变量 / 锚点 / 媒体 / 解码链 / API 探测）。
> 本技能给的是判据与流程，探查面板只是把同一套动作点了按钮。

## 1. 认形态：**静态页里没有内容 = SPA / 加密 JSON API**

判据（按顺序看，不必都成立）：
| 观察 | 含义 |
|---|---|
| HTML 只有几百~几千字节，含一个空壳容器（`<div id="list-root">`）+ `<script>` | SPA，数据靠 JS 拉 |
| 页面里有 `var qm`, `sign`, `AES`, `CryptoJS`, `getList?page=&cid=` | 加密 JSON API |
| 页面里有 `mvarr` / `arr[...]` / 长串「两字符一组、用同一个小写字母分隔」 | 混淆的播放地址表 |
| 页面里有 `atob(` / `unescape(` / `String.fromCharCode` / 自定义进制 `parseInt(x, 17..36)` | 解码层 |
| `<iframe src="//…/js/player/play.php?…&id=…">` 或 `player/?url=` | 播放地址在**二级播放器页**里 |

实测两例：
- **七猫高清（mogo 系）**：`/list.html` 静态只有 2.3KB 空壳；数据在 `GET /app/movie/getList?page&pageSize&cid`，响应 base64 AES-CBC（key/iv 内嵌在 `/static/mogo/js/cores.min.js`）。
- **18AV（mjv006 系）**：内容页里有 `mvarr['10_1']=[[…]]`，播放器 iframe 的 `id` 由 token 解出。

## 2. 扫脚本：内联 + 外部

- 内联：`/<script[^>]*>([\s\S]*?)<\/script>/g` → 逐个看长度与前 200 字；**解码逻辑多半在内联里**（第 3 步）。
- 外部：`<script src>` 列表逐个拉下来。**注意混淆过的库**——站点常用 Dean Edwards packer
  （`eval(function(p,a,c,k,e,r){…}('…',62,N,'k|k|…'.split('|'),0,{}))`）。
  解包**不要手写正则**，直接把 `eval` 换成「捕获器」再执行：
  ```js
  let captured = '';
  new Function('eval', src)((s) => { captured = String(s); return s; });
  // captured 即解包后的源码
  ```
  实测：18AV 的 `content_mv_protect.js` 解开后只是 CryptoJS（**不是**解码器）⇒ 说明解码逻辑在页面内联脚本里，别在库里死磕。

## 3. 扫全局变量与「疑似解码参数」——**当心同形诱饵**

正则 `/\b(var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*([^;\n]{1,80})/g` 扫「名字 → 值预览」。

**关键判据（今天踩过）**：站点会把**真参数**与**只差一两个字母的诱饵**一起写进内联脚本：
```js
hadeedg252=12; hcdeedd252=12; var hdddedd252='542da5f4b70d7c7e'; var argdeqweqweqwe='542da5f4b70d7c7e';
hadeedd252=22; var hdddedg252='fdb8cbe8a2021c87'; var argdeqweqweqww='fdb8cbe8a2021c87';
hcdeedg252=22; hadeEDf252=12; var argdeqweqweqwz='542da5f4b70d7c7e'; ...
```
（真参：`hcdeedg252 / hadeedg252 / argdeqweqweqwe / hdddedg252`；其余全是诱饵。）
⇒ **取参必须整名锚定且紧跟 `=`**：`/\bhcdeedg252\s*=\s*(\d+)/`、`/\bargdeqweqweqwe\s*=\s*'([^']+)'/`。
用宽松的「取前几个字母相同者」一定取到诱饵 ⇒ 解出乱码 ⇒ 误判「站点换了算法」。

**另一个判据**：这些参数**每次响应都可能变**（实测 18AV：进制 21↔22、key/iv 每响应不同）
⇒ **不要把它们硬编码进源规则**，必须在同一次响应里现取现用。

## 4. 锚点 / 选择器（给 `ruleArticles` 用）

- 列 `class` / `id` 出现频次前 20（探查面板「锚点」页）。**频次高的多半就是列表项容器**。
- 列表项 CSS 要按「真实响应」验证：先 `docs`/`querySelectorAll` 数节点数，再抽第一条的 title/link。
- 站点用 `data-src` 懒加载时，图片规则要指向 `data-src`（本仓壳层的资源桥会按需改写）。

## 5. 媒体与中间页

按优先级找：`<video|source|iframe|embed` 的 `src`、`data-url|data-src|data-m3u8` 等属性、
以及**带引号的 .m3u8/.mp4 字面量**。**注意三件事**：
1. **播放器 `<video>` 的 `src` 可能是 `blob:`（MSE）** ⇒ 那不是直链，真清单在 JS 变量里 / 在 iframe 播放页里。
2. **中间播放器页**（`play.php?id=…`、`player/?url=…`、`jx…/?url=…`）要**再抓一次**才见 m3u8。
3. **防盗链**：m3u8 常要求 `Referer`。判据 —— 带与不带 Referer 各抓一次，比较状态码
   （实测 18AV：无 Referer → 404，带 `https://站点/` → 200）。走 `/api/proxy?sid=` 才带得上。

## 6. 逆解码链（**逐层显形，别一口吞**）

按常见嵌套顺序，一层一层来，每层都把中间值打出来（探查面板「解码链」就是干这个）：

| 层 | 判据 / 样本 | 怎么做 |
|---|---|---|
| **hex 通道** | 源规则把响应体当字节 hex 回传（URL 选项 `type`） | 本仓 `#408`：URL 里 `{"type":"18av"}` ⇒ 响应按 hex 收；源侧 `java.hexDecodeToString(result)` |
| **data URI** | `data:;base64,<base64>`、`data:image/jpg;base64,…` | `java.base64Decode` / 壳层可直接当 src |
| **自定义进制 + 异或** | 长串「两字符一组 + 同一小写字母分隔」；页面里有 `parseInt(x, N) ^ M` | `sep = String.fromCharCode(N + 97)`；逐段 `String.fromCharCode(parseInt(p, N) ^ M)` |
| **AES** | 结果像 base64（长度是 4 的倍数、以 `=` 结尾） | `java.createSymmetricCrypto('AES/CBC/PKCS5Padding', key, iv).decryptStr(b64)`（key/iv 是 **UTF-8 字节**） |
| **图片字节解密** | 图片回 200 但首字节非图片魔数、`len % 16 == 0`；**两张不同图首块字节相同 ⇒ ECB** | 专精技能 **`image-decode-rule-gen`**（抽 key/iv → 真图试解 → 源 `coverDecodeJs`；入口：工坊「站点探查 → 图片解密」） |
| **DES/DESede** | `createSymmetricCrypto('DES/…')` | 同上（core 已把单 DES 退化到 3DES） |
| **JS 侧解码** | 站点自己在浏览器里 `CryptoJS.AES.decrypt` | 用**真浏览器**读它算出来的结果（最快；见第 7 步） |

**「一步到位」的捷径**：如果站点自己在页面里解，就直接在真浏览器里读到**解出来的值**，
同时把**同一页面加载的密文 token** 一起读出来 ⇒ 得到一组「密文 ↔ 明文」配对，再反推参数。
今天逆 18AV 就是这么做的：`String(jfun_show_mvinnerHTML)` + `String(decr_sun)` 拿到源码，
`String(decrypto)` 拿到进制/异或口径，再从 `mvarr['10_1'][0][1]` 与 iframe 的 `src` 拿到配对。

## 7. 真浏览器取证（**页面自己解的时候用**）

- 打开目标页（可能要过 18+ 闸页：点确认后**回到原 URL**，或直接带 `Set-Cookie` 重放）。
- 在控制台执行：
  ```js
  // ① 站点自己的解码函数源码（判据全在里面）
  String(typeof jfun_show_mvinnerHTML === 'function' ? jfun_show_mvinnerHTML : '')
  // ② 密文
  JSON.stringify(mvarr)                       // 或页面里那个长串的实际容器
  // ③ 明文（解出来的 id → 最终 src）
  document.querySelector('iframe[src*="play.php"]').getAttribute('src')
  // ④ 参数
  JSON.stringify({hcdeedg252, hadeedg252, argdeqweqweqwe, hdddedg252})
  ```
- **同义改写纪律**：自动化桥常把「外层 IIFE」求值成 `undefined`；把 `(function(){…})()` 改写成
  等价的无 IIFE 表达式（例如用 `iframe.src` 属性代替 `new URL(...).href`）。

## 8. 拼播放链 → 落成源侧规则

链条定型后写进源：
- **列表/详情阶段**：`ruleArticles` / `ruleLink` 用 `java.ajax` + 解密（引擎侧能跑同步 HTTP 与 AES）。
- **正文阶段**：`ruleContent`（`@js:`）里把**最终地址算出来**，再**注入生成页**（今天用
  `var AV18_M3U8 = ${JSON.stringify(av18m3u8)};` + 页面里 `AV18_M3U8 || 旧通路`），并**保留旧通路作回落**。
- **辅助函数放 `jsLib`**（`ruleContent` 可直接调用），别把大段逻辑塞进模板串里。
- **必须留痕**：取不到时走原有的错误提示/诊断框，不要静默。

**为什么不在页面里解**：沙箱 iframe 里能跑的代码**只作用于打开那一刻的正文**；
列表/详情阶段根本不执行 ⇒ 列表永远 0 条。见铁律 3。

## 9. 收尾校验（每条都要做）

1. `GET /api/proxy?u=<最终媒体地址>&sid=<源id>` → **200** 且 content-type 对（`…mpegurl` / `video/*`）；
2. 引擎真机：`POST /api/run {action:"content"|"category"}` → 返回里能看到真地址（今天用
   「生成页里出现 `AV18_M3U8 = https://…m3u8`」当判据）；
3. 若改了内核 ⇒ 跑基线（`pnpm -r test` + `pnpm -r typecheck`）+ 补回归锁；
4. 若改了源 ⇒ 备份 `data/imported-sources.json`（`.bakN`）并**重启 3000**（源文件只在启动时加载）。

## 10. 常见误判（都是今天踩过的）

| 症状 | 真因 |
|---|---|
| 「选择器写错了」 | 静态页是空壳（SPA）；或 `SELECTOR_MISS` 其实来自**响应体为空**（缺 POST 默认 `Content-Type`） |
| 「站点换了算法」 | 取参数取到了**同形诱饵变量** |
| 「解密结果乱码」 | 分隔符写死成 `v`/`u` —— 分隔符是 `chr(radix+97)`，**radix 每响应会变** |
| 「嗅探按钮不出现」 | 正文**自带播放通路**（`bodySelfPlaying`：页面里有 `<iframe` 或调用 Hls API）⇒ 按 `#352` 设计**不嗅探**，不是缺陷 |
| 「正文能播、嗅探播不了」 | 嗅探走的播放器没带 `sid`（`/api/proxy` 不注入源 Referer） |
| 「裸 fetch 打不开 = 站点挂了」 | 本机 DNS/代理与引擎那条路不同（见第 0 步） |