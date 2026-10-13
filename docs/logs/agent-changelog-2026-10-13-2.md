# 变更日志 · 2026-10-13（续 2）

> 前序见 [`agent-changelog-2026-10-13.md`](agent-changelog-2026-10-13.md)（第四十四~四十九批，已满 8000 上限）。

## 第五十批（`#439`，用户复测三条不满 + 一条授权）

**① 千白羽小说站整页 `����` —— 真因是代码缺陷，不是「服务端没重启」**
用户确认「多次重启 + 已重打 web dist/server-bundle/prepare-dist，问题依旧」。复查链路：`/api/proxy` 取的是**原始字节**
（`responseType:'arraybuffer'`，为图片解密 / `ty=hex` / HLS 重写服务）⇒ core 里「按 charset 解码」的**文本分支根本不执行**；
而 `#435` 的 HTML 文档修补写成 `buf.toString('utf8')` ⇒ **GBK 字节被按 UTF-8 解**（每个汉字变 U+FFFD `�`），
再 `Buffer.from(str,'utf8')` 回写 ⇒ 不可逆；`#437` 又把 `content-type` 改写成 `charset=utf-8` ⇒ 客户端放心按 UTF-8 解。
真站实测：`content-type: text/html`（**无 charset**）+ `<meta http-equiv="Content-Type" content="text/html; charset=gbk">`；
旧路径 `ǧ�����С˵վ`、新路径 `千白羽的小说站_书友最值得收藏的网络小说阅读网` ✓。
修：新增 core `net/charset.ts`（`detectResponseCharset`/`decodeBytes`/`decodeText` = **唯一实现**；`net/index.ts` 文本分支改为调用它）；
`/api/proxy` 文本类响应**先按上游字符集解码**（① `&cs=` ② 头 ③ `<meta charset>` ④ utf-8），再做字符串处理，最后统一 UTF-8 回传。
`&cs=` 也从「文档说会解、实际没解」变成**真会解**。锁 5 条（`packages/core/src/__tests__/charset.test.ts`）。

**② 影视聚合：把 `alternatives` 提升为可点选集**
`#438` 已把 `vod_play_url`（`集名$直链#…`）拆成候选（`media.url`=第1集、`alternatives`=第2…N集），但前端只当**兜底播放链**。
修：`ReaderOverlay.openSniffPlayer` 在**单章会话**（`chapters.length ≤ 1` ∧ 备选与主候选**同 origin**）时，
把备选提升为可点选集（第1集…第N集）。判据刻意排除多章会话 ⇒ AGE「当前 tab 多集」、书源类「目录即选集」**一行未改**。
用户 ASK「为什么有时多集、有时单集」：多集=**LIVE 观察桥**（DOM 里真有集元素/媒体元素）；单集=**静态快照**
（页面把集列表放在 JS 里，DOM 上没有 URL 属性 —— MacCMS 播放页的集按钮只有 `data-index`）。

**③ 91吃瓜封面（用户本次授权改源）**
封面由页内 JS 设置（`loadBannerDirect('https://pic.hdhwqx.cn/…')`），`.blog-background` **没有 style** ⇒ 原
`ruleImage = .blog-background@style##url(…)##$1` 恒空。改源（`data/imported-sources.json`，备份 `.bak7`）：
`ruleImage = .post-card script@text##loadBannerDirect[\s\S]*?(['"])(https?:[^'"]+)\1[\s\S]*##$2` —— 真站实测取出封面 URL ✓。
踩坑：模式里出现 `\(`、`'…'` 会让 `##` 的边界扫描器（`splitClean` 的括号/引号感知）误判 ⇒ 改用 `(['"])…\1` 形态。

**④ 撤销 `html.` 非标准前缀（用户拍板）**
`html.//blockquote/…` 不是规则模式（上游 jsoup 简写只有 children/class/tag/id/text）⇒ 撤销 `#438` 加的别名兼容（`detectMode` 复原）。
带标签的正文须走 **CSS `@html`**（实测 `.post-content@html` 出 14489 字含标签）。
另答两点：`//…@html` **不是**上游写法（语料 0 例），本仓 XPath 后端会 `XPathException: Unparsed tokens: @ html`；
「正文不带标签」**不是净化** —— XPath 列表型默认只取**文本**（`getResultLast` 的 `text` 语义）。

