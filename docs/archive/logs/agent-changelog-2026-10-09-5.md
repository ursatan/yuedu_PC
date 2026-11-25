---

## 第十四批（`#378`，2026-10-09）：`/api/proxy` 上游 4xx 透传（502 语义错位）

### 缘起（用户报障）

「RSS：阅读 · 全版本汇总：`https://momoa.cc.cd/下载/xz`，**页内「测试版」链接 获取：全部 HTTP 502 错误**，其余已正常加载；**上午修过，可以加载了，现在又 502，App 端正常**」。

（注：`#367` 的注释里已写过**同一个症状原文** —— 上午修的是蓝奏云 WAF 的 UA 分流，与本条同形但不同因。）

### 归因（已实测闭合）

1. **卡片数据源**：该页「测试版」卡片是 JS **动态**拉的（`<div id="repoContainer">` + 「点击展开卡片加载 · 支持 ETag 缓存 · 稳定版 + 测试版」）。页内脚本直连 **`https://api.github.com/repos/<owner>/<repo>/releases/...`**（~10 个 legado 分支仓库 × 2 类 stable/beta ≈ 20+ 请求）。
2. **iframe 内被 NET 桥改写**到 `/api/proxy`，服务端用 `PROXY_UA_MOBILE` 拉取。
3. **GitHub 未认证 API 限流 = 60 次/小时/IP**（实测 `{"limit":60,"remaining":5,"used":55}`；打满后 `remaining:0, used:60`）。页面一次加载 ~20+ 次 ⇒ 几分钟耗尽 ⇒ 上游回 **403**（`x-ratelimit-remaining: 0`，body `{"message":"API rate limit exceeded for ..."}`）。
4. **旧行为的错**：`res.status >= 400` **一律** `reply.code(502).send({error:'UPSTREAM_403'})` ⇒ 站点脚本 `if(!res.ok) throw new Error('HTTP '+res.status)` 把 **502** 显示为「⚠️ 获取失败 HTTP 502」（`⚠️ 获取失败` 文案属站点，状态码来自我们）。
5. ⇒ **「上午能加载 / 下午又 502」= 限流窗口重置 ↔ 耗尽**（`reset` 时间戳），**不是站点故障**；**App 端正常** = 手机 App 走自己的网络出口 / 独立配额。

### 缺陷类别（本条的真正价值）

**把「上游明确的拒绝语义」伪装成「中介故障」**：502 的语义是「网关自己没从上游拿到有效响应」，而 4xx 是上游**成功回应了、只是拒绝**。把拒绝说成故障，会让**读状态码的调用方**做出错误判断（本例：站点把 403 限流当 502 加载失败，用户看到的是「站点坏了」而非「等一会儿」）。

### 修法（判据抽唯一实现）

- **新 `apps/server/src/proxy-status.ts`**（唯一实现，可单测）：
  - `proxyStatusAction(status)`：`≥500 → 'gateway-502'`；`≥400 → 'passthrough-4xx'`；`<400 → 'pass'`。
  - `isRateLimited(status, headers)`：`429`，或 `x-ratelimit-remaining === '0'`（GitHub 等用 403 + 该头表达配额耗尽 ⇒ **必须读头**，光看状态码无法与防盗链 403 区分）。
  - `UA_RETRY_STATUS = {400, 403, 429}`：值得换 UA 补发的码。
- **`apps/server/src/index.ts` 接线**：
  - 响应段：`passthrough-4xx` ⇒ `reply.code(res.status)` + 透传 `retry-after` / `x-ratelimit-remaining` / `x-ratelimit-reset` + **上游 body**（GitHub 的限流 message 比我们的信封更有诊断价值）；`gateway-502` ⇒ 仍 `UPSTREAM_xxx`。
  - **Referer 阶梯**：`isRateLimited` ⇒ `break`（限流换 Referer 无用，只白打一次并把枯竭配额再扣一次）。
  - **UA 兜底（`#367` 扩展）**：条件由「仅 400」→ `UA_RETRY_STATUS`（400/403/429），但 `isRateLimited` 时**不补发**。
