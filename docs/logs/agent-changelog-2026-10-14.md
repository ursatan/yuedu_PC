# Agent 变更日志 · 2026-10-14

> 接 `agent-changelog-2026-10-13-3.md`（第五十五批起）。★ 口径：只追加，不改历史。

## 第五十五批（`#444`：正文播放器垫片 · 报文来源过滤 · `.json` 一键导入按钮）

用户复测（2026-10-13/14）三条：① 91 吃瓜封面/正文图**正常**（`#443` 结案），但「正文有播放器代码、
正文没有渲染，看不懂视频位置，嗅探能播」；② 千白羽论坛**同一帖子链接**第 1 次点开渲染残缺、
第 2 次才是完整源规则渲染；③ 该页「一键导入」按钮**点了没反应**，点 `.json` 链接则**同时**在阅读页
渲染 + 底下又开了一个内置浏览器（白底白字）。

### ① 正文播放器容器是空盒（真站取证）—— ★ **垫片已撤销，改判为源侧责任**

**用户拍板（2026-10-14）**：「取消 DPlayer 垫片支持，缺 `player.js` 应由源侧自己去修，我们负责正确解析、
展示源规则内容就可以；类似的应由源规则负责的，**先告知我**，由我判断是否进行引擎侧修正 —— 引擎侧的
问题/缺陷/源规则解析问题才是主要责任；缺的 `player.js` 由源侧获取补充。」
⇒ 本轮**已删除** `buildDPlayerBridge` 与其接线（`HtmlShellOpts.fallbackMediaUrl`、`buildHtmlDoc` 的
`hasDPlayer`/`needsHls` 分支、`ReaderOverlay` 的兜底传参、`tests/html-dplayer.test.ts`），
恢复「只解析 + 展示源规则内容」的既有行为；HLS 注入判据回到原样（`bodyUsesHls && !bodyHasHlsLib`）。
**源侧待补**（不自行改源，仅告知）：该源正文区的播放器容器 `<div class="dplayer" data-config=…>`
需要配套的初始化脚本（上游是页面末尾的 `/usr/plugins/DPlayer/assets/{hls.min.js,DPlayer.min.js,player.js}`）
—— 建议在 `ruleContent` 里把这几个 `<script src>` 一起产出，或把那几个文件的内容内联进去。

以下是当初的取证与（已撤销的）做法，保留备查：

91 吃瓜正文里播放器是 `<div class="dplayer" data-config='{"video":{"url":"…m3u8?auth_key=…","type":"hls"}}'>`，
由站点自己在**页面末尾**加载的 `/usr/plugins/DPlayer/assets/player.js` 初始化；而我们只取
`ruleContent` 指定的正文区（`.post-content` 内、两条 blockquote 之间）⇒ **那些 `<script src>` 不在正文里**
⇒ `.dplayer` 是**无宽高的空盒**。引擎的 `mediaFromRaw` 早已从同一份 HTML 提到 m3u8（嗅探能播）——
差的只是这个盒子。

修（**新增壳层能力** `buildDPlayerBridge`，`apps/web/src/utils/html-shell.ts`）：按**判据**（不是注入整个
DPlayer 库）把容器翻译成真 `<video>`：`data-config` → `video.url`/`type`；`hls` 或 URL 含 `m3u8` ⇒
有 `window.Hls` 就 hls.js、否则直接 `src`；容器给 `min-height:220px` 黑底 ⇒ **即便未加载也能看见视频位置**
（正是用户要的）。判据并入 HLS 注入条件（这类容器本就要 hls.js）。幂等且**让位于站点**（有子元素即跳过；
挂载时机 `DOMContentLoaded`，站点脚本此时已跑完）。

★ **二次修（同一批）**：真机发现该源正文里 `data-config` **被引擎吐坏了**——
原页是**单引号**包裹的 JSON（`data-config='{"live":…}'`），引擎输出成 `data-config="{"live":…}"`
（内层双引号**未转义**，属性在第一个内层双引号处被截断；且 `&quot;`/`&amp;` 被**解码成裸字符**）
⇒ 浏览器侧 `getAttribute` 只剩 `{`、`JSON.parse` 必炸、容器自带的地址**取不到**。
已用 `JsoupDom` 在 node 侧直接验证：**jsoup/jsdom 这一层是正确转义的**（`&quot;`/`&amp;` 都在），
故断点不在 jsoup ⇒ 判为**引擎侧缺陷**，留账 **`#445`**（本次未能定位到具体那一步）。
⇒ 垫片加**两级兜底**：① `opts.fallbackMediaUrl` = 引擎已下发的 `chapter.media.url`（**最可靠**，
`ReaderOverlay` 传 `String(r.chapter?.media?.url ?? '')`）；② 从容器碎裂的属性名/值里刮（`\/`→`/`、去 `\"`）。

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
