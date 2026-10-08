# Agent 变更日志 · 2026-10-08

> 上一份：`agent-changelog-2026-10-07-4.md`（#333/#334）。本文件只记本日批次。

## 收尾 #333/#334：端到端临时实例冒烟（补齐）

**卡点（上一轮遗留）**：`tmp/probe-334.mjs` 用 node fetch 打 127.0.0.1:3811 恒 **502**。

**真因（两个，都不是代理）**：
1. **502 是服务端自己的错误信封**（`index.ts` `/api/run` catch ⇒ `reply.code(502).send({error,source,detail})`）——
   不是代理伪造。上一轮误当成「fetch 走了环境代理」。
2. **次元小镇列表 SELECTOR_MISS 是站点限流**：`curl` 直连该页 = **403**（带 Chrome UA 也 403）⇒ 列表规则解析 0 条。
   ⚠️ 与 #333 无关（#333 修的是**正文**链路）。

**修法**：
- 冒烟改用 **node:http**（不读代理环境变量，任何情况下都直达本机端口）。
- 次元小镇改走 **fixture 通路**：本地 3812 端口喂 `tmp/333-page.html`（真抓的页面），
  临时源 `preferred=rss` 导入（`sourceUrl=http://127.0.0.1:3812/` + 原版 ruleContent），
  经 `/api/run content` 走**服务端真实链路**（bundle → 引擎 → jsoup 活节点）。
- 错误信封断言口径：`{ error: "NETWORK@request", detail.input }`，**没有** `error.code` 字段。

**结果（11/11 PASS）**：content 不再抛 `doc.selectFirst` · 正文 3448 字 · 非「暂无内容」兜底 ·
付费块已删 · `zoom-img` attr 生效 · 含 zoom 脚本（`@html` 保留 script）；
听友FM 404 ⇒ `NETWORK@request` + 消息带 `HTTP 404` + 正文不再含 `Page not found`。

## #335：RSS 交互重构（网页型源直达阅读页 + 页内导航）

**取证（不猜）**：用户点名的三个源经 `/api/sources/:id` 逐个查 raw ⇒ **全部 `singleUrl=true`**、
且都无 `ruleArticles`；`/api/run home` ⇒ `items=0` + 一个无名分类（值=源地址）；`detail` ⇒
`SELECTOR_MISS`（非标准 RSS 2.0）。上游语义 = `RssFragment.openRss` **不进分类列表**、直接把 URL 当一篇文章
（webView `loadUrl`）。所以这三个源**不是坏 feed**，是「网页型源」——本仓那条
「分类 → 卡片 → 详情 → 正文」链走到正文处会因「无内嵌正文且 `ruleContent` 空」抛 `UNSUPPORTED`。

**改法**：
- **能力位**（服务端唯一实现）：`source-caps.ts` 新增 `computeWebViewOnly(kind, raw)` ——
  只认 `raw.singleUrl === true`，与引擎 `singleUrlOnly`（`rss-source.ts:194`）**同一条判据**；
  ⚠️ **不**加「且无 ruleArticles」第二条件（加了就与引擎分岔，#310/#313 教训）。
  `publicSource` 下发 `webViewOnly` + 新增 `url`（=`bookSourceUrl`/`sourceUrl` 原文；
  **id 是有损规范化**，路径里的 `/` 也换成了 `_`，反解不回原地址）。
- **取页通路**：新 `apps/web/src/utils/web-doc.ts` `fetchWebDoc(url, sid)` ——
  `/api/proxy?u=&sid=` 取原文 → `buildHtmlDoc(base=url)`。**不走引擎 content**
  （取的是整张网页，不是一篇文章；套正文语义会过 ruleContent/净化）。
  二进制（content-type 非 text）显式报错，不塞 srcdoc 让用户看乱码。
