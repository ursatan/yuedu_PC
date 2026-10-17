# 项目长期笔记（速查 · 铁律 · 硬约束）

> 详版：`docs/live/agent-notes.md` → 14 个 `notes-*.md`；`backlog.md` = **编号唯一源**（下一可用号见表头）；`project-status.md` = 状态。本文件只留「结论 + 编号」，论证在 notes-*/logs/git。

## 项目
插件式解析引擎（Legado 书源 / AppleCMS 影视 / RSS 订阅）；Electron 与 Web 自托管共用一个 Fastify 服务。TS/Node ≥22 · Vue3 · Fastify · pnpm。仓库 `F:\yuedu_PC`（本地 git 无远端）；参考源码 `F:\legado`（不入库）。

## 三条铁律
1. 不猜测不虚构：字段读源码逐条提取；别把旧结论当事实。
2. 不做「源报错才修」：先归因**缺陷类别**、修整类；判「站点侧」前必须引擎内复现。
3. 兜底必须留痕：catch 必须 warnOnce/可观测。

## 交付纪律
- 改服务端：改码 → `sh apps/desktop/build-server.sh` → 临时实例冒烟 → **告知重启 3000**（无热更新）；只改前端：`pnpm --filter @yuedu/web build` 重建 dist 不用重启（曾两度写反）。
- 编号唯一源 = backlog.md；每轮小步提交；行尾自检 `git diff --numstat`；收尾同步五处：backlog · changelog · project-status · daily memory · 本文件。
- ★★★ **「用户提的每个需求 / 我规划安排的每个任务」都必须进 backlog 挂账编号**（做了、没做、待做都记），
  便于用户用编号指定任务 —— 2026-10-16 用户重申（起因：blackId 与 getCheckKeyword 漏挂账）。
- ★★★ **改服务端必须重打 bundle 再让用户重启**：start-server.bat 跑 `apps/desktop/server-bundle.mjs`，
  只改 `apps/server/src` 不 `sh apps/desktop/build-server.sh` ⇒ 重启跑的仍是旧代码（10-16 踩过：
  tocUrl 修复后用户重启仍目录 0，二轮才发现）。判据：grep bundle 里本轮新符号。
- 3000 归用户：冒烟一律临时实例（换端口+数据目录副本+BOOK_DIR/CMS_DIR 全带）；禁 taskkill node.exe；副本冒烟 finally 别 rmSync。
- check:docs 口径=非空白字符，live 容忍 5000；超标就压缩已归档行。

## 高频坑速查
### 通用 / 工程
- ★★★ stall 实证（#497）：「发现页切源卡」= **主线程同步停摆**（L1 求值里 `execFileSync(curl)` / `spawnSync` 渲染家族；37/246 源被 `needsJavaBridgeL1` 强留 L1）；legado 同款阻塞靠 `Dispatchers.IO` 隔离 ⇒ 修整类 = **L1 求值下 worker 线程**（不是逐源修）。看门狗 stall ms 是 5s 截断值，真时长看 recover。bundle 是未压缩产物（`true` 不变 `!0`）且中文字符串被 esbuild `\u` 转义 ⇒ grep 用 ASCII 稳定符号。
- ★★★ 同一判据写两处必然漂移 ⇒ 抽唯一实现；「bundle 已重打」≠「含最新改动」⇒ grep 本轮新符号；判失败以单包隔离复跑为准（root test 嵌套双跑）。
- ★★ 模板串/源码注释禁反引号与字面 script 闭合标签（SFC 提前切断）；setInterval 在 node 测试宿主必须 unref；禁 spawnSync（EBUSY）；保留原行尾（判据 `git show HEAD:<f> | od -c`）。
- ★★ index.ts 是单体不导出 ⇒ 端点逻辑住可 import 的模块才测得着；锁契约而非返回值；有兜底的函数不能反推判据；`/api/run` 白名单外新字段静默丢弃；502 先读响应体。
- ★★ worker 池求值开销构成（#480-b 实测）：**编译只 0.005ms**（缓存编译没用）、全局快照 `Reflect.ownKeys` 0.044ms、大头是每次重建 javaNs/orgNs/androidNs + bindings 克隆；**加池大小无效**（4→16 只 1.80→1.65s），要降得靠**合批减消息条数**（32/批 ⇒ conc=32 1.72→1.36s）与**命名空间常量外提**（#484）。
- ★★ `WORKER_SRC` 是 `String.raw` 模板 ⇒ 其内部（含 handle/handleBatch 等 worker 侧函数）注释**禁反引号**（tsc 报 TS1127；已踩第 5 次）；`PUT /api/sources/:id` 的 body 是 **raw 本身**不是 `{raw}`。

