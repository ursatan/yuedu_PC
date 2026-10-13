# 2026-10-13（第四十四批）`#432` LOFTER `deviceid` · JSON feed 不回落渲染 · 91视频嗅探 · 阅读页滚动

> 用户本轮三条报障：①RSS LOFTER「书馆 → 广场/偏好推荐」「综合/好粮榜」卡片加载弹
> `SELECTOR_MISS@parse … 列表规则解析为 0 条`（并附内核那句「渲染层回落已尝试（渲染页 196 字）」）；
> ②阅读页滚动坏了（热文文章页**两条滚动条乱跳**；其他正文页鼠标放正文上滚不动）；
> ③RSS 91视频 `cn8.x-91short.com` + 安卓 UA 已能出卡片，但**正文嗅探播放**报
> `networkError`/`manifestParsingError`。

> **本批（第四十四批）四条的原文已折叠进** [done-index §AO](../archive/backlog-done-index.md)**（#432 ①LOFTER deviceid / ②JSON feed 不回落渲染 / ③91视频嗅探 / ④阅读页滚动；含 #431 更正）。**


> **第四十五批（#433）原文已折叠进** [done-index §AP](../archive/backlog-done-index.md)**（HTML 正文改 iframe 定高自滚 · 滚轮桥加固 · 「推荐订阅」需登录 · 启动页搜索被作者注释）。**

## 第四十六批（`#434`）用户五条

### ① 发现页**列表布局**：按钮浮到封面底部

用户口径：列表布局的「打开」／「详情·阅读/播放」**也应浮现到封面底部**（多按钮**上下排**：上「详情」、
下「阅读/播放」）；列表封面只有 84×126 ⇒ **鼠标移入整张卡片**即浮现（移入封面太难点中）；
**多列/横屏保持「移入封面才浮现」**。

- 列表卡片 `CoverImage` 外包一层 `.cover-wrap`（定位上下文 + 裁圆角），复用同一套 `.cover-actions`：
  `flex-direction:column`、内边距 8→6/间距 6→4、`.cover-btn{flex:0 0 auto}`；RSS 单按钮（`solo`）
  `align-items:center` + 内边距收到 10px（否则 18px 内边距把按钮挤出 84px 封面）。
- 触发面 = **整张卡片**（`.item-card:hover .cover-actions`）；多列/横屏那行 `.pcard:hover` **一行未动**。
- 顺带把列表按钮文案对齐多列视图（`kind==='video'` ⇒ 「播放」，原先恒「阅读」）。

### ② RSS 卡片描述漏 HTML/注释

用户：卡片把 `<p>`、`<!-- 关闭阅读新版的放大功能… -->` 这类**源注释**直接显示在描述里。

- 根因：`engine-rss` 的卡片 `summary` **直接取 `description` 原文**；而 `engine-legado` 列表项早有
  `summary: formatIntro(...)`（Legado `BookList.kt` 的 `HtmlFormatter.formatIntro`）⇒ 两边口径不一致。
- 修：`articleToItem` 的 `summary` 走 core `formatIntro`（剥标签 + **去 HTML 注释** + 实体解码 +
  块级标签还原换行）。**只净化卡片字段**：`payload.description` 仍保原 HTML（正文 `content()` 要用它）。
- 锁：engine-rss 116/116（新增「剥标签+去注释 ⇒ `简介一\n第二段`」与「payload 原样」两条）。

### ③ 入架即本地化详情/目录 —— 现状 + 缺口

**先如实回答「现在怎么缓存」**：详情/目录本地化在 **IndexedDB `yuedu-offline/books`**（`putBookMeta`）、
正文在 `yuedu-offline/chapters`；`openShelfBook`/`loadDetail` **本地命中即不联网**（`force` 才重拉并回写）；
20 章向后预取**早已实现**（`prefetchWindow` + `localStorage:yuedu-precache-count`，默认 20，设置→阅读设置；
只对书架内书籍生效、真实抓过一章后触发）。

