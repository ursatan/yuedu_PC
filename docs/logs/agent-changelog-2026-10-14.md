# Agent 变更日志 · 2026-10-14

> 接 `agent-changelog-2026-10-13-3.md`（第五十五批起）。★ 口径：只追加，不改历史。

## 第五十五批（`#444`：正文播放器垫片 · 报文来源过滤 · `.json` 一键导入按钮）

用户复测（2026-10-13/14）三条：① 91 吃瓜封面/正文图**正常**（`#443` 结案），但「正文有播放器代码、
正文没有渲染，看不懂视频位置，嗅探能播」；② 千白羽论坛**同一帖子链接**第 1 次点开渲染残缺、
第 2 次才是完整源规则渲染；③ 该页「一键导入」按钮**点了没反应**，点 `.json` 链接则**同时**在阅读页
渲染 + 底下又开了一个内置浏览器（白底白字）。

### ① 正文播放器容器是空盒 —— ★ **垫片已撤销，改判为源侧责任**

**用户拍板（2026-10-14）**：「取消 DPlayer 垫片支持，缺 `player.js` 应由源侧自己去修，我们负责正确解析、
展示源规则内容就可以；类似的应由源规则负责的，**先告知我**，由我判断是否进行引擎侧修正 —— 引擎侧的
问题/缺陷/源规则解析问题才是主要责任；缺的 `player.js` 由源侧获取补充。」
⇒ 本轮**已删除** `buildDPlayerBridge` 与其全部接线（`HtmlShellOpts.fallbackMediaUrl`、`buildDoc` 的
`hasDPlayer`/`needsHls` 分支、`ReaderOverlay` 兜底传参、`tests/html-dplayer.test.ts`），恢复「只解析 +
展示源规则内容」的既有行为；HLS 注入判据回到 `bodyUsesHls && !bodyHasHlsLib`。
**源侧待补**（仅告知，不自行改源）：正文区 `<div class="dplayer" data-config=…>` 需要配套初始化脚本 ——
建议在 `ruleContent` 里一并产出那 4 个 `<script src>`（上游在页面末尾 `/usr/plugins/DPlayer/assets/`）。
（当初的取证与已撤销做法见 git 历史；`data-config` 被解坏的根因另记为 **`#445`**，已修。）

### ②③ 三个宿主共用一个 `window` message 监听 ⇒ 互相串（真因）

`DiscoverView.onStartJavaMessage` / `ReaderOverlay.onHtmlFrameMessage` / `InAppBrowser.onMessage`
**都挂在 `window` 上、都不看 `e.source`** ⇒ 谁家的 iframe 发 `{yueduNav}`，三个宿主**全都处理**：
- **同站链接**（阅读页里的帖子链接）⇒ 发现页又跑一次 `readFirstDirect`（`openDetail` 里的 `reset()`
  把正在读的会话洗掉）⇒ 用户看到的「第 1 次渲染残缺 / 第 2 次才正常」；
- **异站链接**（`.json` 书源）⇒ 发现页走 `webOpen` 打开**内置浏览器** ⇒ 用户看到的「一次点击两处都动」。

修：三个监听器**一律按 `e.source` 过滤**（只认自己那个 iframe 的 `contentWindow`；opaque origin 也能比引用）。
`DiscoverView` 的启动页 iframe 加 `ref="startFrame"`，`ReaderOverlay` 正文 iframe 加 `ref="htmlFrame"`，
`InAppBrowser` 两个 iframe 加 `ref="webFrame"`。

### ③ 一键导入按钮点了没反应

站点的按钮是 **无 href 的 `span`**，地址写在 `title`（`rn()`）/`data-u`（`annImp()`）上，点击时自己
`location.href = 'legado://import/any?src=' + …` —— 在**不透明 origin 的沙箱 iframe** 里未知 scheme 的导航
会被浏览器**直接丢弃**（上游 Legado 靠 WebView 的 `shouldOverrideUrlLoading` 接住，我们没有那一层）；
且 `location.href` 是 `[LegacyUnforgeable]`，**改写不了**。
⇒ 换判据（`buildNavBridge` 的捕获阶段点击监听）：元素（或祖先）带 `data-u`/`title` 且值是 `http(s)` 的
**`.json` URL** ⇒ `preventDefault + stopImmediatePropagation`、**先把站点自己的 `onclick` 掐掉**
（属性型处理器要冒泡到 target 才跑，捕获阶段早于它）、再按我们的通路 `send('legado://import/any?src='+…)`。
判据与站点类名无关（那名字会变）；非 `.json` 的 `title`/`data-u` 不命中（有对偶锁）。
宿主侧落地不变：三个宿主对 `kind==='legado'` 都走 `dispatchSchemeImport` ⇒ `SchemeImportHost` 抓取 →
`detectJsonImportType` → 开导入对话框预览。

