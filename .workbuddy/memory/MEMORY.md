# 项目长期笔记（速查 · 铁律 · 硬约束）

> 详版：`docs/live/agent-notes.md` → 14 个 `notes-*.md`；`backlog.md` = **编号唯一源**（下一可用号见表头）；`project-status.md` = 状态。
> 本文件只留「结论 + 编号」，论证一律在 `notes-*` / `topics/` / `logs` / git 历史。

## 项目
插件式解析引擎（Legado 书源 / AppleCMS 影视 / RSS 订阅）；Electron 与 Web 自托管**共用一个 Fastify 服务**。
TS / Node ≥22 · Vue 3 · Fastify · pnpm。仓库 `F:\yuedu_PC`（本地 git，**无远端**）；参考源码 `F:\legado`（**不入库**）。

## 三条铁律
1. **不猜测、不虚构**：字段/默认值读源码逐条提取；第三方能力查文档；别把旧结论当事实。
2. **不做「源报错才修」**：先归因到**缺陷类别**、修对**整类**；判「站点侧」前必须引擎内复现。
3. **兜底必须留痕**：catch 兜底必须 `warnOnce`/可观测。

## ★ 交付纪律
- **改服务端**：改码 → `sh apps/desktop/build-server.sh` → 临时实例冒烟 → **告知重启 3000**（无热更新）。
- **只改前端**：`pnpm --filter @yuedu/web build` 重建 dist，**不用重启**。⚠️ 曾两度写反。
- `build-server.sh` 不碰 web dist；vite 要 `host:true` · curl 本机 `--noproxy '*'` · 改 `.vue` 模板必须 build · 沙箱拦批量删除 ⇒ 重建 dist 前 `mv` 旧目录出仓库。

## ★ 协作要点
- **编号唯一源 = `docs/live/backlog.md`** ⇒ 报编号；不新建分支（全 main）；支线完成即归档 + 写明回主线编号。
- **每轮小步提交**；行尾自检 `git diff --numstat`；提交信息里的数字必须先真跑过。
- **收尾同步五处**：backlog · changelog · project-status · daily memory · 本文件。
- **3000 归用户**：冒烟一律临时实例（换端口 + 数据目录副本 + BOOK_DIR/CMS_DIR 全带）；**禁 taskkill node.exe**。

## ★★ 高频坑速查

### 通用 / 工程
- ★★★ **同一判据写两处必然漂移**（#247/#312）⇒ 抽唯一实现。★ 别发明判据：上游「是不是书源」唯一判据 = `bookSourceUrl` 非空。
- ★★★ `grep -c "^not ok"` 在 `pnpm -r test` 恒 0 ⇒ `grep -an "not ok"` 或读尾部 `# fail N`；root test = `pnpm -r test` ⇒ 嵌套双跑，判失败以**单包隔离复跑**为准（#309）。
- ★★ 读中文一律 Read/node（#263）；验 bundle 文案只认 `\uXXXX`；模板串源码注释禁反引号；源码注释写字面的 script 闭合标签 ⇒ **SFC 提前切断**，症状 = vue-tsc 前面函数引用后面定义名 Cannot find + no default export（#308，两犯）；块注释别出现 `*/`。
- ★★ 禁 execFileSync/spawnSync（EBUSY 输出空）⇒ 异步 spawn；别在仓库 tmp/ 建 SQLite ⇒ 卡 migrate()（无报错）；Git Bash /tmp ≠ Windows ⇒ cygpath -w。
- 「typecheck 0 错」写明跑了哪几包（#264）。★★ **保留原行尾**，判据 = `git show HEAD:<f> | od -c`；混合行尾文件经 Edit ⇒ 整文件被翻转（#328 实证）。
- ★★ `/api/run` 白名单字段：新字段必须显式加进解构 + Body 类型，否则静默丢弃（#306 三踩）。★★ **502 先读响应体**：`/api/run` catch 分支**自己回 502**（信封 `{error:"CODE@stage", detail:{input}}`，**无** `error.code` 字段 ⇒ 断言用 `/^NETWORK/`+`detail.input`）。
- ★★ KV 300ms 防抖 ⇒ 进程被杀就丢；「配套标记」绝不能挂 KV（#238）。
- ★★ 判「功能没生效」先量跑的是哪一份（#239）；「bundle 已重打」≠「含最新改动」⇒ 拿**本轮新符号** grep 产物（#318）；「假死」看 `/api/diag` 的 blocks（#194）；文档与实际相反先信文档查为什么（#246）；冒烟挑源按 **raw 字段**别按名字猜。