### 数据 / 契约
- 类型放 `@yuedu/core/contract`；源唯一键 id=bookSourceUrl 规范化；RSS 站点在 `sourceUrl`（#369 双读）。
- 本地书：originName 判据唯一实现 `normalizeLocalBookOriginName`；主键 = 契约层 `localBookUrlOf`；MOBI 偏移相对 record0；UMD 标题长度×2、正文 zlib；PDF 章排在 isComic 前。
- ★★★ 同一 id 可在列表出现多次 ⇒ 勾选存**行下标**、不存 id、不存反集（#351）；等价判据 = sameSourceRaw（键名升序）。
- ★★★ RSS sortUrl 是分类表（`名::url`）；订阅源正文=完整 HTML 走 iframe srcdoc；`{options}` 尾巴必须生效。
- ★★ 代理：referer 阶梯；蓝奏云类 UA 分流 ⇒ 400 补桌面 UA；限流读 `x-ratelimit-remaining`；proxy 4xx 透传 5xx→502。
- ★★ 前端从 core index 导入运行时值会把 node 模块拉进 bundle ⇒ 走零依赖叶子 + 窄子路径（`@yuedu/core/media-shape`）。

### 媒体 / 嗅探（#352/#376/#377/#394/#395）
- ★★★ html+media 并存契约；bodySelfPlaying（自带 hls/iframe）不嗅探；前端禁自动跳播放器（嗅探条→openDirect）。
- ★★★ **解析云页（jx…/m3u8/?url=）是 HTML 播放页不是直链** ⇒ `/api/media-resolve` 二级解析（media-resolve.ts 不抛契约；jx 页服务端渲染、真直链在 `var Vurl='…m3u8'`）；player direct/openDirect/followDirect 对非 MEDIA_EXT_RE 地址先解析（seq 防竞态）。
- ★★ core collectMediaCandidates 把 `.js/.css` 值跳过（hls 提示词误伤脚本 URL）；mediaFromRaw 门槛再拦一道。
- ★★★ LIVE 桥：iframe 内观察挂载地址 + 集按钮属性表（② 通路加 **vis() 可见性过滤** —— display:none 的其它线路容器整棵跳 ⇒ 只嗅当前线路、切线路按序追加；媒体元素不过滤）；unproxy 还原 RES 写回地址；direct 会话带 items+followDirect。
- ★★ artplayer 无解码器：m3u8 必须 hls.js；桥内判据以正则 source 值注入（fn.toString 会拿压缩后标识符）。

### 界面 / CSS
- ★★★ setup 里 watch(computed) 立即求值 ⇒ 依赖链 const 必须全声明在前（TDZ 渲染树静默中断）；过渡态标志会被下游 setter 吃掉 ⇒ 先调用后武装（#366）。
- ★★★ 「重置后又被盖回来」= 在途响应竞态 ⇒ abort + seq++；关闭语义分层 closeTopLayer（#370）；webViewOnly 源 = 点行只选中、点卡片才 openWeb。
- ★★ srcdoc 沙箱 opaque origin ⇒ 父页读不到 iframe 内部 ⇒ 断言脚本注入 srcdoc + postMessage；存储 API 抛 SecurityError ⇒ buildStorageShim；真浏览器探针 URL 必须带 hash 路由。
- ★★ target 命中页内元素（`<iframe name>`）必须放行（#391 inDoc）；源内联 data: 页须自己解码走 srcdoc（data-url.ts）；导入宿主常驻 SchemeImportHost（ReaderOverlay 根 v-if 门控）。

