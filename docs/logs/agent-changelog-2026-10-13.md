# 2026-10-13（第四十四批）`#432` LOFTER `deviceid` · JSON feed 不回落渲染 · 91视频嗅探 · 阅读页滚动

> 用户本轮三条报障：①RSS LOFTER「书馆 → 广场/偏好推荐」「综合/好粮榜」卡片加载弹
> `SELECTOR_MISS@parse … 列表规则解析为 0 条`（并附内核那句「渲染层回落已尝试（渲染页 196 字）」）；
> ②阅读页滚动坏了（热文文章页**两条滚动条乱跳**；其他正文页鼠标放正文上滚不动）；
> ③RSS 91视频 `cn8.x-91short.com` + 安卓 UA 已能出卡片，但**正文嗅探播放**报
> `networkError`/`manifestParsingError`。

> **本批（第四十四批）四条的原文已折叠进** [done-index §AO](../archive/backlog-done-index.md)**（#432 ①LOFTER deviceid / ②JSON feed 不回落渲染 / ③91视频嗅探 / ④阅读页滚动；含 #431 更正）。**


> **第四十五批（#433）原文已折叠进** [done-index §AP](../archive/backlog-done-index.md)**（HTML 正文改 iframe 定高自滚 · 滚轮桥加固 · 「推荐订阅」需登录 · 启动页搜索被作者注释）。**

> **第四十六批（#434）原文已折叠进** [done-index §AQ](../archive/backlog-done-index.md)**（列表卡片按钮 · 描述净化 · 入架即缓存 · RSS 封面解密 · 91视频全黑=非沙箱）。**

## 第四十七批（`#435`）用户四条（含上批的两处纠正）

### ① 列表布局「按钮被撑离开封面」

上批给列表卡片包的 `.cover-wrap` **被 flex 拉伸到了整张卡片的高度**：`.item-card` 是 flex 行、
默认 `align-items: stretch`，卡片越高（简介越长）`bottom:0` 的浮层越往下掉 ⇒ 用户看到
「内容卡片变大时，按钮被撑离封面」。修：`.item-card .cover-wrap { align-self: flex-start }`
（高度回到内容 = 封面 126px）。多列/横屏那套 `.poster-wrap`（自己就是定位容器）本来就没这问题。

### ② 列表卡片暴露非简介信息（CSS / `</p>`）—— 两处根因

用户图 3 是「影视聚合(资源站)」，卡片上直接显示 `*{margin:0;padding:0;box-sizing:border-box;}` 与 `</p>`。

1. **`subtitle` 没净化**：上批只把 `summary` 过了 `formatIntro`，而该源 `rulePubDate` 尾部直接
   拼 `{{$.vod_content}}`（= **整页简介 HTML**）⇒ 卡片第二行漏出整篇 HTML。修：`summary`/`subtitle`
   统一走 `cleanCardText`（`detail()` 里那条 `summary: a.pubDate` 同改）；`payload.description/pubDate`
   **仍保原 HTML**（正文 `content()` 与目录 `tag` 要用）。
2. **`formatText` 只删标签不删块内容**：core `formatText` 是**逐字对齐上游**的移植，而上游
   `HtmlFormatter.kt` 的正则表**没有** style/script 块内容那两条 ⇒ CSS 源码当正文显示（上游同样脏）。
   修：在 `WRAP_HTML_RE` **之前**插 `STYLE_BLOCK_RE`/`SCRIPT_BLOCK_RE` **整段删掉块内容**。
   ★ **刻意偏离上游**，理由写在常量注释里（卡片/简介是给人看的短文本；引擎侧 `parser/html-text.ts`
   的 `stripTags` 早就这么做，两处口径现在一致）。

### ③ `/api/proxy`：非图片响应不再跑封面解密

用户日志：`[rss] 封面解密失败 … src=https://ha2…/t2player.html?url=…m3u8 |
error:1C80006B:Provider routines::wrong final block length`。根因：**播放器页 URL 也经代理取**
（响应 `text/html`），旧守卫只排除 `audio|video` ⇒ 整页 HTML 被当密文喂给 `coverDecodeJs`。
修：守卫扩成「明确是文本/标记/媒体流（`text/*`、`json`、`xml`、`javascript`、`xhtml`、`mpegurl`）
一律跳过」。⚠️ **不能**改成 `/^image\//` 白名单：不少源封面是 `application/octet-stream`
（见 `apps/web/src/utils/img.ts` 头注），白名单会把它们的解密整块关掉。