### 数据 / 契约
- 类型放 `@yuedu/core/contract`；运行时值也走深路径入口（#266）。
- 源唯一键 = `id` = `bookSourceUrl` 规范化；`ShelfBook` 无 lastRead（是 durChapterTime）；源文件形态 = `{version, sources:[{id,kind,name,raw,state}], removed, states}`。
- 列表项作者在 `payload.author`（顶层恒空）；本地书 bookUrl 前端算、正文不落库（#202）。
- ★★ **`#217` 本地书 `originName` 自洽性**：`originName`（拼路径 + 判格式）**前端契约里没有** ⇒ 任何前端写库都冲成空。判据**唯一实现** = `normalizeLocalBookOriginName(book)`（空⇒由 `bookUrl` 反推；非空不动；非本地书不碰；返新对象），服务端**所有写书路径**都过它。★★ 旧代码两处在兜底前用了它：① `asset` 先判 epub ⇒ 真 epub 回 400；② `content` 传原样 `book` 给 `readLocalBookContent` ⇒ 空判据落「先 txt 后 epub」试探 ⇒ **正文出 zip 二进制**（`asTxt()` 对 zip 字节**不抛错**，「试探成功」= 把二进制当文本切 —— #312 教科书例）。已删该试探分支 ⇒ 未知后缀**明确抛错**。★ 取证手法：**raw SQL 直改** `originName=''`（绕过所有端点）最脏。：`core/local-book` 纯解析；后缀 `SUPPORTED_LOCAL_BOOK_EXT` = txt/epub/umd（**靠 core 校验，服务端无后缀白名单**）。UMD 三坑：① 主块读 checkNum 后**必须跳完块内余量**（type129 正文就在余量里，不跳 ⇒ 游标错位、章节恒空）；② 标题 `[1B 长度][UTF16LE]` 的**长度是字符数 ⇒ ×2**；③ 正文是 **zlib 头 `inflateSync`**，**不是** epub 的裸 deflate `inflateRawSync`。Step2 已交付：epub 含图章**顺带**出 `html`（无图章不出 ⇒ 保住段落渲染的字号/高亮）；图片走根相对 `/api/local-books/asset`（core 只接抽象 `toAssetUrl`）；★ iframe 内图片两道放行必修 —— `abs()` 见 **`/api/` 前缀**拼 ORG（srcdoc `baseURI=about:srcdoc` 会让 `new URL` 抛；**判据只认 `/api/`**，写成「首字符 `/`」会把站点根相对图错认成本服务的图 ⇒ 404）+ `prox()` 见 `ORG+'/api/'` 前缀原样返回（**只改 resource bridge，NET 桥不动**）；★ 外链图判据 `/^[a-z][a-z0-9+.-]*:/i` 丢弃（否则 `normaliseHref` 拼出 `OEBPS/Text/https:/a/b.png` 假路径）；★ 内嵌封面写 `coverUrl`（源封面，**非** customCoverUrl），blob key `localcover-<sha256(bookUrl)>` **不复用** `coverBlobKey`（否则重导入盖用户自选封面）。mobi/pdf/azw3 于 Step4 全交付 —— **MOBI/AZW3**（`mobi.ts` 零依赖完整移植：PDB 全 BE / KF6↔KF8 判据 `version>=8` 或 EXTH `boundary` / 三种解压 / INDX-TAGX-NCX）；★★ **MOBI 头字段偏移一律相对 record0 起点**（`identifier@16`…`firstImageIdx@108`…`INDX@244`），**不是 `16+N`**（fixture 写错 ⇒ 封面取成 record0 字节头；造 fixture 必按此）；**PDF** 服务端只做结构（页数 + 每 10 页切章）、前端 `pdfjs-dist` 画 canvas，类型位 `image|local` ⇒ 走漫画通路，★ `isPdfChapter` **排在 `isComic` 前**（PDF kind 也是 image），章 `paragraphs` = 页标记地址（非真图）；`GET /api/local-books/file` 发整本字节（ETag⇒304）。★★ **本地书主键 = 契约层唯一实现** `localBookUrlOf(fileName)`（`contract/user-data.ts` 的 `localBookItemKey`+`encodeItemKey`）；前端 `local-book-key.ts`/`user-map.ts` 只**委派**；`defaultLocalBookUrl()` 历史返回 `loc_book://<名>`（**与前端算式不同** ⇒ 前端判「不在书架」）现已改调它。形态 = `loc_book%00{"fileName":"x"}`。★★ Step3 zip 批量：`local-book/zip.ts` = zip 读取器唯一实现；`archive.ts` 递归子目录 · 跳 `__MACOSX`/`._*`/`.DS_Store` · 单条失败不中断 · `maxBooks` 300 超**报数**；只做 zip（rar/7z 无纯 JS ⇒ 明确报错），**不支持 ZIP64**；服务端一次收包内部逐本（共用 `persistLocalBook`）。★ 冒烟 fixture 每章正文 **>1000 字**才被认成章（上游 `MIN_LENGTH`）。
- ★★ **`#228` 本地书「重开后取正文报 500」**：与 `#217` 同源（`originName` 被关浮层那次 PUT 冲空 ⇒ `localBookPath('')` **在 try 之外**抛 ⇒ Fastify 兜成**裸 500**，**无 JSON 信封** ⇒ 前端 `j?.detail` 取不到 ⇒ 只剩 `Internal Server Error`）；**当初疑「重开后 `bookUrl` 算错」是误判**（已验一致）。代码 10-03 `bb79d78` **已修**，backlog 漏同步状态 = 登记债 ⇒ **修了代码必须同步状态**。判据已抽到 `apps/server/src/local-book-file.ts`：`resolveLocalBookFile`（**契约：任何输入都不抛**，失败 `ok:false`+410+原因）· `localBookFileName`（供 `asset` 先判 epub）。★★ **`index.ts` 不导出任何东西（单体入口）⇒ 端点逻辑必须住在能 import 的模块里才测得着**，否则永远只是「手工验过一次」。★ **锁契约而非返回值**（bug 形态是 try 外的 throw，测返回值测不到）：穷举脏输入（7×12）+ A/B（去掉反推 ⇒ 5 fail）。★ `patch-bundle.mjs` 的 `fs\d?`/`require\d?` **只认个位编号** ⇒ 新增一个 `import fs` 的模块就涨到 `fs10` 失配 ⇒ 构建「命中 2/3」失败；已改 `\d*`。
- ★★ 照抄上游字段先核对（bgStr ⇒ bgImgPath 三件套；ARGB vs 白名单静默丢弃，#249）；「是不是我家的文件」把所有形态列全（#206）。
- ★★ **有兜底的函数不能反推判据**（#312）⇒ 断可观测后果；「字段数对不上」的失败先当真信号（#249）。
- ★★ 新引擎接入先核对前端 detail 传 payload 还是 id（#304）。
- ★★ #335：网页型订阅源判据**唯一实现** = 服务端 `source-caps.ts` `computeWebViewOnly`（只认 `singleUrl===true`，**别加第二条件**）；id 是有损规范化 ⇒ `publicSource` 下发 `url`。
- ★★★ **RSS 源站点在 `sourceUrl`**（legado/MacCMS 才叫 `bookSourceUrl`）⇒ 服务端 `srcSite` 必须**双读**（#369，只读后者 = 全部 RSS 源 srcSite 恒空）。referer 链：陌生 origin 的 explicit 是「非嵌页地址」要**降级试错**（链=[headerRef,srcSite,explicit,asset]，headerRef 永不降级、同 origin 保持权威单发）；解析站「回落首页」是 **200** ⇒ 只盯 4xx 白名单永远判不出回落（#369）。
- ★★ 代理默认 UA=手机 ⇒ 蓝奏云类 **WAF 按 UA 分流**整类 400（手机 UA 302→lanzoum 400、桌面 UA 200）⇒ referer 阶梯跑完仍 400 且 UA=默认 ⇒ 桌面 UA 补一发（只一次、只对 400、源自定义 UA 不补，#367）。
- ★★ 改上游求值入口先扫「谁在用」+「几条路径」⇒ 单边改 = 与 worker 路径分岔（#309/#313）；「L1 与 worker 一致地错」≠「对」。
- ★★★ **setup 里 `watch(computed)` 建立即求值 getter**（非 immediate 也拿 oldValue）⇒ getter 链前向引用未声明 const = **TDZ ⇒ 渲染树静默中断**（`.se-mask` 消失、store 一切正常，#374 探针抓的）。typecheck 不报（闭包内）、SSR 实验测不出（SSR 跳过 watch）⇒ setup 内声明序纪律：**被 watch/被引用的 computed 其依赖链必须全部声明在前**。
- ★★ discover store `buckets` 键 = route.meta.kinds[0]（书院=`legado`/影院=`video`?/RSS=`rss`），**不是** 'books'；影视向书源（麻豆类）发现页混 `kind:'video'` 卡片 ⇒ `openDetail` 分流 vod 浮层（无 `.rd-head`）⇒ UI 探针点卡片前必须 pinia 对位挑非 video 卡（#374）。
- ★★★ **同一 id 可在列表里出现多次**（导入合集里同一个站出现两次；`deriveId` 只认 `bookSourceUrl`）⇒ ① **勾选状态绝不能按 id 存**，要用**行下标**；② 「内容是否等价」唯一判据 = `sameSourceRaw`（递归**键名升序**串化，`JSON.stringify` 保留自身键序会满屏假「更新」）；③ 下标能对齐的前提 = 预览与提交两端**都从同一份文本**各自解析（同序）（#351）。
- ★★★ **勾选状态别存「反集」**：默认勾选集是全集真子集时，反集**只能减、加不回来** ⇒ 症状 = 「点某行没反应」「全选无效」「复选框被原生翻转但模型没变」。存**显式已勾选集**（#351）。

