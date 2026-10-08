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