## 基线（第五十批后）

core **706**（+5：`#439` 字符集）· engine-rss **119** · apps/server **126** · apps/web **485** · facade 76 ·
engine-legado 236 · engine-maccms 40。`tsc`/`vue-tsc` 零错误。
改 core/engine-rss/server/web + **源侧一处（`imported-sources.json`，备份 `.bak7`）** ⇒ **已重打 web dist + server bundle + prepare-dist，需重启 3000**。

## 第五十一批（`#440`，用户复测三条 + 一条授权）

**① 影视聚合「第一集播放失败：播放列表取不到：HTTP 404」（其余集正常）**
真机实测 4 家 MacCMS API（subocj / guangsuapi / hhzyapi / hongniuzy2）后看清形态：
`vod_play_url = 线路1集列表$$$线路2集列表` —— 线路 1 的每集是**播放页**（`https://play.x/play/xxxx`，**无扩展名**），
线路 2 才是 `.m3u8`（`…/play/xxxx/index.m3u8`）；`$$$` 是**线路分隔符且不含 `#`**。`#438` 只排除 `#` 与反引号 ⇒
第一个 `https://`（第 1 集）一路吃到 `$$$第1集$` 再吞进线路 2 的 `https://…/index.m3u8` ⇒ 候选[0] 是坏地址 ⇒
经 `/api/proxy` 请求必 **404**；第 2 集起在第一个 `#` 之后 ⇒ 地址干净 ⇒ 能播（**用户症状逐字复现**）。
修：裸扫**同时止步于 `$`** ⇒ 四家实测候选都变成干净的 `…/index.m3u8`（第 1 集 `https://play.xluuss.com/play/bo2vZ2za/index.m3u8`）。
锁 1 条（`packages/core/src/__tests__/media-extract.test.ts` 的 `#440`）。

**② 启动页「点其它链接」不再一律开内置浏览器（产品口径纠正）**
用户：「目前的跳转只是原样打开了链接，**没有使用任何源规则做的界面优化**，源规则对页面做的各种布局优化就没有意义了。」
要「像书籍那样页内打开 / 或用阅读页打开」。⚠️ **页内打开做不到**：启动页是**不透明 origin 的沙箱 iframe**
（`srcdoc` + `sandbox` 无 `allow-same-origin`）⇒ 自己导航异站会**没 Cookie、无同源**；「书籍能页内打开」是
**作者自己的 JS** 在页内自绘（那条路不经过我们）。改**分流**：**同站**（当前源站点，去 `www.` 后比较且互为子域也算）
⇒ `reader.readFirstDirect`（与启动页 `java.open('rss')`、卡片点文章**同一条通路** ⇒ `ruleContent`/`style`/净化全生效）；
**异站**（网址导航 / 源仓库 / 更新页）⇒ 保留应用内浏览器（源规则对别站无意义，且「导入书源」按钮必须内置可点）。

**③ 选集列表「滚动条向上跳动、第 1 集被筛选框遮住」**
真因：`scrollListToCurrent()` 用 `cur.offsetTop` 定位，而 `.pl-list-body` 是 `position: static` ⇒ `offsetParent`
跳到外层 `.pl-list`（`position:absolute`）⇒ offsetTop 多算「标题行 + 筛选行」≈80px ⇒ 每次定位**向上多滚 ~80px**。
修：`.pl-list-body { position: relative }`（自己当定位祖先 ⇒ offsetTop 与 scrollTop 同坐标系）。

**④ 91吃瓜正文规则（用户授权改源 + 指定形态）**
用户给出结构 `div#post > article > div.post-content`，要「两个 `<blockquote>` 之间所有同级元素的**完整 HTML**」，用 `<js></js>`。
改源（`data/imported-sources.json`，备份 `.bak8`）：`<js>` 内 `org.jsoup.Jsoup.parse(result).select('#post article .post-content > *')`
遍历直接子元素、跳过两个 blockquote、收集其间元素的 `outerHtml()`。真站实测 **5233 字**、含 `<p>/<img>/<table>` 全标签
（对照 `.post-content@html` = 14457 字但含顶部/底部广告块）。注：`>` 子代选择器**整串**写在本仓 CSS 后端可用（以 `>` 开头不可）。