### 界面 / CSS
- ★★★ 「只有 X 不生效」⇒ 先查 X 个体数据（#248）；v-if 藏元素前问「是不是唯一出路」（#247）；「能点但不能用」也是缺陷（#298c）。
- ★★★ **过渡态标志会被下游 setter 吃掉**（#366 三轮才中）：`directRead=true` 后调 `openDetail` ⇒ 内部 `reset()` 清掉 ⇒ 必铺详情页 ⇒ **先调用、后武装**（Vue 批处理保首帧前就位）。
- ★★ 沙箱 srcdoc 的存储 API 抛 SecurityError ⇒ 唯一实现 `html-shell.ts buildStorageShim`（ls/ss/cookie 内存垫片，**运行时自门控**：先 try 真访问，抛错才 defineProperty；Chromium 沙箱里 localStorage configurable:true 可覆盖，#364）。
- ★★ 壳层桥脚本里所有 `setInterval` 必须 `if(t&&t.unref)t.unref()` 守卫 ⇒ node 测试宿主否则挂死（#345b 起 web 全量从未跑通，#364 批附带修复后首通 367/367）。
- ★★ **真浏览器探针 URL 必须带 hash 路由**（`/#/discovery/rss`）：不带 `#` 会被重定向到 `#/`，query 不进 vue-router。
- ★★ 门控唯一实现（#310）：前端 source-gate.ts · 服务端 source-caps.ts；禁用搜索 ≠ 源管理页消失；RSS 无「发现」。
- ★★★ 绝对定位治重叠只做一半 = 新 bug（#250）⇒ 正文等高 padding 两视图共用；同 z-index ⇒ DOM 靠后者画上层。
- ★★★ background-image 无独立 alpha ⇒ 图片独占一层 + opacity；上游 CSS 抄「整条链」；子节点透明别用 inherit。
- ★★★ **「重置后又被盖回来」= 在途响应竞态**（#371）⇒ 重置必须 abort + `seq++` 作废（`resetToWebOnlyCard`），否则上一个源的 explore 响应回来把残留写回。webViewOnly 源交互 = 点源行**只选中**+右侧单卡片（payload.link），点卡片才 openWeb（openDetail `#356` 分支接住，别另写打开逻辑）。
- ★★ **关闭语义分层 `closeTopLayer`**（#370）：正文层关闭/Esc/点背景 = `reset()` 回详情层（detail/目录保住），详情层 = `close()` 整关；`webDoc`（openWeb 网页即正文，详情是合成的）时整关——别落到空壳详情页。
- ★★ flex 靠右 ⇒ margin 写组件根元素（#245）；column-* 百分比静默失效 ⇒ JS 量一次写 inline（#253）；「布局完成后量」⇒ nextTick+双 rAF；浮层必须「量」（#255）；静态资源断言 Content-Type（#249）；border-style 是四边简写。