**缺口**（正是用户实测的形态：图 3「详情加载失败：`NETWORK@request` 连接超时 + 目录 0 章」）：
旧 `localizeNow` **只在「内存里已有目录」时才落盘** ⇒ 从卡片加入 / 详情加载失败时加入的书**永远没有本地目录**，
之后每次从书架打开都得重新联网。修：改为 `localizeBook`（①内存有 ⇒ 零网络落盘；②本地有 ⇒ 幂等跳过；
③**都没有 ⇒ 主动拉一次**再落盘），`toggleShelf`/`addToShelf` 入架即调；落盘后若正好在读这本书 ⇒ 立刻触发预取窗口。

### ④ RSS 封面解密（**方案 A**）

91视频封面是**密文**：`image` 是完整绝对 URL、`/api/proxy` 回 200，但 magic `b5fe2522…` ≠ JPEG
（站点用 `PicWorker.js` 客户端 AES 解：key `Jui7X#cdleN^3eZb`）。而 **`decodeImage` 只有 engine-legado 有** ⇒
`hub.decodeImage` 对 RSS 恒 `null` ⇒ 代理原样回传密文 ⇒ `<img>` 解不出。

- `decodeImage` 移植到 **engine-rss**：`coverDecodeJs` 为空 ⇒ 原图；否则 `AnalyzeRule.runJs(js, {result, src})`，
  `result` 用 **`asImageStreamResult`**（InputStream 语义，源脚本用 `result.readAllBytes()`）；
  非字节/抛错 ⇒ `null`（回原图）并 `warnOnce` 留痕（**不许静默**）。
- 上游字段 **`coverDecodeJs`** 补进 `RssSourceRule` + `compileRssSource`（源侧工坊 RSS「基本」页**早有该输入框**）。
- 锁 +2：恒等规则（`result.readAllBytes()`）返回原字节；未声明/抛错/返回字符串 ⇒ `null`。
- **源侧待贴的规则**（真机端到端验过：`RssEngine.decodeImage` + 91视频**真封面密文**
  ⇒ 解出 `GIF89a`，204352B；密文是 **raw 二进制**（长度 16 的倍数）、**不是** base64 文本）：

  ```js
  java.createSymmetricCrypto('AES/ECB/NoPadding','Jui7X#cdleN^3eZb').decrypt(result.readAllBytes())
  ```

  贴到「源管理 → 编辑源 → RSS『基本』页 → **封面解密 JS (coverDecodeJs)**」。（按项目约定，
  源文件由用户自行落盘；`.tmp-432/probe-434-decrypt.mjs` / `probe-434-rule.mts` 是验证脚本。）

### ⑤ 91视频「播放器全黑」= **非沙箱问题**（真机查证）

CDP 直读真 Chromium（`.tmp-432/probe-434-cdp.mjs`）：把站点播放器页按**本仓同款结构**嵌进去
（`sandbox="allow-scripts allow-forms allow-popups"` + `referrerpolicy="no-referrer"` 的 srcdoc → 嵌套 iframe
→ `t2player.html?url=…m3u8`）⇒ **正常起播**（`Hls.isSupported()=true`、`readyState=4`、`currentTime` 前进、
`error=null`/MSE）。

排除：①不给 `allow-same-origin` **不影响**（沙箱里 MSE 可用）；②`no-referrer` **不影响**（带/不带 Referer
字节相同）；③CORS/防盗链 **无碍**（m3u8/key/分片全 `ACAO:*`；key 是根相对 `/keys/…`，经 `/api/proxy`
由 `rewriteHlsPlaylist` 补成绝对地址）。另：该页**必须被 iframe 内嵌**（顶层直开 302 → `qzone.qq.com/404.html`）。
⇒ **不是本仓沙箱所致**；页面自播不通时走**嗅探**（`#432` 已修好包裹直链解包）。详见 done-index **§AQ⑤**。

## 基线（第四十六批后）

core **698** · engine-rss **116**（+3）· apps/server **121** · apps/web **477** · facade 76 ·
engine-legado 236 · engine-maccms 40。`tsc`/`vue-tsc` 零错误、`check:docs` 无超标。
改 engine-rss/web ⇒ **已重打 bundle + web dist + portable.exe，需重启 3000**。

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