锁：web **+3** —— `tests/html-nav.test.ts`（`.json` 导入按钮命中并掐 onclick / `data-u` 形态 / 非 `.json` 不误伤）。

★ 用户复测（2026-10-14）：**千白羽论坛已正常，结案**（单次打开即完整源规则渲染；一键导入/链接单处打开）。
⚠️ **敏感内容的可视验证交给用户**：91 吃瓜「正文播放器是否渲染」由用户在 App 内实测（自动化浏览器截图会命中内容审核）；
该项现判定为**源侧责任**（见 ①）。

## 基线（第五十五批后）

core 707 → 见下批 · engine-rss 119 · apps/server 126 · apps/web **503**（+3 锁）· facade 78 ·
engine-legado 236 · engine-maccms 40。`vue-tsc` 零错误。改 **web** ⇒ **已重打 web dist + prepare-dist，需重启 3000**；
内核无改动 ⇒ **server bundle 无需重打**；源侧本轮无改动。

## 第五十六批（`#445` 引擎侧：`getString` 收尾无条件实体解码 ⇒ 属性被截断）

**用户复测（2026-10-14）**：① 千白羽论坛**已正常，结案**；② 91 吃瓜的 `ruleContent` **已由源侧补上
缺失的 `<script src>`**（`hls.min.js` / `hevc-source-selector.js` / `DPlayer.min.js` / `player.js`），
但**页面仍未加载播放器**，要我查原因。

### 真因：`getString` 收尾把「正确转义的属性」又解回裸字符（`#445`）

`<js>` 段用 `org.jsoup` 的 `el.outerHtml()` 产出片段时，属性内引号被**正确**序列化成 `&quot;`
（已用 node 直接跑 `JsoupDom` 验证：jsoup/jsdom 这一层没问题）；而 `AnalyzeRule.getString` 的**收尾**
无条件 `unescapeHtml4` 又把它还原成**裸 `"`** ⇒
`data-config="{"live":false,…}"` 在浏览器侧**属性于第一个内层引号处被截断** ⇒
站点 `player.js` 拿 `getAttribute('data-config')` 只得 `{`、`JSON.parse` 抛 ⇒ **播放器初始化失败**
（用户看到的「页面未加载播放器」）。影响面**不止这只容器**：凡「属性值自带引号」的节点都会中招。

修（`packages/core/src/selector/analyze.ts`）：收尾解码分岔 —— **结果是 HTML 标记**
（`<tag` / `</tag` / `<!--`）⇒ **原样返回**（HTML 是交给 WebView/iframe 的，浏览器**自己会解实体**，
提前解只会把结构当文本破坏）；其余（标题/简介/URL/数值）仍按 Legado `unescapeHtml4` 语义解码。
锁 4 条（`analyze-entities-html-445.test.ts`）：真站形态 `<js>`+带引号属性不解码 / 整段标记不解码 /
纯文本仍解码（51漫画 `&lrm;` 那条不许回退）/ URL 里的 `&amp;` 仍解开。

### 连带：`media` 从「有」变「无」（同一批修掉）

源补了 `<script src="…/hls.min.js">` **在正文前面**之后，`data-config` 也变成正确转义的实体形态 ——
`collectMediaCandidates` 的②号判据 `MEDIA_KEY_RE` **要求引号作定界符** ⇒ 一条候选都提不到
⇒ `media = null`（嗅探少了章级直链）。两处修（`packages/core/src/content/media-extract.ts`）：
1. **扫描副本实体归一**（只在本函数内，不改下游 HTML）：`&amp;` → `&` → `&quot;` → `"` → `&#39;` → `'`；
2. `mediaFromRaw` 的「主候选不合规 ⇒ **整条放弃**」改成「**把坏候选剔掉再看**」（判据逐字未动）——
   脚本混在正文前面时仍能落到真正的媒体上。锁 3 条。