- **reader store**：新 `openWeb(src, url, title)` —— 打开阅读页，目录恒 1 章（= 这张网页）。
- **DiscoverView**：`pickSource()` 判 `isWebViewOnly` ⇒ 直接 `reader.openWeb`（跳过分类/卡片链）；
  `openDetail()` 对 RSS 一律走 `readFirst`（卡片直达阅读页；`singleUrl` 源仍按 URL 取页）。

**「极简浏览器」导航（#336 一并）**：
- 壳层 `html-shell.ts` 新增 `buildNavBridge()`，`buildHtmlDoc` **无条件注入**（只依赖
  `parent.postMessage`，与 origin 无关）：捕获 `<a>` 点击（含 `target=_blank`）+ 覆写 `window.open`
  ⇒ `preventDefault` + `postMessage({yueduNav:{url,kind}})`；`#锚点`/`javascript:`/`mailto:` **不拦**；
  `legado:` 单独标记 kind。
- `ReaderOverlay.vue`：导航栈（第 0 项 = 本章正文，返回到底就是回到文章）+ 后退/前进/重载/地址/回正文
  条，**只在跳过一次之后出现**（没跳转时它是一行无用的空壳，而正文区最该留白；#247 教训）。
- `legado://import/bookSource?src=…` ⇒ 取 `src` 参数 → 既有 `/api/sources/import {url}` ⇒
  toast 回执 + `sources.loadMeta(true)` 刷新源列表。

## 验证（真数据 × 真语料 × 真浏览器）

- `tmp/probe-335.mjs`（新 bundle 临时实例 3813，node:http）：**11/11 PASS** ——
  ① 源列表带 `webViewOnly` + `url`；② 三个源全判网页型；③ 对偶：次元小镇/听友FM **不是**；
  ④ 取页通路 200 + text/html（70844 / 12861 / 7364 字节）。
- `tmp/probe-336-ui.mts`（真浏览器 CDP + **真实 dist**）：**10/10 PASS** ——
  ① RSS 发现页真鼠标点「全版本汇总」⇒ 阅读页直接打开，iframe srcdoc **73133 字节真网页**、
  不开新标签、未跳转时不显示导航条；② 壳层产物页面里点链接 ⇒ `yueduNav` 上报（kind=http）、
  `location.href` 不变（默认行为被拦）、锚点/`javascript:` 不上报、`legado://` 标记 kind=legado。
- 回归锁：server `source-caps.test.ts` +2（`webViewOnly` 只认布尔 `true`；非 rss 一律 false + 用户点名的三个源）
  ⇒ server **87**（+2）；web 新 `tests/html-nav.test.ts` 6 条（**真执行**生成的桥脚本，
  断言拦了什么/放过了什么）⇒ web **331**（+6）；`pnpm -r typecheck` **8 包全绿**。
- 产物核对（不凭「build 成功」）：bundle 含 `computeWebViewOnly`/`webViewOnly:`（385769 行）；
  dist 含 `yueduNav`。

## ★ 踩坑（本日 3 条）

1. ★★★ **「502」先读响应体再怀疑代理**：`/api/run` 的错误信封就是 502（`error`+`source`+`detail`）。
   上一轮按「fetch 走了环境代理」排查了一轮，方向错。判据：响应是 JSON 且键结构与服务端代码一致。
2. ★★ **探针里反引号又炸了一次**：注释写在模板串里 ⇒ 模板被截断（`ReferenceError: row is not defined`）。
   累计第 10 次。**探针注释一律不带反引号**。
3. ★★ **srcdoc iframe 不产生 CDP target**（`/json/list` 看不到）⇒「附加到 iframe 再点」走不通。
   替代：`Page.setDocumentContent` 把壳层真实产物铺成页面直接点（父页 + about:blank 基准）；
   或对**父页**派发 `Input.dispatchMouseEvent`（浏览器会把事件路由给点下面的 frame）。

## 待办

- `#337` 首页继续阅读封面尺寸 · `#338` 七猫高清 SELECTOR_MISS 判类 · `#339` 麻豆 8.2（先验用户重启+强刷）
  · `#340` 24凹凸（先验环境）· `#341` lofter 复取 · `#342` 苹果MCS 取证 · `#332` 用户侧 IPv6 修复。