- **对既有场景安全**：图片/媒体代理的消费方是 `<img>`/`<video>`，**不读状态码**；只有脚本类调用方关心 ⇒ 透传是净收益。

### 验证（全部真跑）

- **单测**：新 `proxy-status.test.ts` **8/8**（4xx 逐个透传 · 5xx 仍 502 · `<400` pass · 429/remaining=0/数组形态 · 403 未耗尽≠限流 · UA_RETRY_STATUS 边界）。server 全量 **102 个 / 101 pass**（唯一 fail = `login-window.test.ts` 的 Preferences「Crashed vs Normal」，**与本次改动无关**：它用真 Chromium、耗时 109s、属环境时序抖动，见 `#316` 同类）。
- **临时实例 3498**（新 bundle，独立数据目录 `/f/.tmp-r3-data-378`）curl 四态：
  | 场景 | 旧行为 | 新行为（实测） |
  |-|-|-|
  | 上游 404 | 502 | **404** ✅ |
  | 上游 403 限流（`x-ratelimit-remaining:0`） | 502 | **403** + `x-ratelimit-*` + GitHub message ✅ |
  | 上游 429 | 502 | **429 Too Many Requests** ✅ |
  | 上游 500（对偶） | 502 | **502 `UPSTREAM_500`** ✅ |
  | 正常 200（对偶） | 200 | **200** ✅ |
- typecheck `@yuedu/server` **0 错**；server bundle 18.1MB（patch 3/3）。

### 待验 / 后续

- 用户重启 3000 后：momoa.cc.cd「测试版」卡片应显示 GitHub 的真实状态（限流时是 403/「API rate limit exceeded」，**不再是 502**）。**根治限流仍需用户侧**（限流按 IP；可用 GitHub token 或错峰）—— 本条修的是**状态码语义**，不是配额。
- **`#378` 改 `apps/server` ⇒ 需重启 3000**。**回主线：`#212`。**

---

## 第十五批（`#212` Step 1，2026-10-09）：本地书增强 · 四项低成本先落

### 缘起

主线回到 **`#212`**（本地书增强，Phase 4 残项，6 个子任务）。用户拍板**按四步走**：
Step1 低成本四项 → Step2 epub 图片通路 → Step3 zip 批量导入 → Step4 mobi/PDF；
大格式取舍「**先做 UMD，PDF 优先，mobi/azw3 也要做（先挂账），移植优先**」。
本批 = Step1 的四项：**⑥ tocUrl 净化 · ⑤ 超长章节拆分 · ④ 每章字数 · ②a UMD**。

### ⑥ txt `tocUrl` 净化（`sanitize.ts` 新建）

- **上游取证**：`TextFile.kt:578 evalJs()` 用 Rhino `eval(jsStr, bindings)` **真跑 JS**（绑 `result`/`index`/`prevTitle`/`prevLength`/`lastVolumeTitle`）。
- ★ **关键发现**：实测上游 26 条内置 `TocRule` 的 `replacement` 字段**全部为空串** ⇒ 默认行为本就是「不净化」。
- **本仓口径（刻意不 eval，铁律 4「不执行外来脚本」）**：只做**受支持纯表达式子集** ——
  `@replace:<正则>@<替换>` / `@replace:<正则>` / `@trim` / `@all` / 空串，多条用 `\n`/`;` 串联。
  `parseSanitize(expr)` 不支持时返 `null` ⇒ **保留原标题** + `warnOnceSanitize` 留痕（不是丢掉标题）。