### 播放器为什么之前不渲染 —— 三层隔离验证（非敏感，不涉图片）

为避开内容审核，我**不用浏览器打开该源文章页**（含图片），而是生成三个**中立页**（只有播放器容器 +
那 4 个 `<script src>`，无图无露骨文案）逐层隔离：
| 隔离层 | 结果 |
|---|---|
| 纯静态页（无壳层） | ✅ `.dplayer-video-wrap`=1、`video`=1、`DPlayer`/`Hls` 均 function、无报错 |
| 经 `buildHtmlDoc`（含 NET/RES/LIVE 等全部桥） | ✅ 同上，`base` = 文章地址 |
| **沙箱 `sandbox=allow-scripts…` 的 srcdoc iframe**（＝阅读页同款） | ✅ 同上，内部探针 `errs: []` |
⇒ 壳层与沙箱**都没问题**；差的只是那一步被解坏的 `data-config`（`#445`）。
引擎新 bundle 重打 + 重启后复测：`data-config` 已含 `&quot;`、`media` 恢复为该 m3u8（query 里 `&` 已是裸字符）。

### 责任划分（用户 2026-10-14 拍板）

引擎侧问题/缺陷/源规则解析问题 = **我们负责**（本轮 `#445` 与 `media` 两处即属此类）；
缺 `player.js` 这类**源侧**补齐的，**先告知用户**再动（本轮仅告知，未改源）。

## 基线（第五十六批后）

core **714**（+7 锁）· engine-rss 119 · apps/server 126 · apps/web 503 · facade 78 ·
engine-legado 236 · engine-maccms 40。`tsc`/`vue-tsc` 零错误。改 **core** ⇒ **已重打 server bundle，
需重启 3000**（web dist 无改动，无需重打）。

## 第五十七批（`#446`：千白羽论坛详情页 4 枚按钮 —— 源自绘 UI 的动作类出口）

**用户指令**：「先跳过 `D13`，→ 修复 1,2,3,4；然后再回到 `D13` 决断。」1~4 = 该源帖子详情页里
**源自己画的** 4 枚浮动按钮：① 返回 ② 其下方「下载 HTML」③ 返回顶端 ④ 外观设置。

### 抠源（探针扫源各字段，拿到每枚按钮的**真实**处理代码）

UI 由 `ruleContent`（45KB `@js`）+ **`style` 字段**承载 —— 后者 136KB **其实是整页脚本**
（值以 `</style><script>` 开头，借 `injectSourceStyle` 的包裹标签破出，内含 `window.__p8page`）。

| 按钮 | 真实现 | 需要的 WebView 能力 |
|---|---|---|
| ① 返回 | `goBack()`：`history.length>1 → history.back();` 否则 `java.open('rss',Rr)`；再退 `location.href=Rr` | `history.back` + `java.open` |
| ② 下载 HTML | `downloadThread()` → `dlSave()` → ① `java.downloadFile(hex,url)` ② `data:` ③ `<a download>`（Blob） | 下载通道 |
| ③ 返回顶端 | `topInit()` 造 `#fabtop`（`⬆`）→ `window.scrollTo(0,0)` | 无（`#432` 起 iframe 定高自滚） |
| ④ 外观设置 | `.fab` → `bgPanel()` 开面板（源自绘 + 本地存储） | 无 |

### 真因（**本批的判断已被下批推翻**，只留结论备查）

本批判「垫片注入门控太窄 + 垫片缺 `open`/`startBrowser` + 沙箱缺 `allow-downloads`」三处。
⇒ **下批用可执行探针证伪**：门控/垫片本就生效（`goBack()` 确实发出了 `java.open` 报文），
真正死的是 ④（`injectJs` 未执行）、①（`history.length` 恒 >1）、②（proxy 缺 `ACAC`）。

### 修法（改 `apps/web` 两文件 —— 这部分**保留有效**）

· `utils/html-shell.ts`：垫片补 **`java.open(kind,url,title)`** / **`java.startBrowser(url,title)`**
  + **接管 `history.back`**（→ 报文 `back`）；`RDR` 门控**放宽一条**：页内出现 `java.某方法` **也注入**。