- ⚠️ **本批动了服务端（source-caps/index）⇒ 3000 必须重启**（bundle 已重打）；前端 dist 也已重建。

## 收尾（同日补记）

- **全仓回归** `pnpm -r test`：legado **227** / rss **76** / maccms **40** / facade **68** / web **331**（+6）/ server **87**（+2）全 fail 0，exit 0。
  （量统计行别用 `^# pass` 锚定 —— pnpm 输出带 `packages/<pkg> test:` 前缀。）
- **docs 瘦身达标**（`pnpm check:docs` **0 超标**）：`project-status.md` 5711→**4537**（10-07 五行 + 10-06 六行合并，原文一字未删外移
  `archive/project-status-full-20261006.md`）；`backlog.md` 8121→**<5000**（#322~#336 详版行压回 ≤120 字纪律 + 头部/引言压缩 +
  archive 链接文本缩短，被压行原文外移 `archive/backlog-full-20261006.md` 新节「2026-10-08 外移原文」）。
- 已知遗留：`#208 同步` 用例首跑偶发 fail（复跑 87 全过）—— 时序敏感既有 flaky（#316 已登记），非本批引入。

## 当日第三批（深夜 · 收口前一账号未提交残留）

> ★ 本轮是**换账号后接手**：上一个账号已完成 `#337`~`#343` 的码与验证，但**未提交**即中断。
> 按交接文档 §2.1 处置表：判定为「做完没来得及提交」⇒ **补齐验证 → 提交 → 归档**（不覆盖）。

### `#341` lofter 正文空白（**同症状两独立缺陷**）

- 用户报障「📖Lofter 正文空白」；分类列表 title/pubDate 正常，但每条 link = `post/detail.api?...,{"method":"POST","body":"targetblogid=&postid="}` ⇒ 两参全空 ⇒ content 恒 **HTTP 400**（`NETWORK@request`）。
- ① `java.getString(rule, null)` 的 **null 当「传了」**：Lofter jsLib 惯用 `java.getString(e, s ?? null)`（第二参缺省传 null）；L1 `makeJavaStub` 旧判定 `!== undefined` ⇒ 走规则桥 `setContent(null)` ⇒ 在**空内容**上求值。上游依据 `AnalyzeRule.kt:322` `val content = mContent ?: this.content` ⇒ null 与「未传」同义。修：L1 `makeJavaStub` + ruleApi 四桥（`getString`/`getStringList`/`getElements`/`getElement`）判定改 `mContent != null`；worker `getString` 补第二参（旧签名单参，显式传 content 被静默丢弃 —— 顺手对齐防 L1/worker 分岔）。
- ② 正文 link 的 **`,{options}` 尾巴**（method/body/headers）没解析 ⇒ 原文整串当 URL ⇒ API 恒 400。修：`engine.ts` 正文请求走 core `splitUrlOptions` + `optionToRequest`（唯一实现）。
- **冒烟：正文 1368 字**；回归锁 `packages/engine-rss/src/rule-link-mcontent.test.ts`（jsLib `S` + `java.getString(e,null)` 必须在当前 item 上求值成功）。

### `#343` 唤起导入链接全集

- `apps/web/src/utils/scheme-import.ts`（新，唯一实现）：`classifySchemeImport`（上游 `OnLineImportActivity.kt:81-128` path 分发表 + 旧式 `/importonline` host 分派）+ `detectJsonImportType`（`jsonImportType` 判型表，`BaseAssociationViewModel.kt:29-69` 逐条对齐，**顺序敏感**：pattern+style+uuid 无 replacement = 高亮）。
- `ReaderOverlay.vue` 只做 IO 与提示（sources ⇒ `/api/sources/import`；replaceRule ⇒ 复用净化导入对话框；determine ⇒ `/api/proxy` 抓取后判型）。`ImportReplaceRulesDialog.vue` 补 `initialUrl` 通道（以 URL 通道打开并自动抓预览）。
- `html-shell.ts` navBridge 的 `legado` 标记扩展 `yuedu`（Manifest 406-407 两 scheme 等价，kind 统一 `'legado'`）。
- 本仓无实体的上游类型（txt 目录规则 / 朗读 TTS / 字典 / 主题 / 自动任务 / 阅读配置 / 书架 / 高亮）**明确报「暂不支持」**，不静默吞。