### 登录 / 浏览器分层（#354/#387~#393）
- ★★★ 三层判据：classifyLoginUrl → loginPlanEarlyResult（url/config-url 早退 action:browser）→ needBrowserFromError；`BrowserOpenKind`：startBrowser ⇒ show（应用内）、startBrowserAwait/webView/登录页型 ⇒ cookie（真 Chromium——跨域 cookie 取不回服务端，是安全模型不是取舍；内置 iframe 交互（验证码/滑块）可以但 cookie 拿不回）。
- ★★★ java.get/post/head 不跟随重定向（两通道 noRedirect）；`{{}}` 只在字符串字面量成立、落点在第一次拼值；同一对象字面量同名键后写覆盖（死代码）⇒ 锁走运行时路径。
- ★★★ **{{}} 替换对齐上游分路径**（#398）：makeUpRule 只在 getString/getStringList/getElement；**getElements 列表规则 Js 段整段不替换**（`{{TD()}}` 按嵌套块跑副作用、值丢弃）。**Rhino fork 无 let-TDZ** ⇒ `let x=x()` 解析 jsLib 全局函数 ⇒ fixRhinoLetSelfRef 窄改写（仅 jsLib 全局名）。登录「真登录」判据 = 引擎 `wroteLoginState`（本次 delta），hasLoginInfo/count 是状态会误报。
- ★★ 「只改源变量」的按钮 actionOk=true ≠ 真登录；改源变量回写两通路（persist + hub 内存）。

### 反爬重放 / 常驻会话（#481/#483）
- ★★★ **CF 放行绑 UA + TLS 指纹**：`EngineHub/0.1` + clearance → 200；源自带 Android Chrome + 同一 cookie → 403；中性 UA 直连部分分页 → 404+挑战页 ⇒ **清关 cookie 救不了 http 直连**，这类站每请求都得走渲染；通路 = **热会话重放**（主机级清关记忆 30min ⇒ 后续 delayMs 1200、不 activate）。
- ★★★ **Chromium 关掉最后一个标签页 = 整只退出** ⇒ 重放收尾（关渲染 tab + closeBlankTabs）必须**恒留 ≥1 标签页**，否则每次动作重新拉浏览器（「弹一下又关」）。加 `--disable-background-timer-throttling`/`--disable-backgrounding-occluded-windows`/`--disable-renderer-backgrounding` ⇒ 后台 tab 跑得动 CF timer 挑战，**不必 activate 抢前台**。
- ★★ 两个静默陷阱：`setSourceCookies` 源未注册直接 return false ⇒ **cookie 恢复必须排在源加载之后**；`makeCookieStore` 别抓 `?? {}` 快照（与 mergeSourceCookies 不是同一对象 ⇒ 回收的 cookie 用不上）。
- ★★ CF 挑战页**不带 Set-Cookie**（只有 `cf-mitigated: challenge`）⇒ 不会污染 jar；渲染 <500 字节 = 没渲出来（不是挑战页，判据抓不到）⇒ 要兜底重试。
- ★★★ **让浏览器「不弹窗」靠启动参数，不靠 CDP**（#482 实测）：`Browser.getWindowForTarget` 常因窗口未创建完拿不到 `windowId` ⇒ `Browser.setWindowBounds` 静默失败、窗口真弹在用户眼前；正解 = `AcquireOptions.extraArgs` 传 `--window-position=-3200,-2400`（**新建进程即屏幕外**，参数必须在 URL 参数 `about:blank` **之前**），CDP 只作「复用已有浏览器」的兜底；判据 `offscreen = moved || !reused`。
- ★★★ **screencast 三条**（#482）：① **`Page.screencastFrameAck` 必须回**，不回 Chrome 就停发后续帧（表现为「只有 1~2 帧」）；② 帧流用 **SSE**（仓库无 ws 依赖，与聚合搜索同机制），订阅即 `startScreencast`、退订即停；③ 判 `offscreen/phase` 要读**实时** meta 端点 —— SSE 的 `hello` 是浏览器就绪**前**的快照，拿它判会误判。
- ★★ 验证浮层必须**按源去重**（`utils/verification-gate.ts`）：分类页/详情页/目录页会**同时**回来好几个 `needVerification`，不去重就叠好几个浮层（背后是同一只浏览器、同一份验证）。