### ④ 91视频「播放器全黑」—— 真根因（**上一批我判「非沙箱」只是排除了一半**）

上一批用 CDP 证明沙箱/MSE/referrer 都不是原因 —— 但那组复现里 iframe 的 `src` 是**上游直连**。
本仓真实路径是**经代理**：正文里的 `<iframe src>` 被壳层资源桥换成 `/api/proxy?u=…`（`#363` 为
AGE 那个「按 Referer 分流」的解析站加的）⇒ **站点播放器页的文档 URL 变成了我们的代理地址**，
而该页的两个假设同时被破坏：

- `<script src="hls7.min.js">` / `<link href="./plyr2.css?1.0.2">` 是**相对路径** ⇒ 解析到本服务
  （`/api/hls7.min.js` 404）⇒ `Hls` undefined ⇒ 页面那句 `if (Hls.isSupported())` 抛错
  ⇒ **video 永远没有源 = 黑屏**；
- 页内 `var rawSource = getQueryVariable("url")` 读的是 `window.location.search`
  （= 我们的 `?u=<编码整串>`）⇒ 取不到 `url=` ⇒ 即使 hls.js 加载成功也拿不到播放地址。

**修法**（新增 `apps/server/src/proxy-doc.ts`，代理回传 **HTML 文档**时注入）：
`<base href="上游URL">` + `history.replaceState(…, location.origin + location.pathname + 上游search)`。

⚠️ **踩到的坑**（已写进注释与锁）：`replaceState` 的第三个参数按**文档的 base URL** 解析，
而 `<base>` 刚被我们指到上游 ⇒ 写成相对路径会变成 `https://上游/api/proxy…` ⇒ **跨源**
⇒ `SecurityError: … cannot be created in a document with origin …` 被 `try{}catch` 静默吞掉，
症状与「没注入」完全一样（探针里 `search` 还是 `?u=…`）。改用绝对的同源地址后立刻生效。

**真机双组对照**（`.tmp-432/probe-435-base.mjs`，同一真播放器页、同一页两个 iframe）：

| 组 | `typeof Hls` | `document.baseURI` | `location.search` | `<video>` |
|---|---|---|---|---|
| 未修（原样回传） | `undefined` | 代理地址 | `?u=https%3A…` | `readyState 0`（黑屏） |
| 已修（注入两道） | `function` | 上游 URL | `?url=https://…WeNysCBVtCY.m3u8` | **`readyState 4`、`currentTime 16.2s`** |

### ⑤ 书架同名书 = **上游既定行为**（查证，未改代码）

**本项目**：identity = `itemKey(sourceId, payload)`（`reader.ts:265`）= `sourceId\0(bookUrl|vod:id|url|payload)`，
即 Legado `Book.bookUrl` 主键的等价物 ⇒ 同名**不同源**就是两行（代码注释里记着「早期用书名当键 ⇒
同名书互相覆盖进度与续读定位」的教训）。
**上游 Legado**：`Book.kt:41-43` `@PrimaryKey bookUrl`、`equals/hashCode` 均只认 `bookUrl`
（`:134/:140`）、`Book.save()` 用 `has(bookUrl)` 决定 insert/update（`:467-473`）⇒ **同名不同源两行是上游语义**。
上游唯一多出的一步：`BookInfoViewModel.addToBookshelf:545` 用 `dao.getBook(name, author)`
（`BookDao.kt:125`）把**同名同作者**已有书的 `durChapterIndex/durChapterPos/durChapterTitle`
**搬过来**（进度继承，仍插新行）—— 本仓**没有**这条。用户的实际痛点是「第一次加载详情/目录失败
（才去跨源搜索重加）」，那是 `#434` 已修的那条。

## 基线（第四十七批后）

core **700**（+2）· engine-rss **117**（+1）· apps/server **126**（+5 `proxy-doc`）· apps/web **477** ·
facade 76 · engine-legado 236 · engine-maccms 40。`tsc`/`vue-tsc` 零错误、`check:docs` 无超标。
改 core/engine-rss/server/web ⇒ **已重打 bundle + web dist + portable.exe，需重启 3000**。