### 引擎 / 净化 / RSS
- ★★ JSONPath 三条语义（#309）：getList（非数组抛→空）· getStringList（非 List 走 toString）· getObject/getElement（ctx.read 原文）。
- ★★★ getElement 两种返回形态（AnalyzeRule.kt:384-414）：Json → **原值**；Css/XPath → **整列表**。本仓 CSS 叫 'Default'；判空列表用 size() 不是 .length（#313）。
- ★★ 净化/替换：绝不 `new RegExp(p,'g')` ⇒ `compileRuleRegex()`（ICU \w 含中文，#252）；`\b` Android 语义（#259 已修**别改回**）；`$N` 走 `expandJavaReplacement`（#257）；JS 无超时 ⇒ 后果兜底（删 >50% 且 >200 字 ⇒ 不采用 + warnOnce）。
- ★★ `@js:` 沙箱：with(Proxy) 外套 IIFE（#257）；bindings 只传 source/baseUrl/page/key/result —— 传 java: env.javaExtra 会**遮蔽** Proxy（#211②）。
- ★★★ RSS sortUrl 是「分类表」（#307）：`分类名::url` ⇒ 整段当 URL 必 0 条；发现页两步 = home 回分类 ⇒ `category{filters:{explore}}`；singleUrl ⇒ singleUrlOnly（#318）；**`,{options}` 尾巴 method/body/headers 必须生效**（#328 ⇒ core url-prep 唯一实现 `buildFeedRequest`）；正文三通路 = description → ruleContent → 抓 link 页。
- ★★★ 订阅源正文 = 完整 HTML（#308）：`UnifiedContent.html` + iframe srcdoc（v-html 不执行 script）；取含 script 的 HTML 必须 `@all`。
- ★★ **正文 iframe 跨域通路（#326）**：源作者脚本在不透明 origin iframe 里 fetch/XHR 全被拦 ⇒ `html-shell.ts` 唯一实现：覆写 fetch/XHR 转 `/api/proxy`（防重入）+ 按需注入 hls.js `?url` 资产（脚本用 Hls API 却没自带库；Chromium 无原生 HLS）；`/api/proxy` 对 `Origin: null` 回 ACAO（无凭据只读资源端点特例，/api 白名单不动）。
- ★★ **静态缓存头（#323）**：index/SPA fallback/无 hash 资源 ⇒ `no-cache`；`assets/<name>-<hash>.<ext>` ⇒ immutable（判据唯一实现 `web-dist.ts:staticCacheControl`）⇒ 防「服务端已更新、浏览器持旧版」整类。
- ★★ `getLoginInfoMap()` 公共能力（BaseSource.kt:257）⇒ stub 缺它 ⇒ 分类退化；Rhino 把 Map 桥成可 ["键"] 对象 ⇒ L1 返 JS Map 方括号恒 undefined ⇒ 两路径分岔；源桩补 bean **属性**不只方法（#319）。
- ★★ 「对整类生效」必做两件事：真数据 A/B（判据含**方向**）+ 对偶断言；功能面交付必须跑「真数据 × 真语料」。
- ★ GBK 源「搜索恒 0」= 引擎缺陷（#197）；判「源真坏」只看硬证据（DNS/拒连/重置/证书/404·410）；批量纪律见技能 yuedu-batch-baseline；能力位清点机器化 `pnpm check:caps`（#317）。