· `components/ReaderOverlay.vue`：`onReaderJavaMessage` 新增三个出口 —— `open('rss',url)` ⇒
  `r.readFirstDirect`（Legado 语义 = **交订阅源重新解析**）；其它 kind / `startBrowser` ⇒ 页内浏览器 `navGo`；
  `back` ⇒ `navBack()`。正文 iframe `sandbox` 补 **`allow-downloads`**。锁：`html-reader-java.test.ts` +3。

★ **下批推翻本批两条结论**：「③④ 按设计本就有效」「①②只需补垫片」—— 真根因见第五十八批。

## 基线（第五十七批后）

core 714 · engine-rss 119 · apps/server 126 · **apps/web 506**（+3）· facade 78 ·
engine-legado 236 · engine-maccms 40。`vue-tsc` 零错误。改 **web** ⇒ **已重打 web dist + prepare-dist
+ portable.exe**；内核无改动 ⇒ server bundle 无需重打；源侧无改动。

## 第五十八批（`#447`：千白羽详情页 4 枚按钮 —— 三条真根因 · ★ 更正第五十七批）

**用户复测**：`重启 3000` + 重启浏览器刷新 ⇒ ① 返回**无效** · ② 下载 HTML**无效** · ③ 返回顶端**成功** ·
④ 外观设置**无效**。★ **更正第五十七批的两条结论**：那里「③④ 按设计本就有效、①②只需补垫片」**两条都错**。

**方法换轨**：不再读源码推断，改用**可执行隔离探针** —— 源 `style`（136KB 整页脚本）与**真实正文 HTML**
（`/api/run action=content`）分别在 jsdom 里真跑，**只看布尔值与错误消息、不打印正文**（避开内容审核）。

| # | 真根因 |
|---|---|
| ④ | 源把面板构造函数放进 **`injectJs`**（作者原注释「BUGFIX 2026-09：详情页外观面板专用桥接函数。必须使用 `window.detailBuildPanel`…」），详情页脚本 `bgPanel()` 调它 —— 而**正文面从不执行 `injectJs`** ⇒ `TypeError: window.detailBuildPanel is not a function`。探针：点 `.fab` 前 `#bp=modal\|33`、点后 `modal\|33` **一字未变**；补上后 `modal on\|58813`。 |
| ① | `goBack()` = `if(history.length>1){history.back();return}` → `java.open('rss',Rr)` → `location.href`。沙箱 `srcdoc` 是**一整次导航** ⇒ `history.length` 从第一屏起就 >1 ⇒ **永远走 history.back() 并 return**；我们接管后宿主只 `navBack()`，栈底 ⇒ **空转**（=「没反应」）。 |
| ② | `downloadThread()` 先要**抓全部楼层**（源 `Re()` = `fetch(u,{credentials:'include'})`），而 `/api/proxy` 只回 `ACAO: null`、**没有 `ACAC: true`** ⇒ 浏览器按 CORS 规范**直接判失败** ⇒ 抓不到楼层 ⇒ 不落文件（探针实测：命令发出、无文件）。 |

**修（三处）**：
· `packages/engine-rss/src/engine.ts` 增 `contentHtml()`：`style` 注入 ∩ **`injectJs` 插在最后一个 `</body>` 之前**
（= 页面自身脚本之后，与上游 `onPageFinished` 同序）；正文面 4 个返回点统一走它。锁：`rss-rule.test.ts` +2 断言。
· `apps/server/src/index.ts`：`/api/proxy` GET/POST 的 `Origin: null` 分支补
**`access-control-allow-credentials: true`**（凭据模式 CORS 的另一半；本路由无用户数据，安全性不变）。
· `apps/web/src/components/ReaderOverlay.vue`：`back` 报文分岔 —— `navIdx>0` ⇒ `navBack()`；栈底 ⇒ `r.close()`
（RSS 直达阅读的「返回」= **整关回列表**，`#399`/`#414` 口径）。

**线上实证**（新 bundle + 重启 3000 后）：`ACAC=true · ACAO=null`；`html 251231 字 · window.detailBuildPanel @93497
· </body>@251217 ⇒ 位置正确`。

## 基线（第五十八批后）
core 714 · engine-rss 119 · apps/server **125/126**（`login-window.test.ts` 真 Chromium 抖动例，单跑通过）·
apps/web 506 · facade 78 · engine-legado 236 · engine-maccms 40 · `tsc`/`vue-tsc` 零错误。
改 engine-rss/server/web ⇒ **已重打 server bundle + web dist + portable.exe + 重启 3000**。