## 第四十八批（`#436` + `#437`）千白羽论坛：启动页四条 + 进度继承

用户四条报障**都落在同一个源的启动页**。该源是作者自写的「迷你 App」：
`startHtml` 4.3KB + **`startJs` 247KB** + `startStyle` 34KB —— 论坛门户 + 全站搜索 + 小说站
（列表/详情/目录/正文/书架）+ 网址导航 + 外观配置，全在**沙箱 iframe** 里用 `java.ajax` 自取数据自渲染。

### `#436` 同名同作者继承进度（用户点名）

对齐上游 `BookInfoViewModel.addToBookshelf:545` → `BookDao.kt:125` 的 `getBook(name, author)`：
新建书架行时，若已有**同名同作者**的书，把 `durChapterIndex/durChapterPos/durChapterTitle` 搬过来
（**仍插新行** —— 主键是 `bookUrl`）。本仓新增 `inheritProgressByNameAuthor()`，在
`toggleShelf`/`addToShelf` 的新建行分支调用。⚠️ **只在目标行还没有进度时**继承（本仓有上游没有的
「观影历史行转正」，那种行自带进度）；真正起作用的是 `resolveProgressIdx` 的 `lastIdx` 兜底与 UI
的 `title`（`lastChapter.payload` 源相关，换源对不上）。

### `#437` ① 帖子/链接「点击无响应」⇒ 外链改走**应用内浏览器**

作者 `x8Open()` 就三步：`java.startBrowser(url,title)` → `java.openUrl(u)` → `toast('无法打开链接')`，
其注释还写死了设计意图：「所有外链一律走**内置浏览器** … 绝对禁止回退到 `window.open` / `location.href`」。
宿主原来两个都调 `window.open` —— 而动作是经 `postMessage` 回传的，**用户手势已经丢了** ⇒
Chromium 弹窗拦截静默吃掉 ⇒ 用户看到「点了没反应」。
修：DiscoverView 挂 `InAppBrowser`（与登录页/POST 半边同一个组件），`openUrl|startBrowser` 都开它。

### `#437` ② 小说站详情/目录/正文**乱码** ⇒ 代理的 charset 透传缺陷

真因（**影响面远大于此源**）：`/api/proxy` 回传的 body 是 core http **已经解码**的 JS 串
（`net/index.ts:550-569`：① 上游 `Content-Type` charset → ② `<meta charset>` 嗅探 → ③ UTF-8），
再按 UTF-8 编码成字节；但 `content-type` 头**原样透传了上游的 `charset=gb2312`**
⇒ 客户端（沙箱页 `java.ajax`/`fetch`，以及任何被代理的 iframe 文档）把 **UTF-8 字节按 GBK 解**。
实测：UTF-8 的「千白羽的小说站」按 GBK 解 = 「鍗冪櫧缇界殑灏忚」。
修：**文本类响应**（html/xml/json/js/plain）的 `content-type` 统一改写为 `charset=utf-8`；
图片、`application/vnd.apple.mpegurl`、二进制一律不动。

### `#437` ③ 启动页书架「重开源就空」⇒ 存储持久化

作者自己的注释就是答案：「`java.put` 仅随书源导出用，**`localStorage` 才是跨重进真正持久的层**」。
而沙箱 iframe 是**不透明 origin** ⇒ 真 `localStorage` 一读就抛 ⇒ 垫片只能给**内存态** ⇒ 重开源清空。
修：存储垫片支持**按源快照 + 回写**：
`buildStorageShim({snapshot,key})` —— 宿主把上次快照同步灌入（首屏就要渲染书架，必须同步可读），
写入侧防抖 400ms `postMessage({yueduStartStorage})` 回传，DiscoverView 按 `yuedu.startpage.v1.<sid>`
落盘；并暴露 `window.__yueduKV` 让 `java.put/get`、`source.get/put`、`localStorage` 走**同一份**存储
（不分裂）。⚠️ `flush/touch` 定义在 IIFE **末尾**（函数声明提升）—— 否则垫片里会先出现 `postMessage`，
把「垫片先于导航桥」那条回归锁的锚点顶掉（实测踩过）。

### `#437` ④ 启动页 `java.ajax` 的能力缺口（作者两条兜底全失效）