### 探针（技能 yuedu-ui-probe）
- ★★★ body{overflow:hidden} ⇒ 滚动归 .omni-content，scrollBy 恒 no-op ⇒ scrollIntoView（#190）；验「能不能点」必须真 CDP 鼠标；合成 click 冒泡到 document 收起浮层（#297）。
- ★★ 判 inline 残留读 el.style.x；断言写语义；**探针禁并行**；pageSrc 只序列化被调函数 ⇒ 辅助函数内联；探针正则会采到自己注入的 script 字面量 ⇒ 数 DOM 用 document.images + postMessage。
- ★★★ 别用假值验真机制；诊断数据别页面侧 slice；sandbox iframe 是 opaque origin ⇒ **父页也读不到 iframe 内部** ⇒ 断言脚本注入 srcdoc 内部 + postMessage（#308/#326 两犯）。
- ★★ CDP 连 target 级 ws、命令不带 sessionId；`/json/new` 用 PUT；Node 内置 WebSocket **无 .on()**（用 addEventListener）；临时实例 run_in_background；探针改真数据 ⇒ 先拷副本。★ **沙箱 srcdoc iframe（脚本已跑起来）= OOPIF 独立 target**（`/json/list` 见 `type:'iframe',url:'about:srcdoc'`，直连其 ws = iframe 内全量 JS/DOM/Network，#375 实证；「srcdoc 无 CDP target」旧结论在当前 Chrome **不成立**）；`Page.setDocumentContent` 会**重置文档** ⇒ 顶层 hook 必须随 HTML 一起铺，壳产物进 `iframe.srcdoc`（保真形态，#376）；探针 DOM 操作走 `contentDocument`。
- ★ 真值轮询等落盘；「没发生」配同时刻阳性对照；验滚动/溢出压小视口。
- ★★ **同源宿主页 + iframe 是最省事的 UI 探针**：把宿主 `.html` 放进 `apps/web/dist/`（服务端 `/*` 会直接送该目录下的任意文件），iframe `src="/#/<route>"` ⇒ **同源**，父页可直读内部 DOM 并真点击（`file://` 父页 + `http://` iframe 是跨域，读不到）。
- ★★ **选择器必须限定容器**：`.tbl tbody` 这类通用类名在列表页**也是主表格**的 ⇒ 全局查询一次捡进 677 行（限 `.dlg` 内）。**「重复」基准数据必须取被测实例的当前内容**，拿仓库 `data/` 里被上一次冒烟改过的副本当「原样」会判不出重复（#351）。

### 环境 / 桌面端
- 本机起不了子进程 ⇒ L1 java.ajax 恒空（**先当环境**）；沙箱拦 reg.exe/Add-Type；PS 输出 Out-File 落盘再 Read；长驻 run_in_background。
- ★★ 沙箱起不了 Electron（#209）⇒ 验证阶梯：desktop-lib.js 单测 + 桩真跑 + 真机自检 probe-209。
- ★★ 临时实例必须带全 BOOK_DIR/CMS_DIR/DATA_DIR/KV_FILE（#302）；副本冒烟 finally **别 rmSync**（Windows 删数千文件挂十几分钟）。
- ★★ **双栈 DNS + IPv6 出口不通 ⇒ undici 挂死 10s**（4 地址整体超时；Cloudflare 站超时假象，#332）⇒ 探针临时实例带 `NODE_OPTIONS=--no-network-family-autoselection`；用户侧修复待办（backlog #332）。
- ★ 桌面三层 main.js / desktop-lib.js / preload.js（白名单桥）；重打包 `-c.directories.output=<新目录>`；exe 时间戳 ≠ 代码新鲜度。

### docs
- ★ check:docs 口径 = 非空白字符，live 容忍 5000；logs 豁免（最新 8000）；logs 命名 agent-changelog-<日期>.md（同日多批 -2/-3，只追加）。

### 前端 bundle / 媒体契约（#352/#376）
- ★★★ 前端从 @yuedu/core **index 导入运行时值** ⇒ node:fs/undici 拉进浏览器 bundle（rollup `copyFileSync is not exported`，实测）⇒ 运行时值走**零依赖叶子模块 + exports 窄子路径**（`@yuedu/core/media-shape`，仿 ./contract 先例）。
- ★★★ **html+media 并存契约**：RSS 媒体判据唯一实现 = media-shape.ts `bodySelfPlaying`（真调 Hls API/含 iframe = 自带播放通路 ⇒ 只回 html；裸 video 直链才 html+media 并存）。前端**禁止自动跳播放器**：浮 .rd-sniff 嗅探条 → 点击 openDirect 新开浮窗 → 关闭回正文。
- ★★★ **iframe 内桥的判据注入**：`fn.toString()` 不可行——编译产物引用被压缩器**重命名的模块级标识符** ⇒ iframe 内 ReferenceError ⇒ 判据以**值**注入（正则 `.source` JSON.stringify → 桥内 `new RegExp(src,'i')` 重建；胶水组合注释声明与唯一实现同步）。TS 单引号串写桥内正则：`\/\/` 解析成**裸 `//`** 提前终止正则（Unterminated group）⇒ 必须写 `\\/\\/`（#376 实证）。
- ★★★ **LIVE 媒体观察桥（#376）**：`navSniffMedia` 是静态快照 ⇒ 页内切集不跟随 ⇒ `buildLiveMediaBridge` 在 iframe 内观察 video/audio/iframe 实际挂载地址（MutationObserver+轮询），**unproxy 还原 RES 桥写回的绝对 proxy 地址**（正则前缀可选匹配；首扫由 RES 改写 mutation 驱动）；direct 会话 `openDirect` 可带 items（选集）+`followDirect`（跟随）；`watch(frameDoc)` 清空必须在 NAV 区后（TDZ）。
- ★★★ **CORS 预检死区（#375）**：Fastify CORS hook 白名单外 **204 短路但零 CORS 头** ⇒ 非简单头（如 X-Requested-With）预检必败 ⇒ 站点回调静默不执行。特例出口 = `cors.ts corsPreflightFor` **范围钉死**（OPTIONS × Origin:'null' × /api/proxy，ACAH 回显 ≤256 字符）；白名单与 `'null'` 通用放行红线不碰。
- ★ headless shell 探针：沙箱内要 `--no-sandbox`；`/json/new?url=` 不生效 ⇒ 显式 Page.navigate；CDP 点击坐标超视口静默落空；fixture 服务器必须 run_in_background（Bash & 随命令被杀）。