### 验证（接手后重跑，作为唯一真值）

- `pnpm --filter @yuedu/web test` **345/345**（+14 scheme-import 用例）· `pnpm --filter @yuedu/engine-rss test` **77/77**（+1 `#341` 回归锁）· `pnpm -r typecheck` **8 包全绿 0 输出** · `pnpm --filter @yuedu/web build` 通过（49.13s，dist `index-BS7yL4oK.js`）。
- 产物新鲜度：`server-bundle.mjs`（11:10）新于 `js.ts`/`engine.ts`，含 `#341` 标记 57 处；dist 含 `booksource`/`replacerule`/`importonline` 符号。

### 归档（三步）

- project-status「已完成」加行（**10-08 深夜** `#333`~`#343`，提交 `2c46b73`）。
- backlog §5 移除 ✅ 行（`#337`/`#338`/`#339`/`#340`/`#341`/`#343`），原文移 `done-index` **§M**；`#342` 留待办。
- ⚠️ **本批动了服务端（`worker-pool`/`analyze`/`js`/`rss engine`/`import`）⇒ 3000 必须重启**（bundle 已重打）；前端 dist 已重建不用重启。

**回主线：`#212`**（本地书增强，`backlog.md` §8 拍板顺序首项）。

## 当日第四批（10-08 · 用户 5 图报障续修：`#344`~`#347`）

> 承接第三批报障清单（同一批 5 张截图），第三批交付 `#343` 后按下述**缺陷类别**继续。

### `#344` jsLib JSON **映射表**被当脚本 eval ⇒ `Unexpected token ':'`

- **用户原话**：`剧迷：RULE_PARSE@request: 剧迷@js:/`{{Get('url')}}\` · Unexpected token ':'`。
- **归因（读上游不猜）**：`SharedJsScope.kt:231-276` 把 jsLib 分三形态 —— ① JSON **对象** ⇒ 当「库名→URL」映射表，逐 value 下载其 JS 并 eval（`remove()` :134 也这么用，成对使用非孤例）；② value 非 URL ⇒ **跳过**；④ 非对象 ⇒ 当 JS 源码原样 eval。
- **真数据取证**：`qyyuapi.com/dy/hx/V2.1.d.json` 里剧迷 / Movieffm / 西瓜卡通三源 `jsLib = { "剧迷":"…/jsLib.js", "通用":"…/common.js" }` —— 是映射表。旧实现整段 json 当脚本 eval，报错片段正是 `"剧迷":"…",` 那行。
- **修**：`core/src/selector/js-lib.ts`（新，唯一实现）：`parseJsLibMap` / `isAbsUrl` / `jsLibUrls` / `resolveJsLibText`；`engine-rss/src/env.ts` `resolveJsLib` 接上（下载走 core 共用同步取文 + 进程内缓存）。
- **验证（真数据）**：三源各解析出 2 个 URL；真下载 `…/剧迷/jsLib.js` **200 · 2,073 字 · application/javascript**，内含 `Get_area` / `Get_order` / `get()` —— 正是 `{{Get('url')}}` 需要而旧版**根本没定义**的函数。

### `#345` RSS 正文图片全部失败（24 凹凸吧系列）