作者代码依赖 Legado 的 AnalyzeUrl 三件事，垫片都没有：
① `,{"charset":"gbk"}`（其 `x8Gbk` 注释：「显式 charset 让 legado 网络栈解码」）；
② `,{"type":"hex"}` + `java.bytesToStr(java.hexDecodeToByteArray(hex),'gbk')`（取原始字节自己解，兜底）；
③ `java.ajax(u, optionsJson)` 的**第 2 参数**（POST/体/头）此前被整个忽略。
修：垫片补 ① ② ③ + `window.ajaxAwait`（作者优先用它）；**服务端** `/api/proxy` 新增
`&cs=`（按指定字符集解 —— 同步 XHR 规范**不允许**设 `responseType`，壳内拿不到原始字节，只能服务端解）
与 `&ty=hex`（回原始字节的 hex 串，对齐 `AnalyzeUrl.kt:461-463`）。

### `#437` ⑤ 导航条尾部被遮挡 ⇒ 横向滚动桥（滚轮 + 拖动）

作者 `.subs`/`.tabs` 是**移动端写法**：`overflow-x:auto` + `::-webkit-scrollbar{display:none}` +
`-webkit-overflow-scrolling:touch` ⇒ 手机手指一划就滚，**桌面既没触摸又没滚动条** ⇒ 后面的分类
（「千百羽官方站/网盘/链接」）永远看不到。两种修法（换行 / 拖动）里选**不改作者布局**的那种：
在既有 `buildWheelBridge`（两个壳共用）里加「滚轮纵向 → 该容器横向」+「按住鼠标拖动」，
判据是**只在该容器确实还能横向滚**时才吃事件、**滚到头自动放行**给纵向/父页；拖动有 4px 阈值，
阈值内不 `preventDefault` ⇒ 分类条里的点击完全不受影响。

## 第四十九批（`#438`，RSS 三个源）

**① 影视聚合嗅探**（播放 `networkError/manifestParsingError` + 选集只 1 条）：`ruleDescription` 是整页 hls.js 播放器，MacCMS 的 `vod_play_url`（`集名$直链#…`）原样填进正文 `<script>`；`collectMediaCandidates` 的裸 URL 扫描只排除空白/引号/尖括号/反斜杠 ⇒ 把**整张列表**当一个 URL 抓走（尾带模板反引号）⇒ hls.js 解析失败 + 选集塌成 1 条。修：裸扫**止步于 `#` 与反引号** ⇒ 每条 `https://` 各自成候选（复现脚本 `.tmp-432/probe-438-ysjh.mts`）。

**② 千白羽论坛启动页「帖子点击无响应」**：`buildHtmlDoc` 对**所有**文档（含启动页）注入捕获阶段导航桥（`preventDefault + stopPropagation` 后 postMessage `{yueduNav}`），而只有 ReaderOverlay/InAppBrowser 消费它 ⇒ **发现页不接**、点帖子被桥吞；作者 `x8TrapInit` 又**故意**排除主体列表 ⇒ 两边都不动。修：DiscoverView 接 `yueduNav`（http ⇒ 应用内浏览器；legado: ⇒ 派发导入）。

**③ 91吃瓜正文空**：`ruleContent = html.//blockquote/…` —— `html.` 前缀本仓从不识别（上游 jsoup 简写只有 children/class/tag/id/text）⇒ 落 CSS 分支恒空（同一条 XPath 去掉 `html.` 即出 1447 字）。修：`detectMode` 把 `html.` + `/` 起头当 **XPath 别名**。

**④ 91吃瓜封面 + `ruleImage` 的 `data:image`**：站点封面由页内 JS 设置，静态 `.blog-background` **没有 style** ⇒ 该源 `ruleImage` 抓不到值（**源侧要改规则**）。`data:image` 本仓 `resolveUrl`/`imgSrc` **早已原样放行**（已加锁）。千白羽②乱码：`#437` 的 charset 改写已在 bundle 里，**待重启 3000 后核实**。

## 基线（第四十九批后）

core **701** · engine-rss **119** · apps/server **126**（`login-window.test.ts` 真 Chromium 抖动例，单跑必过）· apps/web **485** · facade 76 · engine-legado 236 · engine-maccms 40。`tsc`/`vue-tsc` 零错误。改 core/engine-rss/web ⇒ **需重打 web dist + 重启 3000**。