### 站点浮层 / TLS（#377）
- ★★★ **站点浮层落点**（#377①）：HTML 正文 iframe 被撑到**内容全高** ⇒ 子文档 `innerHeight`=全高 ⇒ layui `layer.open` 按文档高算「居中」⇒ 浮层落在**文档中段**（几何 bug 非 CSS bug；opaque iframe 内**看不到父页视口**）。两层修：壳层 `LAYER_FIX_CSS`（`top:0!important` + `translateY(var(--yuedu-vp-top))`，`!important` 压站点内联）+ 视口偏移桥；父页算 `frame.getBoundingClientRect().top - scroller.getBoundingClientRect().top`（**不用 scrollTop** ⇒ 滚动中/后都对）。★★ `position:fixed` 浮层的 `top` 是相对 **iframe 自身盒子**（全高）的坐标，不是视口。★★ 报文到达时 iframe 仍在重排 ⇒ 一次推送不够，需 `120/360/800ms` 追平。
- ★★★ **播放列表整表**（#377②）：MCS `ruleContent` 自产播放器 ⇒ 每集 `<button data-url="直链">`（非 `<video src>`）⇒ 旧 LIVE 桥只跟随当前集。修=桥二段扫「带媒体直链的元素」属性表 + `abs(unproxy())` 后 core `media-shape.like()` **复核**（**不新增第二判据** ⇒ 噪声自然挡）；`seen` 存 `{u,t}` 带集名。
- ★★★ **AIA 追链**（#377③，`net/tls-aia.ts`）：★ `X509Certificate.infoAccess` 是**字符串**（`"CA Issuers - URI:http://…"` 逗号分隔），与 `PeerCertificate.infoAccess`（**对象 map**）**不同** ⇒ 按对象键取恒 `undefined`（补全静默失效）；唯一解析 = 正则 `/CA Issuers\s*-\s*URI\s*:\s*([^,\s]+)/gi`。★ 必须**递归追链**（每下载一张解析**它自己的** AIA，LE 新目录树 = leaf→YE1→Root YE→ISRG Root X2 四段，只追一层停在 YE1）；判停 = `normDn(issuer)` ∈ `tls.rootCertificates` subject 集。★★ `new Agent({connect:{ca:pems}})` **整体替换** `tls.rootCertificates` ⇒ 必须 `[...tls.rootCertificates, ...pems]`。
- ★ 站点自动化坑：layui 复选框**可见代理** = `.layui-form-checkbox`（点 `input` 无效）；yckceo「生成」弹层只在**全选**路径出现；站点多次自动化后**限流**；`undici` 在仓库根解析不到 ⇒ 探针放 `packages/core/` 下跑。

### 代理状态码（#378）
- ★★★ **`/api/proxy` 上游状态码映射**（`proxy-status.ts` **唯一实现**）：**4xx 透传真实码**（403/404/429…）、**5xx→502**、`<400` 正常。旧「`≥400` 一律 502」= **类别错误**：把「上游明确的拒绝」伪装成「中介故障（网关没拿到有效响应）」⇒ **读状态码的调用方判断错误**。典型：momoa.cc.cd「测试版」卡片直连 `api.github.com/.../releases`（未认证**限流 60/h/IP**）⇒ 403 被包成 502 ⇒ 站点脚本显示「获取失败 HTTP 502」。（`#367` 蓝奏云 UA 分流是**同形不同因**。）
- ★★★ **限流判据 = 读头不是看码**（`isRateLimited`）：GitHub 用 **403 + `x-ratelimit-remaining: 0`** 表达配额耗尽，与防盗链 403 **无法仅凭状态码区分** ⇒ 必须读 `x-ratelimit-remaining`（或标准 `429`）。限流时**换 Referer / 换 UA 都无用**（配额按 IP 记）⇒ 阶梯要 `break`，UA 兜底要跳过。
- ★★ **`#367` UA 兜底扩展**：值得换 UA 补发的码 = `UA_RETRY_STATUS {400,403,429}`（WAF 按 UA 拒的常见表达；GitHub 无 UA 即 403「Request forbidden by administrative rules」）；**仍在限流时不补发**。
- ★ 探针 GitHub API **会烧真实配额**（本轮 remaining 5→0）⇒ 限流类探针先记 `/rate_limit` 基线；`httpbin.org/status/<n>` 是稳定的状态码源（验 5xx→502 对偶用它）。