## 基线（第五十一批后）

core **707**（+1：`#440` 多线路候选）· engine-rss 119 · apps/server 126 · apps/web **485** · facade 76 ·
engine-legado 236 · engine-maccms 40。`tsc`/`vue-tsc` 零错误。
改 core/web + **源侧两处（`.bak7` / `.bak8`）** ⇒ **已重打 web dist + server bundle + prepare-dist，需重启 3000**。

## 第五十二批（`#441`，用户复测四条 + 一条 ASK）

**① 影视详情页「总集数」把两条线路累加**（用户图：「追天」各 185 集 ⇒ 头部显示 **370 集**；线路 chip 与筛选框占位却是 185）
真因：`VDetailOverlay` 的两处「总集数」（头部 `.vd-kind`、选集区 `sub`）都写 `episodes.length`
（= `detail.chapters.length`，**全部线路之和**），而线路 chip / 筛选框占位用的是**当前线路**（`curLine.episodes.length`）
⇒ 同一屏里两个数字。用户还指出**各线路集数可以不同**（a 线 7 集、b 线更新快 8 集）⇒ 累加值不是任何线路的集数。
修：两处改用 `curLine?.episodes.length`（选集网格本就按当前线路渲染，未动）。

**② RSS「影视聚合」嗅探集数与页面不符**（页面 12 集 / 嗅探 11 集；另一条 **12 集只嗅到 2 集**）
「只嗅 2 集」是真 bug：`#439` 的选集提升判据写的是「**单章会话**（`chapters.length ≤ 1`）」，而该会话详情给了 **2 章**
⇒ 判据为假 ⇒ 没走提升分支 ⇒ 选集 = 那 2 章。修：判据换成 **`r.rssArticle`**（会话是 RSS/WebView 型正文）——
与有几章无关；**书源类「目录即选集」仍为假**（`rssArticle` 只有 `readFirstDirect` / `openWeb` 才置位）；
AGE 那条路走 LIVE 桥（前端优先级更高）且章级 media 无同源备选 ⇒ 同样不受影响。
「11 vs 12」则属**线路集数差异**（真机实测 4 家 MacCMS API：我们的候选数 == 该源 `*m3u8` 线路的集数），不是漏嗅。

**③ 91视频封面未加载 / 正文图片未加载**（用户：`src=data:image/jpeg;base64,/...`）
该源 `coverDecodeJs = java.createSymmetricCrypto('AES/ECB/NoPadding','Jui7X#cdleN^3eZb').decrypt(result.readAllBytes())`；
密文是**内联** data URL ⇒ 走不到 `/api/proxy`（它只认 http）⇒ 浏览器直连渲染密文 = 裂图。三层修：
① **服务端** `/api/proxy` 新增 `data:image/…` 分支：base64 → 字节 → 复用 `hub.decodeImage`（**同一条解密实现**）
→ 魔数纠型 → 回图；源无规则 ⇒ 原样回传（等价于原来直连渲染，零行为变化）。
② **`imgSrc`**：`data:image` **带 `sourceId`** 时走代理（主题壁纸/本地书插图没有源上下文 ⇒ 不吃这一跳）。
③ **壳层 RES 桥**：`data:image` 带 `SID` ⇒ 改写成 `/api/proxy?u=…&sid=…`（**体积上限 200KB** —— 整串进查询串，
超长会被中间层拒；封面/插图远小于此）。锁：web +5（`imgSrc` 3 + 桥 2，其中一条是**旧锁的口径变更**：
原来断言 `data:` 一律不动）。

**ASK：嗅探的切入点 / 应否优先对「处理过的正文」嗅探**
答：本仓**两条通路并用**，且用户的理解正是第一条 ——
① **静态快照**：引擎 `mediaFromRaw` 跑在**源规则处理后的正文 HTML** 上（`ruleContent`/`ruleDescription`
模板已把 `vod_play_url` 填好的那份，即「筛选/处理过的页面数据」）⇒ 产出 `media.url + alternatives`
（`#438`/`#440` 拆的就是它）；
② **LIVE 观察桥**：沙箱 iframe 内**运行时 DOM**（站点脚本动态挂载的 `<video>`/集元素）⇒ 产出 `liveSniff`。
前端优先级：**LIVE（实时）> NAV 快照 > 章级 media**。所以「优先处理过的正文」已成立；
集数之差来自两种世界的**粒度不同**（静态只有「像媒体」的地址；运行时能看到站点渲染的全部集元素但拿不到 URL）。