### 基线 / 量具（#472）
- ★★★ **先验量具再信结果**：① 终段动作按引擎能力走 —— maccms **没有 `content`**，终段是 `play`（`extra.playRaw`）；一律发 `content` ⇒ 52 个 CMS 100% 假失败。② 正文判空必须认 `html`（`UnifiedContent.html` 与 `paragraphs` **互斥**）⇒ RSS 真有正文也判空。③ **能力缺失 ≠ 故障**（用户关的 `exploreEnabled` / 无 `exploreUrl`）记 n/a，不进清单。④ 引擎网络错误是**中文描述**（连接被重置/证书已过期/DNS 解析失败/正文页 HTTP 403），只认 errno 会整类漏判。
- ★★ 源 id 是 `safeSourceId` **有损**压出来的（`:` 与 `/` 同形）⇒ 从 id 逆推 URL 不可逆；maccms 的 `sourceUrl` 要读数据副本 `imported-sources.json` 的 `raw.apiUrl`。
- ★★ 并发压测出的超时**必须低并发抽样复检**才能写进清理清单（#472 实测 30 抽样：仍超时 20 · 通过 2 ⇒ 清单可信）。
- 批量口径：**100 源/实例**换新端口（单实例长跑必卡）；结果分文件存、聚合按「可信度从低到高」合并（旧口径行不得盖新口径行）。
- ★★★ **抽查回归的样本要选「改动前通过」的源**（#480-c）：从旧全量基线里挑通过项抽 100 ⇒ 对「由通过变失败」最敏感；样本若含本就失败的源，diff 全是噪声。排除站点抖动两道：**低并发复检**（conc=1）+ **关掉被测特性的开关对照**（如 `YUEDU_SANDBOX_BATCH=1` 退回逐条 IPC）⇒ 结果逐字相同即可判「与改动无关」（8 处疑似 ⇒ 0 处真回归）。

### 探针 / 环境
- ★★★ **手起隔离实例必须传 `YUEDU_DATA_DIR`**（+`YUEDU_BOOK_DIR`/`YUEDU_KV_FILE`）—— `SEG_DATA` 只是
  `run-segments.mjs` 自己的变量名，**服务端不读它**；不传 ⇒ 静默共用真实 `data/`（2026-10-16 踩过：
  三个实例跑在用户数据上，只读没写，但违反批量隔离铁律）。杀实例**按 PID**（netstat 找），绝不 taskkill node.exe。
- ★★★ **改源走 `PUT /api/sources/:id`（传完整 raw）** ⇒ 立即生效 + 自动落盘，**免重启**；直接改
  `data/imported-sources.json` 会被运行中实例的内存态在下次 persist 时覆盖（修复白丢）。
- ★★ 「目录 0 章」先查 `ruleBookInfo.tocUrl`：它**非空且 ≠ bookUrl 时引擎会单独抓它当目录页**
  （对齐 Legado）⇒ 指向首页/过期页就 0 章（语料：爱奇小说网_ST `tocUrl=/index.html`，删掉即恢复 361 章）。
  选择器前导 `-` 是**倒序**、不是排除，别误判成语法不支持。
- ★★★ 探针禁并行；别用假值验真机制；同源宿主页+iframe 最省事（宿主 .html 放 dist/）；选择器限定容器；srcdoc iframe = OOPIF 独立 target（#375）。
- ★★ 沙箱限制：起不了 Electron（#209 验证阶梯）、拦批量删除；L1 java.ajax 恒空=环境非缺陷。

## 索引
`docs/live/agent-notes.md` → 14 个 notes-* · `memory/topics/` 主题长文 · 技能（10-11 已放入本仓 `.workbuddy/skills/`，未 git 跟踪）：legado-source-triage ★ · yuedu-batch-baseline · yuedu-ui-probe · legado-entity-contract · numbered-backlog-workflow · tool-echo-integrity · pnpm-symlink-doctor。

## 架构决策（2026-10-17 用户拍板 + 论证，详见 docs/ref/architecture-audit-2026-10-17.md）
- **PC 端保留 WebContentsView**（真内嵌浏览器），不改成 screencast 投屏。
- **富客户端不动**：阅读体验上富客户端全面占优（投屏多一层编解码+传输、离线不可用）；Legado/Readest/Koreader 均是「原生 UI + 真浏览器组件」。
- **Playwright 不引入**（+80~150MB、丢本机 Chrome 优势），但其三能力要用 CDP 原生实现：① context 隔离（`Target.createBrowserContext`）② storageState（`Storage.getCookies`）③ 反检测补丁。
- **WebSocket 暂缓**：本地回环 POST 已 1~5ms；先量验证浮层级延迟，>150ms 才做。
- **共存不二选一**：PC 检测到 3000 已占时询问「复用/独立」+ 设置开关；独立模式 3001 起探测 + 独立数据目录。
- 改造排期（#491）：P1 全局单 Browser+按源 context（2~3d，前置 2h CF 探针）→ P3 凭证标准化+反检测（1~2d）；P2 共存选择权（1d）可插空；P4 视延迟；P5 明确不做（瘦客户端/PC 投屏/引 Playwright）。