### 源登录 / 源变量（#354）
- ★★★ **「只在登录页选线路、无需弹浏览器」= 表单/源变量型登录**（禁漫天堂）：`loginUi` v1 静态行 → button `action` 调 `loginUrl` 脚本函数 → 函数**只 `source.setVariable`** 改 base url+shunt（**不写 Cookie/登录头**）→ `exploreUrl` 脚本 `eval(String(source.loginUrl))` 重建 + `JSON.parse(source.getVariable())` 取 `$$$.url` 当分类 base。`GET /api/sources/:id/login` 的 `kind=ui` ⇒ 别去弹 Chromium。
- ★★★ **「只改源变量」的按钮动作引擎判 `ok:true`**（`actionOk = !!loginAction`，跑通即成功）；判「真的登录了」不能看 `ok`，要看 `count`（Cookie）/`loginHeader`/`hasLoginInfo` —— 否则 UI 把「切线路」显示成「✅ 登录成功」。
- ★★★ **改了源变量要回写的两条通路**：引擎 `persistSourceState`→storage；**hub 内存映射**（`makeContext` 注入用的就是它）。`run()` 有 `syncSourceState`，**`login()` 曾漏**（只 `return engine.login(...)`）⇒ 抽 `syncSourceStateFrom(ctx,sourceId)` 唯一实现两路共用。
- ★★ **前端 `@changed` 要重算分类**（`DiscoverView`）：只刷登录标记 ⇒ 用户「返回刷新分类」看到旧线路的分类且**不报错**（静默失效）。修 = 刷标记 + `disc.reloadCategories(kind)`（保留输入态重跑 exploreUrl）。
- ★ `eval(String(source.loginUrl))` 是源自己的写法（把 loginUrl 当**函数库**复用到 exploreUrl）；`Get('url')`/`source.getVariable()` 读的就是这份 JSON。
- ★★ **「需不需要弹浏览器」三层判据**：① 静态 `core/login-model.ts` `classifyLoginUrl` → `LoginKind`（`needBrowser` 由 `BROWSER_API` 标注，**只是提示位、不是判据** —— `ui` 源里浏览器 API 常在无关函数命中，七猫误报）；② **形态早退** `core/login-flow.ts` `loginPlanEarlyResult`：`url`/`config-url` ⇒ `{ok:false, action:'browser', url}`（**引擎根本不跑脚本**）、`none` ⇒ `action:'none'`；③ **运行时兜底** `needBrowserFromError(msg)`（**只看错误本身**）+ `engine.ts` 读 `ctx.variables.get('__browserUrl')`（脚本真调过 `startBrowser(await)`/`webView` 时写入）。实测 485 源：`none 390`/`url 53`/`config-url 1`/`js 5`/`ui 36`（`uiV2` 0）。
- ★★ **前端收到 `action:'browser'` 要自动开窗**（对齐上游 `showBrowser(url)`）：原实现只弹提示 ⇒ 用户还得另找「打开登录窗口」按钮。开关判据**收进组件内部** `props.autoWindow ?? true`（别放调用方 —— `DiscoverView` 传了、`SourceManagerView` 没传 ⇒ 同源两入口行为不一致）。
- ★★★ **登录页排版 = `RowUi.style.layout_flexBasisPercent`（上游 `FlexChildStyle.kt`，小数比例：`1`=整行 / `0.25`=一行 4 个 / `0.2`=一行 5 个 / `-1F`=不设置）**，且上游 `SourceLoginDialog.kt` 所有行都进**同一个 `binding.flexbox`**（`addView`），**不是**「表单区 + 独立按钮区」。前端曾**完全丢弃**该字段并把 button 抽进 `.lg-actions` 等宽平铺 ⇒ 排版全乱。唯一实现 `apps/web/src/utils/login-layout.ts`：`loginRowStyle(f)` = `pct*100%` 落地 `flex-basis` + **`max-width` 封顶**（grow 并存必需，否则被拉满）；`isLoginRowFull(f)` = 表单控件/说明行恒整行 或 `flexBasisPercent>=1`。`SourceLoginDialog.vue` = **单一 `.lg-flex` 容器按 `fields` 原序渲染（含 button）**。

### `java.*` 网络语义与 `{{}}` 拼值（#387）