- 组引用 `$0`/`$N` 由 `expandGroupRefs` 展开（JS 原生 `replace` 不认 `$0`）；`captureGroupCount` 词法扫描数捕获组（识别 `\` 转义与字符类，`(?:`/`(?=`/`(?<=` 不计）。
- `TxtTocRule` 接口补 `replacement: string`（26 条各补 `''`）。

### ⑤ 超长章节自动拆分（`txt.ts splitLongChapters`）

- **上游语义**（`TextFile.kt:369`）：章长 > `maxLengthWithToc = 102400` ⇒ 原章**退化为 `isVolume=true` 卷名**
  （`end = start`、标题保留），正文区间改用无规则分章切（10KB 一档、尽量切在换行处），
  子章标题 `"$lastTitle(${index + 1})"` 即 `原标题(1)(2)…`。
- `parseTxt(buf, charsetHint?, splitLongChapter=false)` 新增第三参数；`buildChapters(text, marks, splitLong)`。

### ④ 每章字数

- epub 曾硬编码 `const totalWords = parsed.chapters.length ? 0 : 0;` ⇒ 新增 `epubChapterWordCounts()`
  逐章复用 `readEpubContent` 同一遍历统计（单章读不出 ⇒ 0）；`ImportLocalBookOptions.epubWordCount !== false` 控制。
- UMD 章字数 = 去空白字符数（`wordCountFormat`）。

### ②a UMD 支持（`umd.ts` 新建，零依赖自研）

- 上游对应 `UmdFile.kt` + 第三方 `me.ag2s.umdlib`（Java，933 行）。**自研而非移植**（结构简单、少一个要审计的依赖，取舍同 epub）。
- 格式：魔数 `89 9b 9a de` → 主块（`#` + 2B LE type + 1B flag + 1B len+5）+ 附加块（`$` + 4B checkNum + int32 len+9）。
  正文 = 多个 zlib 分片解压后拼接，再按 type 131 的**字节偏移**切章；`0x2029` → `\n`。
- **踩坑（已修，写进 notes）**：
  1. 主块读 checkNum 后**必须把块内余量跳完**（type 129 的正文就在余量里），否则游标错位、后续块全不认；
  2. 标题块 `[1B 长度][UTF16LE]` 的**长度是字符数 ⇒ 字节数 = 长度 × 2**；
  3. 正文压缩是 **zlib 头**（`inflateSync`），**不是** epub 的裸 deflate（`inflateRawSync`）。
- 接线：`SUPPORTED_LOCAL_BOOK_EXT` 加 `.umd`；`importLocalBook` 新增 umd 分支（`charset='utf-16le'`、章行 `url='u:'+i`、`start/end` 字节偏移）；
  `readLocalBookContent` 新增 `asUmd()`；barrel 导出。

### 验证（全部真跑）

- **单测**：`local-book.test.ts` 新增 6 条 UMD 用例（自造最小 UMD writer fixture：头部/标题/作者/type11/type129/type131/type132 标题块/type132 zlib 正文片）
  ⇒ **30/30 全过**（含防空转：切片拼回必须逐字等于原文）。
- `@yuedu/core` typecheck **0 错**。
- 前端 `ShelfView.vue` 的 `accept` 加 `.umd`、提示文案改「支持 txt / epub / umd」；`pnpm --filter @yuedu/web build` 重建 dist
  ⇒ 产物 grep 到 `.txt,.epub,.umd`（新符号确已进包）。
- `pnpm check:docs` **超标 0**。
- ⚠️ 服务端 `importLocalBook` 已支持 `.umd`（无后缀白名单，靠 core 校验）⇒ **需 `sh apps/desktop/build-server.sh` + 重启 3000 才能导入 UMD**。
- **待办**：Step2 epub 图片通路 · Step3 zip 批量导入 · Step4 mobi/azw3（挂账）+ PDF（优先）。

---

## 第十六批（`#212` Step 2，2026-10-09）：epub 内嵌图 + 封面

### 拍板（用户二选一已定）

- 正文内嵌图 → **复用 html 通路**（带 `<img>` 的正文作为 `html` 返回，复用 `#308` 的 `<iframe srcdoc>`）。
- 内嵌封面 → **导入时抽出存 blob**（一次抽取永久可用，不依赖原文件还在）。

### 设计要点

- **含图章才出 `html`**（与 `paragraphs` 并存）：无图章不出 `html` ⇒ 继续走段落渲染，字号/行距/高亮全保住。
  前端判据 `isHtmlChapter = !!r.chapter?.html`（`#352` 规定「html 存在时正文分支优先」）。
- **图片地址** = 根相对 `/api/local-books/asset?bookUrl=…&path=…`（同源）。core 不认识 HTTP，
  只接受抽象 `toAssetUrl(zipPath)` ⇒ 通路可测、可换后端。
- **iframe 内图片两道坎**（都必修，缺一图裂）：
  1. `abs()` 对 `/api/…` 抛错（srcdoc 的 `baseURI=about:srcdoc`）⇒ 首字符 `/` 直接拼 ORG；
  2. `prox()` 无条件改写为 `/api/proxy?u=…` ⇒ 见 `ORG+'/api/'` 前缀原样返回。
     **只改 resource bridge，NET 桥保守不动**（`#375` 刚定过界，别越权）。

### 与上游的关键差异（刻意）

- 上游 `HtmlFormatter.formatKeepImg` = 「**只留 img、文字全丢**」；本仓 = 「**留文字也留图**」。
- 净化：去 `script/style/title/rp/rt` + **所有属性**，只留 `img` 的 `src`/`alt`。
- ★ 外链图判据 `/^[a-z][a-z0-9+.-]*:/i` ⇒ 丢弃。**必须有**：否则 `normaliseHref` 会把
  `https://a/b.png` 拼成 `OEBPS/Text/https:/a/b.png`（假路径，asset 端点必 404）。

### 封面落点语义（别混）

- 内嵌封面 = **源封面** ⇒ 写 `coverUrl`（**不是** `customCoverUrl`）。
- `displayCover` 优先级 = **persisted > custom > coverUrl** ⇒ 用户自选封面仍压得住；
  清除自定义后自然回落到内嵌封面。
- blob key 独立：`localcover-<sha256(bookUrl).slice(0,32)>`（**不复用** `coverBlobKey`，
  否则重新导入会覆盖用户刚选的封面）；条件 `!existing?.customCoverUrl`；失败只 `console.warn`，不阻导入。

### 改动面

- **core** `local-book/epub.ts`：`EpubReader.bytes()`（二进制缓存**不与** `text()` 共用一张表）+
  `names()`；`sanitizeEpubHtml(html, baseHref, toAssetUrl)`；把遍历抽成 `epubChapterHtmlParts()`
  （**返回 href 是必须的**——图片相对路径按源文件解析）；`readEpubContent` 改为其上 `flatMap`；
  新 `readEpubChapter()`（返回 `{html,hasImage}`）/ `readEpubAsset()`。
- **core** `local-book/index.ts`：`readLocalBookContent(buf,book,ch,{assetUrl})` 返回 `html?`；
  铁律 3 判据改 `!paragraphs.length && !html`；barrel 补导出。
- **server** `index.ts`：content 端点回 `html`；新 `GET /api/local-books/asset`（只服务 `.epub`，
  越界 400、缺失 404、`NOT_EPUB` 400、`private,max-age=3600`）；导入端点抽封面存 blob。
- **web**：`html-shell.ts` 两道放行 + `STYLE` 的 `img` 居中限高（`max-height:90vh;object-fit:contain`）；
  `user-data.ts` / `book-fetch.ts` 透传 `html`。

### 验证（全部真跑）

- **单测 36/36**（新增 6 条：`PNG_1PX` 真字节、`epubWithImages()` fixture、外链图丢弃、
  无图章不出 html、`readEpubAsset` 字节完全相等、`coverHref` 可取字节）。
- typecheck：core(tsc) / server / web(vue-tsc) 全 **0 错**。
- **端到端冒烟（临时实例 3499）四项 PASS**：
  `IMPORT 200 format=epub coverUrl=/api/blobs/localcover-e0456a91…` ·
  `CONTENT 200 hasHtml=true`（html 含 asset 地址）·
  `ASSET 200 ct=image/png equalPNG=true`（67 B 逐字节相等）· `COVER 200 ct=image/png`。
- 前端 dist 重建（旧 dist `mv` 出仓库再删）；产物三道放行判据均 grep 到。
- `pnpm check:docs` **超标 0**。

### 待办

- Step3 压缩包批量导入（zip 零依赖，可复用 epub 的中央目录读取器；rar/7z 需原生库 ⇒ 先只做 zip）。
- Step4 mobi/azw3（移植优先，允许引 npm 包）+ PDF（优先，纯图片渲染走漫画通路）。
- ⚠️ **服务端 + 前端都改 ⇒ 需重启 3000**。