## 基线（第五十二批后）

core 707 · engine-rss 119 · apps/server **126**（`login-window.test.ts` 真 Chromium 抖动例，单跑必过）·
apps/web **490**（+5：`#441`）· facade 76 · engine-legado 236 · engine-maccms 40。`tsc`/`vue-tsc` 零错误。
改 server/web ⇒ **已重打 web dist + server bundle + prepare-dist，需重启 3000**（源侧本轮无改动）。

## 第五十三批（`#442`，用户：`#441` ①② 结案；91 系列图片仍未加载）

**正文图片一直显示灰色水印占位图 —— 真因（真站取证）**
抓 91 系列文章页（`2.bsjtdrxk.cc/archives/…`）后看清形态：正文图片是
`<img src="/usr/plugins/tbxw/zw.png" data-xuid="1" data-xkrkllgl="https://pic.hdhwqx.cn/upload_01/xiao/…jpeg">`
—— 真图在**防爬随机命名**的 `data-*` 里，`src` 只是占位图（实测 `zw.png` 本身就是一张 JPEG 占位图
⇒ **用户截图里那块灰底水印就是它**）。我们的 RES 桥只改写 `src` + 已知 4 个懒加载名
（`data-original`/`data-src`/`data-lazy`/`data-echo`）⇒ **真图从不被加载**。
修（**判据代替名单**——那个名字会换，写死必然漂移）：`<img>` 上**未知的** `data-*`、值 `http(s)` 且像图片
（扩展名或 `/upload`）⇒ ① 该属性写回代理；② `src` 是**占位/相对**时**把真图提升为 `src`**
（不依赖站点那段混淆 JS 是否跑得起来）。⚠️ 已知懒加载名**不动 src**（24 系列靠站点 lazyload 自己换，
改 src 会让它认不出占位 —— `#345` 的教训）。锁 web +3（含两条对偶）。

**同一批查清的第二半：真图在 CDN 上是密文**
实测 `pic.hdhwqx.cn/…jpeg`：**200 / 60800B / `binary/octet-stream` / 头 16 字节非任何图片魔数 /
长度 %16==0 / 两张不同图首块字节完全相同 ⇒ AES-ECB 密文**。站点用 `zzz.js` 里一段**混淆过**的
`decryptImage()`（`CryptoJS.AES` + 由 `_` 串 `String.fromCharCode(parseInt(...))` 拼出的 key/iv）在客户端
解密后写成 `data:image/<ext>;base64,…` 再设回 `src`（这就是上一轮用户看到的 `data:image/jpeg;base64,/...`）。
⇒ **源侧必须有解密规则**：RSS 只有 `coverDecodeJs` 一条通路（`engine-rss/src/engine.ts:1079` 明写
「上游 RSS 源只有封面一条解密通路」且**无视 isCover** ⇒ 有规则时**封面与正文图都会解**）。
91视频**已有**（AES/ECB/NoPadding + `Jui7X#cdleN^3eZb`）；**91吃瓜没有** ⇒ 缺的就是它。
本轮未能取到 91 系列的 key：它藏在**带自校验旋转**的混淆表里（我按 `arr[i-0x16d]` 直取得到的是错值，
因为站点先跑 `while(!![]){…push(shift())…}` 旋转到校验通过）。⇒ 留账 **`#443`**（把旋转解出来 + 试解一张真图，
即可照 91视频 的模板写进源 `coverDecodeJs`）。

## 基线（第五十三批后）

core 707 · engine-rss 119 · apps/server 126 · apps/web **493**（+3：`#442`）· facade 76 · engine-legado 236 ·
engine-maccms 40。`tsc`/`vue-tsc` 零错误。改 web ⇒ **已重打 web dist + prepare-dist，需重启 3000**。
