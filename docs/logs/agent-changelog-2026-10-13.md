# 2026-10-13（第四十四批）`#432` LOFTER `deviceid` · JSON feed 不回落渲染 · 91视频嗅探 · 阅读页滚动

> 用户本轮三条报障：①RSS LOFTER「书馆 → 广场/偏好推荐」「综合/好粮榜」卡片加载弹
> `SELECTOR_MISS@parse … 列表规则解析为 0 条`（并附内核那句「渲染层回落已尝试（渲染页 196 字）」）；
> ②阅读页滚动坏了（热文文章页**两条滚动条乱跳**；其他正文页鼠标放正文上滚不动）；
> ③RSS 91视频 `cn8.x-91short.com` + 安卓 UA 已能出卡片，但**正文嗅探播放**报
> `networkError`/`manifestParsingError`。

> **本批（第四十四批）四条的原文已折叠进** [done-index §AO](../archive/backlog-done-index.md)**（#432 ①LOFTER deviceid / ②JSON feed 不回落渲染 / ③91视频嗅探 / ④阅读页滚动；含 #431 更正）。**


## 第四十五批（`#433`）用户复测后的二次修复

### ① 源侧 `deviceid` 补丁**已按用户授权落盘**

`node .tmp-432/patch-lofter-deviceid.mjs data/sources/book-482/https___www.lofter.com.json --write`
⇒ 7/7 命中（`startJs` 6 处 + `sortUrl` 1 处），备份 `…json.bak7`。（另实测启动页「搜索」用的
`newsearch/post.json` / `newsearch/v2/all.json` 也**同样缺 `deviceid`**（0→20 条）——
但该源的启动页搜索按钮**已被作者注释掉**，见下。）

### ② 热文文章页「一直跳顶 / 内侧滚动条时隐时现 / 无法滚动」⇒ **HTML 正文 iframe 改定高自滚**

- **真因**：不透明 origin 的 iframe 里 **`vh`/`dvh` 就是 iframe 自己的高度**，而该源正文 CSS
  大量用它（实测 `style` 字段里：`min-height:60vh`、`max-height:85vh/85dvh/100%`、
  `.cpop{max-height:90vh}`、`.cpop-list{overflow-y:auto}`、`.cb{max-height:100%;overflow-y:auto}`）。
  旧机制「内容页报 `scrollHeight` ⇒ 父页设 iframe 高」与之**互为因果**：高度变 ⇒ 60vh 变 ⇒
  `scrollHeight` 变 ⇒ 高度再变 ⇒ 父页 `scrollTop` 被反复钳位（跳顶）+ 那些 `overflow:auto`
  区块随高度出现/消失滚动条（时隐时现）+ 滚轮落在哪一层不稳定（滚不动）。
- **处置**：**iframe 定高 = 正文格可见高、由它自己滚**（与浏览器同构）：
  · 模板去掉 `:style="{height: htmlFrameH+'px'}"`，`.se-body` 加 `se-html` 类；
  · CSS `.se-body.se-html{overflow:hidden;display:flex;flex-direction:column}` +
    `> .rd-html{flex:1;min-height:0;display:flex;flex-direction:column}` + `.rd-html-frame{flex:1;min-height:0}`
    （正文标题与页内导航条保持自然高度，只有 iframe 吃剩余空间）；
  · **删掉 `htmlFrameH` 与高度回报 `REPORT`**（唯一消费方就是阅读器；不留死代码）。
- **滚轮桥同步加固**（否则新形态下正文反而滚不动）：
  · 先判 **本文档视口**（`document.scrollingElement`，**不看 `overflowY`** —— Chrome 里计算值是
    `visible` 但视口确实在滚）能不能滚，能滚就**不转发**；
  · 再走「目标链上的内层滚动容器」；
  · `clientHeight<=0` 的「假滚动条」不算可滚祖先（LOFTER 正文里有这种 0 高遮罩）。

### ③ 「推荐订阅」弹「暂无推荐合集」= **需要登录**（非缺陷）

`loadSubscrCols()` 打的是 `GET /newapi/subscribeCollection/list.json?offset=0&limit=15`，
实测（带不带头都一样）返回 **`{"msg":"需要先登录哦～(°ー°〃)","code":401}`** ⇒ `guessLikeList` 空
⇒ 源码里 `Host.toast('暂无推荐合集')`。源自带说明也写了「未登录也能浏览，但部分**个性化内容**无法显示」。
⇒ 需在「登录界面 → 添加令牌」保存 `lofter-phone-login-auth`。（可选源侧改进：空列表时改报
接口返回的 `msg`，但那要改源。）

### ④ 启动页「搜索无反应」= 该源自己把按钮关掉了

该源 `startJs` 里搜索按钮相关三行**全是注释**：
`// const searchBtn = document.getElementById('searchBtn');` … /
`// searchBtn.addEventListener('click', ()=>{ Store.flush(); Host.open('search'); });`，
且 `startHtml` 里 `#searchBtn` 写着 `style="display:none;"` ⇒ 点它本来就不会有反应（作者停用）。
**应用级搜索（源 `searchUrl`）不受影响**：`newsearch/post.json?key=…` 带 `deviceid` 实测 20 条。

## 基线（第四十五批后）

core **698**（+3）· engine-rss **113** · apps/server **121**（+1 `looksLikeHlsBody`）·
apps/web **477**（+8：滚轮桥 8 条）· facade 78 · engine-legado 236 · engine-maccms 40。
`tsc`/`vue-tsc` 零错误、`check:docs` 超标 0。
改 core/engine-rss/server/web ⇒ **已重打 bundle + web dist + portable.exe，需重启 3000**；
源侧（LOFTER `deviceid`）已落盘 ⇒ 同样需重启 3000 才生效。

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