- **两类形态（真数据分检出，别混）**：`24凹凸`(24ao.cc) `singleUrl:true` **零规则** ⇒ 走 WebView 兜底（页面自带 Referer，本项不涉及）；`凹凸吧`(tuao.cc) ruleContent **无 script** ⇒ `{{@@#rawContent p img@html}}` 产出静态 `<img>`；`24凹凸`(myao.cc) ruleContent **含 `<script>`**：`data="{{@@#imgData@value}}"; imgs=data.split("|"); html += '<img src="'+atob(imgs[i])+'" />'; box.innerHTML += html;`
- **根因**：`/LoadImage.ashx/…` 是**盗链防护**（裸取 403；经 `/api/proxy` 带源头 Referer/UA → 200 image/jpeg）。myao.cc 的真 `<img>` 是**源脚本运行后**才插入的 ⇒ 装饰期（`decorateRssHtml`）只看到模板字面量 ⇒ 改不到。
- **修（两层，互补非冗余）**：① `apps/web/src/utils/rss-html.ts` `decorateRssHtml` 装饰期改写**静态** `img/src`、`source/src`、`video/poster` → `/api/proxy` + 去 `srcset`；② `html-shell.ts` 新增 `buildResourceBridge` —— MutationObserver 盯 `childList+subtree+attributes`，把后续**动态插入/改属性**的 `img/video/audio/source/iframe/embed` 绝对地址换成 `/api/proxy`（防重入）。
- ★ `buildResourceBridge` **与 NET 桥分开注入**（NET 按「含脚本」门控，但**盗链与有没有脚本是两件事**；合在一起 = 同一判据写两处，哪天 NET 门控变了动态图片会静默消失）。
- **回归锁**：`apps/web/tests/html-res-bridge.test.ts` **10 条**（最小假 DOM 真跑桥：动态插入被改写 / 容器后代递归 / 相对·data·已代理不动 / attributes 通路 / srcset 移除 / video·source·poster / observe 选项 / 无脚本正文也注入（对偶：NET 不注入）/ origin 空不注入）。

### `#346` 麻豆传媒正文黑屏播放器 0:00

- **归因**：本引擎此前**没有任何媒体通路** —— `ruleContent` 产出的 `<video src="…index.m3u8">` 被原样塞进沙箱 iframe，而 **Chromium 无原生 HLS** ⇒ 黑屏。上游靠 `BookType` 分派阅读器、播放地址交 `VideoPlayer`。
- **修**：`core/src/content/media-extract.ts`（新，唯一实现，两引擎共用）：`MEDIA_EXT_RE`/`parseMediaCandidate`/`absMediaUrl`/`toMedia`/`inferPlayFormat`/`unescapeJsUrl`/`collectMediaCandidates`/`mediaFromRaw`；`engine-legado` 删本地重复改 import；`engine-rss` content 加媒体分支。
- ★ 判据**不能只看 `type===2`**：麻豆 `type` 写的是 0（源作者没标对）⇒ 对**非图片型**正文都试一次 `mediaFromRaw`，只在真提到候选时才转 `media`（零回归）；`type===2` 却提不到 ⇒ 显式 `SELECTOR_MISS`（不静默黑屏）。
- ★ 守卫：媒体分支只在 **源有 `ruleContent`** 时才抓内容页（无规则就没有「用哪条规则抽取」这回事，且需要 `ctx.http`）—— 否则会抢跑掉既有的 `UNSUPPORTED_ACTION` 通路（首版即踩：engine-rss 用例 `Cannot read properties of undefined (reading 'request')`）。
- **回归锁**：`core/__tests__/media-extract.test.ts` **10 条** + `engine-rss/engine.test.ts` **5 条**（type=2 转 media / type 标错仍按内容兜底 / 图文零回归 / type=2 提不到显式报 / 无 ruleContent 不抢跑）。

### `#347` Lofter 登录框空白 + 点 `yuedu://` 链接唤不起（**两处独立缺陷**）

