# 变更记录 · 2026-10-08（第 2 册 · 接手后第二批 `#344`~`#347`）

> 同日多批分册（纪律：单体超 8000 即新建 `-2`/`-3`）。第 1 册 = `agent-changelog-2026-10-08.md`（同日前三批）。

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

---

## 当日第五批（10-08 · `#344`~`#347` 真数据复验 + `#348` 新登记）

> 触发：交付后按纪律「功能面交付必须跑真数据 × 真语料」做**端到端复验**（临时实例 3400 + 数据副本，勿碰 3000）。
> 复验结论：**三项确认修好、一项揭露更深根因**。

### 复验环境

- 临时实例：`PORT=3400` + `YUEDU_DATA_DIR/.tmp-diag-smoke/data` 副本 + `BOOK_DIR/CMS_DIR/KV/COOKIES/LOGIN_INFO` 全带 +
  `NODE_OPTIONS=--no-network-family-autoselection`（`#332`）。
- 源都在**用户源覆盖层** `imported-sources.json`（207 条）里，不在 `book-482` 目录 —— 按 `name` 找到 4 个 RSS 源：
  `剧迷` / `Movieffm` / `西瓜卡通`（`#344`）、`Lofter`+`格格党网`（`#347`）、`凹凸吧`/`myao.cc`（`#345`）、`麻豆传媒`（`#346`）。
- ★ 契约要点：`/api/run` body 用 **`sourceId`**（不是 `sourceUrl`）；`content` 的 `id` = **列表项的 `payload` JSON 串**（不是 plain link）。

### 逐项复验

| 项 | 结果 | 证据 |
|-|-|-|
| `#344` jsLib 映射表 | ✅ | 剧迷 `jsLib` = JSON 对象 `{"剧迷":"…jsLib.js","通用":"…common.js"}`；`sortUrl`/`ruleContent` 走 `Reload('…')` 且依赖 jsLib 的 `Get/get/Map`；`home` 不再抛 `Unexpected token ':'` |
| `#345` 图片代理层 | ⚠️ 代理层正确，**但真根因在别处** | 见 `#348` |
| `#346` 麻豆媒体 | ✅ | `content` 返回 `media={url:"https://m3u8.cdn202608.com/…/index.m3u8",format:"m3u8"}`；该 m3u8 裸拉 **200 / 47,793 B / `#EXTM3U` VOD** |
| `#347` 登录 DSL | ✅ | 格格党网 `login` ⇒ `action:"form"`、**8 个字段全出**（账号/密码/邮箱 + 5 按钮），修前是 **0 字段空白框** |
| `#347` 协议注册 | ✅（单测层） | `planProtocolAssoc` 产出含判据值 `URL Protocol` + `"<exe>" "%1"`；main-smoke 有 `[scheme-url]` 真日志 |

### ★ 新发现：`#348`（`#345` 的真根因）

`凹凸吧`（`tuao.cc`）真页面（200 / 31,685 B）实测：

- **`rawContent` 出现 0 次** ⇒ 源规则 `{{@@#rawContent p img@html}}` 选不中任何东西（正文容器实际是 `.content-container`）。
- 图集实际形态 = `<input type="hidden" id="imgData" value="<竖线分隔 base64 段>">`，
  **由页面 JS 解码后才建 `<img>`**（真 URL `/LoadImage.ashx/…`，`src` 占位 `/grey.gif`，真值 `data-original`、`class="lazyimg"`）。
- ⇒ 服务端静态抽取**一个 img 都拿不到**：`decorateRssHtml` 无 img 可改写，iframe 也拿不到 `#imgData`（只回规则抽取结果，不回整页）。
- 因此 `#345` 交付的**代理层是对的但不解决这个源**；真根因属「图不在抽取到的 HTML 里」。

**待定（未归因完，禁止凭单站加特例）**：① 源规则与站点 DOM 不符（源侧）② 需渲染层拿整页让页面 JS 自己画 ③ 引擎把「`imgData` 型 base64 图集」列为已知形态（**须先扫语料数有多少源**）。
全文与复现命令：`docs/live/notes-rss-content-images.md`。

### 文档动作

- 新增 [`notes-rss-content-images.md`](../live/notes-rss-content-images.md)（两类根因 + 复现）；`agent-notes.md` 索引加行。
- backlog §5：`#344`~`#347` 行按真数据结论改写；**新登记 `#348`**；「下一可用号」改 **`#349`**；§8 区间改 `#308`~`#348`。
- project-status / backlog 双双瘦身回 5000 内（`pnpm check:docs` **0 超标**）；changelog 拆 `-2`。