- ★★★ **`java.get` / `java.post`（及上游 `java.head`）不跟随重定向**：上游 `JsExtensions.kt:591/618/645` 是
  `followRedirects(false)`（注释「js实现重定向拦截」）—— 源脚本用 `statusCode()` **自己判 3xx**。
  而 `java.ajax` 走上游 `AnalyzeUrl`（`HttpHelper.kt:68 .followRedirects(true)`）**必须跟随**。两者不能混。
  语料 3 源 / 12 处用 `statusCode()`（📂m.miduxs `if(/^30/.test(...))`、📂97k.cc、📂˃̶͈ ꇴ ˂̶͈ 的 `TD()`）。
  实现两条通道都要改：L1 `syncHttp`（worker 内 `fetch redirect:'manual'`；curl 去掉 `-L`）+
  worker→宿主 `httpRpc(...,noRedirect)` → 宿主 `http` 分支 → `HttpRequestOptions.redirect` → `fetchOnceInner`。
  ★★ **Node/undici 的 `redirect:'manual'` 保留真实 3xx 状态码与 `Location`**（实测 301 + location；**不是**浏览器的 opaque redirect/status 0）。
- ★★ **`java.startBrowser` 的通知通道 `onBrowserOpen` 两个引擎都要接**：它写 `__browserUrl`（单值槽，登录流程读）
  + `__browserUrls`（列表槽，媒体兜底用）。RSS 侧曾**整条没接** ⇒ 订阅源登录按钮（`java.startBrowser(url,'密钥')`）
  既不开窗也不报错、一律落进 `ok = !!loginAction` 的「跑通即成功」。
- ★★★ **`{{expr}}` 是「把求值结果裸拼进规则文本」，只在字符串字面量里成立**（`"...?id={{$.comic_id}}"`，
  语料 **183 处 / 109 源**全这么用）。写在**语句位**必然非法：`{{TD()}}` 拼出裸 token（`💔访问出错💔` → 尖号就落在那字符上）、
  `{{eval(String(source.loginUrl))}}` 拼出**函数源码**（`()=>{…}`）。⇒ 语句位应该**裸写调用**（`TD(); eval(String(source.loginUrl));`）。
- ★★ **JS 源码位（`@js:` / `<js>` 段）的 `{{}}` 求值为非原始值（函数/对象）时不拼**（对齐 Legado `makeUpRule` 的 `null -> Unit`）：
  函数源码 / `[object Object]` 在 JS 源码位**必然**非法。`PlaceholderOpts.nonPrimitive='drop'`（缺省 `stringify` 零回归）。
  ★★ **落点是「第一次」拼值**：`getElementsInner` **没有** pre-pass，`const resolved = resolvePlaceholders(seg.rawRule, …)`
  那次就先把 `{{}}` 拼掉了 —— **只改后面 `prepared` 那次是空转**（实测：改完仍报同一个语法错，白跑一轮）。
- ★ 写这类锁测试时：**站点必须起在另一个进程**（同步传输会阻塞本进程事件循环 ⇒ 同进程 HTTP 服务必自锁，恒 status=0）。

### 登录对话框 / 正文链接 / java 桩（#388~#390）

- ★★ **上游登录对话框「✓」= 保存 + 跑 `login()` + 成功 `dismiss()`**（`SourceLoginDialog.kt:832-862`）：
  **失败不关**（留给用户改）、空表 ⇒ `removeLoginInfo()` + 关。本仓 UI 曾从不主动关 ⇒ 已修
  （判据：本次**无 `action`** = 全局 ✓ 按钮；**行按钮不关** —— 用户可能连点多个）。
- ★★★ **正文里的链接若命中本书章节目录 ⇒ 那是「换集」不是「跳转」**：壳层导航桥把**所有** `<a>` 点击
  拦下交宿主 `navGo`（整页换 srcdoc）。判据唯一实现 `apps/web/src/utils/chapter-link.ts`
  （`chapterUrlOf`：`url ?? payload.chapterUrl ?? payload.url`，与 `stores/reader.ts:1240` 同一套口径；
  `findChapterIndexByUrl`：**不看 scheme**、host 小写、path 去尾斜杠、忽略 fragment、相对 url 按候选 origin 补全、
  同 host+path 多章用 query 破歧义、对不上返回 -1 **不猜**）。换章后**必须 `resetNav()`**
  （`frameDoc` = 栈顶 doc ?? htmlDoc，栈不清会继续显示旧页）。
- ★★★ **同一对象字面量里同名键写两处 = 后写覆盖前写（静默死代码）**：worker java 桩的 `ajax`/`connect`/`post`
  各写了两份 ⇒ 「给前一份加参数」完全不生效。**护栏写法**：让锁走**运行时路径**断言每个 API 的可观测行为
  （如 `get/post/head` 必须带 `redirect=manual`、`ajax` 不带），重复键/死代码会直接红。
- ★★ **artplayer 不含任何解码器**：`dist/artplayer.js` 里 `hls` 命中 0；`customType` 是留给调用方的钩子
  ⇒ `mp4`/`mp3` 靠浏览器**原生**解码（无需库），**`m3u8` 必须 hls.js**（Chromium 无原生 HLS；Safari/iOS 才有）。
  引擎侧 `inferPlayFormat` 已认 m3u8/mp4(mpd)/audio(mp3,m4a,aac,flac,wav)。

## 索引
`docs/live/agent-notes.md` → 14 个 notes-* · `.workbuddy/memory/topics/` = 主题长文。
技能：legado-source-triage · yuedu-ui-probe · yuedu-batch-baseline · legado-entity-contract · numbered-backlog-workflow · pnpm-symlink-doctor · tool-echo-integrity。