- **① 登录框空白**：`classifyLoginUrl` 判 `uiIsScript=true`、`fields=[]`，但 RSS 引擎**从未求值 `loginUi` 脚本** ⇒ 0 行 ⇒ 空白对话框。上游有 `resolveLoginFields`，RSS 缺。修：`engine-rss/src/engine.ts` 加模块级 `resolveLoginFields(plan, env)`（内联 JS = `plan.js` + `extractInlineJs(plan.uiRaw)` 合并后 `env.jsEval`；字符串 ⇒ `parseLoginUiText`，数组 ⇒ `normalizeLoginField`）+ `login()` 里 form-first 闸门（有表单字段且未填且无 loginAction ⇒ 返 `action:'form'`）。**验证**：空态 1 行 → 真源数据 **9 行**。
- **② 链接唤不起**：仓库此前只注册**文件后缀**关联，**没注册协议** ⇒ 浏览器/分享页点 `yuedu://import/bookSource?src=…` 时 Windows 不知道该唤起谁。
  - `apps/desktop/desktop-lib.js`：`IMPORT_SCHEMES`(`yuedu`/`legado`，Manifest 406-407 等价) + `isImportSchemeUrl` + `schemeUrlsFromArgv` + `planProtocolAssoc`（HKCU `Software\Classes\<scheme>` 4 条 × 2，**必含判据值 `URL Protocol`** —— 缺它 Windows 不认这是协议处理器）。
  - `apps/desktop/main.js`：`applyProtocolAssoc`/`queryProtocolAssoc`（与 `applyFileAssoc` 同纪律：一条失败即停、卸载「本来没有」不算失败）+ IPC `yuedu:protocol-assoc-set`/`-get` + `second-instance` 与冷启动都从 argv 取深链（★ Electron **Windows 不触发 `open-url`**，只能读 argv）+ 未就绪入队、`renderer-ready` 后 `flushSchemeUrls`。
  - `apps/desktop/preload.js`：白名单加 `setProtocolAssoc`/`getProtocolAssoc`/`onSchemeUrl`。
  - `apps/web/src/utils/scheme-import.ts`：加**深链派发器** `setSchemeImportHandler`/`dispatchSchemeImport`（未注册入队）—— 网页 postMessage 与桌面 IPC **两条入口共用一份处理**（在 `desktop.ts` 另写一遍判型 = 同一判据写两处必然漂移）。
  - `ReaderOverlay.vue` 挂载即 `setSchemeImportHandler(onLegadoUrl)`；`SettingsView.vue` 加协议注册开关 UI；`desktop.ts` `onSchemeUrl` → `dispatchSchemeImport`。
- **回归锁**：`desktop-lib.test.mjs` +5（23）· `main-smoke.test.mjs` +1（14，含 `[scheme-url] ⇒ 渲染进程` 真日志）· `scheme-import.test.ts` +3 派发器。

### 顺带修正的既有缺陷类别

- **`engine-rss` content 媒体分支抢跑 `UNSUPPORTED`**（首版）：无 `ruleContent` 的 link 型源被 `fetchArticleContent` 拉去 `ctx.http`（可能 undefined）⇒ 加 `rule.ruleContent` 守卫（上文 `#346` ★）。

### 验证（本批）

- web **361/361** · engine-rss **82/82**（+5）· engine-legado **227/227** · desktop-lib **23/23** · main-smoke **14/14** · core 新增两文件 **17/17**。
- `pnpm -r typecheck` 8 包全绿（web `vue-tsc` 0 输出；非 web 7 包 `Done`）。
- `pnpm --filter @yuedu/web build` 通过（dist 重建）。

### 归档（三步）

- backlog §5 加 `#344`~`#347` 行（✅）；头部「下一可用号」改 **`#348`**；§1 改动面补 `#344`~`#347`；§8 支线区间改 `#308`~`#347`。
- project-status「已完成」加行（**10-08 续**）。
- ⚠️ **本批动了服务端（core 新增模块 + 两引擎 + server bundle）⇒ 3000 必须重启**；前端 dist 已重建不用重启。

**回主线：`#212`**（`backlog.md` §8 拍板顺序首项）。
