# Agent Changelog — 2026-11（轮换后的新文件）

> ⚠️ **为什么文件名是 2026-11，但内容里还有 2026-10 的条目**
> `docs/README.md` 的规则是「**单文件到 8000 字即新建下一个月度文件**，旧文件**保留不动**」。
> `agent-changelog-202610.md` 于 2026-10-01 达19KB（阈值 8000 字）⇒ 按规则开本文件。
> logs 的另一条铁律是「**只追加，绝不修改删除已有内容**」⇒ **不能把旧条目搬过来**，
> 所以本文件里**继续按实际发生日期记 2026-10 的事**，只是物理上换了一个文件。
> ⇒ **查历史先翻 `202610.md`，再翻本文件**；别以为「文件名叫 11 月 ⇒ 内容都是 11 月」。

---

## 指针

| 时段 | 去哪看 |
|---|---|
| 2026-10-01 及以前 | [`agent-changelog-202610.md`](agent-changelog-202610.md)（19KB） |
| 2026-09 及以前 | [`agent-changelog-202609.md`](agent-changelog-202609.md)（64KB，含第 1~27 批明细） |
| 第 1~23 批的完整过程快照 | `../archive/handover-changelog-20260928.md` |
| 逐条任务编号与提交号 | [`../live/backlog.md`](../live/backlog.md) §9 已归档 |

---

## 2026-10-06 上午二（`#208` 第四批：整库备份 / 恢复，`621d853`）

`D6`=A 的后半。**上游语义**：备份文件名 `backup${yyyy-MM-dd}.zip`（`Backup.kt:123-129`），放在
**根目录**；判「是不是备份」靠前缀 `backup`（`getBackupNames` 就是这么筛的）；恢复 = 下载 zip → 解压 → `Restore`。

- **快照组装抽成唯一实现**（`apps/server/src/user-snapshot.ts`）：原本只在 `/api/user/snapshot` 端点里就地拼，
  备份要用同一份 ⇒ 两处各拼一遍必然漂移（`#247` 的教训）⇒ 抽出来共用。
- **facade 补 zip 读侧**（`listZipEntries`/`readZipEntry`/`readZip`）：与 `core/local-book/epub.ts` 同源
  （先找 EOCD → 走中央目录 → 按 method 0/8 解），但 epub 那份是私有的，这里做成通用出入口。
- **备份** = 快照 json → `zipSingleFile('yuedu-snapshot.json', …)` → PUT 到根目录；
  **恢复** = 下载 → 解出该条目 → `importSnapshot(store, snap, { overwrite: true })`（**非累加**）。
- 端点：`GET /api/webdav/backups` · `POST /api/webdav/backup(?chapters=1)` · `POST /api/webdav/restore`。
  ★★ **恢复必须带 `?confirm=1`** —— 破坏性操作，误触的 POST 不该改写书架。
  ⚠️ 解不开 zip / 不是备份名 / 内容不是快照 ⇒ **把原因说清楚**（手机端 Legado 的备份格式与本仓不同，
  要明说，不能只报「恢复失败」）。

**验收**：server **57/57**（+8）· core 512 · facade 66 · typecheck 0 错。
端到端冒烟（临时实例 :3546 + 独立数据目录 + 本地 WebDAV 桩）：备份 `{"fileName":"backup2026-10-06.zip","bytes":1694,"books":2}`；
随后删掉 B、把 A 的进度退到 1 ⇒ 恢复后 **B 回来了、A 的进度回到 5**（`books: {added:1, updated:1}`）；
未带 confirm ⇒ 400；名字不是 backup 前缀 ⇒ 400。bundle 3/3 17.3MB ⇒ **需重启 3000**。

**`#208` 剩余**：⑤ UI 集成（设置页 WebDAV 区块 + 源管理分享入口 + 口令导入按钮）。

---

## 2026-10-06 上午（`#208` 第三批：WebDAV 客户端 + 阅读进度同步 `D6`=A，`45474ea`）

`#208` 第三批。`D6`=A 的范围 = **阅读进度 + 用户数据备份/恢复**；本批只做进度，备份/恢复是 ④。

### 上游语义（读源码钉死）
- `AppWebDav.kt`：根地址空 ⇒ 内置 `https://dav.jianguoyun.com/dav/`、**必带尾斜杠**、再拼 `webDavDir` 子目录；
  三个固定子目录 `bookProgress/` `books/` `background/`。配置门槛 = 账号与密码**都非空**。
- 进度文件名 = `replaceReservedChar("${name}_${author}".normalizeFileName()) + ".json"`；
  `normalizeFileName` 只吃 `[\\/:*?"<>|]`（**不含点**，那是 `fileNameRegex` 才带）。
- **只前进不后退**（`:323`）：只看 `(durChapterIndex, durChapterPos)`，`durChapterTime` 不参与。
- `syncTime` 哨兵（`:319`）：`webDavFile.lastModify <= book.syncTime` ⇒ 跳过下载。
- `WebDav.kt`：列目录 = `PROPFIND` + `Depth: 1`；判存在 = `Depth: 0`；建目录 = `MKCOL`（先判存在）；
  上传 = `PUT`；成功判定是 okhttp `isSuccessful`（**2xx ⇒ 207 也算**）；
  目录判定 = `contentType == "httpd/unix-directory"` 或 `resourceType` 含 `collection`（用的是 **html()**，
  因为 `<d:collection/>` 是空元素 —— 若退回 textContent，所有目录都会被判成文件）。
- `Authorization.kt` = HTTP Basic，上游用 **ISO-8859-1**。

### 本批交付
- **core `webdav.ts`**（纯函数）：根地址归一（`dav(s)://` 折算 + 补尾斜杠 + 子目录）· Basic 认证 ·
  进度文件名 · 目录判定 · PROPFIND 请求体 · 配置校验（**密码不 trim**）· `publicWebDavConfig()` 抹密码。
- **core `book-progress.ts`**：`BookProgress` 恰 6 字段 + 解析（**任一处不对 ⇒ null**，不做「尽力修复」——
  半解读出来的进度会把用户章节位置改到莫名其妙的地方）+ `mergeBookProgress()`（只前进不后退）。
- **facade `webdav.ts`**：`WebDavClient`（PROPFIND/MKCOL/GET/PUT/DELETE）+ `parsePropFind()`
  （`getElementsByTagNameNS('DAV:', …)` 精确取，**拿不到再按 localName 兜底** ⇒ caddy/坚果云/无前缀三种形态都能解）。
- **server `webdav-sync.ts`**：配置落盘（**临时文件 + rename 原子写**）+ `syncBookProgress()`
  （**逐本失败只记进 `errors`，不中断整个同步**；只有「列不出目录」才是整体失败）。
- 端点：`GET/PUT/DELETE /api/webdav`（状态**恒抹掉密码**）· `POST /api/webdav/test`（失败也回 200，
  把「密码不对」和「连不上」分开）· `POST /api/webdav/sync`（`?pull=1` 只拉不传）。
- 契约两处小扩：`HttpRequestOptions.method` 加 `PROPFIND`/`MKCOL`（网络层只在一处读它判「幂等可重试」）、
  `body` 加 `Uint8Array`；`ProgressPatch` 加可选 `syncTime`（**不传 = 保持原值**，SQL 侧 `COALESCE` ——
  若写成 `:syncTime`，「每读一章」就会把同步时间刷成现在 ⇒ 远端更新被误判为「已同步过」而跳过）。

### 三处与上游的有意差异（都写在函数头注释里）
1. **Basic 默认 UTF-8**：上游 ISO-8859-1 装不下中文 ⇒ 中文密码**必然 401**（实测 `'甲:乙'` → `'?:?'`）。
   留 `authEncoding:'iso-8859-1'` 开关给只认拉丁1 的老服务器。
2. **`check()` 不再「连不上也通过」**：上游 `runCatching{code!=401}.getOrDefault(true)` ⇒ 网络不通回 `true`（假通过）。
   本仓返回结构化结果 `{ok:false, kind:'unauthorized'|'unreachable'|'not-webdav', detail}`。
3. **上传前先合并**：上游 `uploadBookProgress` 无条件 PUT 本地 ⇒ 远端更远时一次上传就把远端冲掉。
   本仓先 `mergeBookProgress` 再传 ⇒ 两端都「只前进不后退」。

### 验收
core **512/512**（+20）· facade **66/66**（+13）· server **49/49**（+12）· web 313 未动 · typecheck **0 错**。
★ 端到端冒烟（临时实例 :3543 + 独立 `YUEDU_DATA_DIR`/`YUEDU_WEBDAV_FILE`，**不碰 3000**）：
本地写了个只实现 PROPFIND/MKCOL/GET/PUT 的 WebDAV 桩 ⇒ 上传方向 `uploaded=["smoke://a"]`、
远端真落了 `冒烟书_冒烟作者.json`；反向把远端改成 idx=42 ⇒ `adopted` 后本地 3→42；
「只改开关不填密码」⇒ 已存密码**没被冲掉**（`/api/webdav/test` 仍 `{ok:true}` 证明）；未配置 ⇒ 409。
bundle 3/3 补丁 17.3MB ⇒ **需重启 3000**。

### `#208` 剩余
④ 整库备份 / 恢复（`backup*.zip`，**恢复走非累加管线** —— 累加型 API 不能用于恢复备份）
⑤ UI 集成（设置页 WebDAV + 源管理分享入口 + 口令导入按钮）

---

## 2026-10-06 早（`#208` 第二批：直链上传 —— core 规则模型 + facade 执行层 + 服务端端点，`8fe474d`）

`#208`（WebDAV 同步 + 源分享口令）第二批。第一批 `fa6b920` 只做出「把公网 url 编成口令 / 解回 url」的纯函数；
**url 从哪来**由本批回答：把源 json **上传到一个「直链网盘」**，再用一条规则从响应里抠出下载地址。
（`D5` = B 对齐上游直链上传 · `D7` = A 手动读剪贴板。）

### 语义（读上游源码钉死，非推断）
- `DirectLinkUpload.kt` 的 `Rule` **恰 5 字段**：`uploadUrl` / `downloadUrlRule` / `summary` / `compress=false` / `expiryDate=0`；
  内置 3 条在 `assets/defaultData/directLinkUpload.json`（喵公子网盘①②、橘涂）——**原文照抄、顺序不变**。
- `uploadUrl` 用 Legado 的 `url,{json}` 选项语法 ⇒ 复用本仓 `splitUrlOptions`。
- **`body` 里值等于字面量 `fileRequest` 的那一项才是文件部件**，其余按字符串部件（对齐 `OkHttpUtils.postMultipart`）。
- ★ **方法恒为 POST**，不看 `method` 选项；且 `AnalyzeUrl.kt:283` 只在**非 POST** 时才截 query
  ⇒ 别以为「上传会去掉 query」（POST 分支 `urlNoQuery = url`）。
- `expiryDate` 的校验范围 = `0..SOURCE_SHARE_MAX_EXPIRY_DAYS`（0..36500）。

### 本批交付
- **core `direct-link-upload.ts`**（纯函数）：规则模型 + 字段级校验（四道 toast，逐条对齐上游）
  + 内置规则表 + **粘贴解析**（单个对象/数组；先严格 JSON 再走 `parseJsonLoose` 容忍 `//` 注释与尾逗号；
  任一条不合法 ⇒ 整体失败并**指明第几条**，不静默丢弃）。深路径导出 `@yuedu/core/direct-link-upload`。
- **core `source-share-passphrase.ts`**：抽出 `sourceShareExpiresAt()` —— 口令里的过期戳是
  `String(expiresAt).slice(0,7)`（**只精确到 1e6 ms ≈ 16.7 分钟**）；界面若自己算 `now + days*86400000`
  就会和口令里实际携带的时间差最多 1e6 ms ⇒ 抽成**唯一实现**，两端共用（本仓最忌讳的「两个地方各算一遍」）。
- **facade `zip-writer.ts`**：最小 zip 写入器（`createZip`/`zipSingleFile`/`crc32`）。
  ★ deflate 之后**更大**就退回 **STORED** —— 不为了「压缩」把体积做大（已用不可压缩字节钉死断言）。
- **facade `direct-link-upload.ts`**：multipart 组装（**纯组装、不发网络 ⇒ 可单测**）+ `downloadUrlRule` 求值。
  ★ 与上游唯一有意差异：`type` 不再原样写死 —— multipart 的 boundary 必须由发送方生成，
  本仓走 `fetch` + `FormData`（由 fetch 自己写 `multipart/form-data; boundary=…`）；
  规则里的 `type` **不是** `multipart/*` 时**明确报错**，不静默按 multipart 发（否则会得到「上传成功但内容是垃圾」的假象）。
- **server `share-direct-link.ts`**：①配置落盘（**临时文件 + rename 原子写** —— 写一半掉电不会留半截 json，
  否则下次启动解析失败会**静默回落默认规则**，用户会以为「配置自己没了」）②测试上传 ③**源 json → 上传 → 口令**一步到位。
  ★ 顺序有讲究：**先上传、后判 `canEncode`** —— 下载地址上传后才知道，有些网盘返回的地址带口令保留字符
  （域名里出现「店」「杠」这类替身字面量）；**不能把上传白费掉** ⇒ `unshareable` 错误里带 `downloadUrl`，
  用户至少还能手动把链接发出去。
- **端点**：`GET/PUT/DELETE /api/share/direct-link` · `POST /api/share/direct-link/test` ·
  `POST /api/sources/:id/share-passphrase`（404 源不存在 / 400 内容空 / **409 编不成口令但带 downloadUrl** / 502 上传失败）。
  ⚠️ `/api` 全程无鉴权是本仓已知事实 ⇒ 本端点**刻意只收 `application/json`**（外站网页发 JSON 必然触发预检、
  `corsOriginFor` 对外站一律 `null` ⇒ 预检不过）；**不要**把 body 放宽成也接受 `text/plain`
  （那会变「简单请求」⇒ 预检被跳过 ⇒ 网页能偷偷改配置并诱导上传）。

### 验收
core **492/492**（+9）· facade **53/53**（+13）· server **37/37**（+11）· 全仓 typecheck **0 错**。
★ **端到端冒烟（临时实例 :3542 + 独立 `YUEDU_DATA_DIR`，不碰用户 3000）**：起一个本地回显上传服务，走
`PUT 规则 → 导入源 → POST /api/sources/:id/share-passphrase ⇒ 200`，得到
`downloadUrl` + `passphrase`，**用 core 的 decode 解回来 url/类型/过期时间三项全对**；
`compress:true` ⇒ `冒烟源.json.zip` + `application/zip` + `expiresAt=0`（永久）也对。
负向：非法规则 400（有效期 99999）· 上传失败 502 且**错误里带响应体** · 空 raw 400。
`bundle 补丁完成：3/3 处，17.2MB`（含 `share-passphrase` 与直链上传代码，已 grep 验证）⇒ **需重启 3000**（前端未动，dist 不必重建）。

### `#208` 剩余
③ WebDAV 客户端 + 进度同步（`D6`=A：进度 6 字段 / 只前进不后退 / syncTime 哨兵）
④ 整库备份 / 恢复（**恢复走非累加管线**）
⑤ UI 集成（设置页 WebDAV + 源管理分享入口 + 口令导入按钮）

---

## 2026-10-05/06（`#292`~`#295` 搜索浮层三修 + 能力门控 + 详情页目录定位 + 探针护栏，`d42ef5b`）

用户 2026-10-05 晚四条 Add + 两个 Ask。**一条 Ask 直接改出代码**：「未完成就关闭，前一个搜索 kill 了么？」

### `#292` 搜索浮层（换源/源管理/发现页共用 `SourceSearchDialog`）
- **可中止全链路**（回答 Ask）：客户端 `fetch({signal})` → 服务端 SSE 路由 `res.on('close') → ac.abort()`
  → facade `aggregateSearch` worker 循环 `if (opts.signal?.aborted) break`。
  ★ 如实边界：只能中止**尚未开始**的源，在途 ≤ `concurrency` 个会跑完（引擎 HTTP 层未透传 signal，
  注释里写清「做不到就是做不到」）。
- **会话隔离**：关闭浮层 = 会话结束（abort + 丢缓冲）；重开 = 全新会话（`#291` 语义不变）。
- **卡顿根因**：`items` 事件逐条写响应式 `bySrc` ⇒ `hits` computed 每来一条重算**全部**已到条目
  ⇒ 事件数 × 条目数 的**二次方**开销。改为攒进普通对象、120ms 合批提交一次（`flushNow`/`dropPending`/`pushItems`）；
  ★ `srcMs`（按响应时间排序的信号）仍按事件**到达那一刻**记，不被合批加上假延迟。
- **封面只露左上角**：`.poster` 写了 `background` **简写**，把 `CoverImage` 里 `.cv-gen{background-size:cover}`
  重置成 `auto` ⇒ 底图按原始尺寸（600×900）绘制。改 `background-color` **长写**（本仓第 3 次踩同一个坑）。
- `seq` 序号收尾：原 `if (ac === myAc) loading = false` 在「关闭时把 ac 置空」后**不成立** ⇒ `loading` 卡 `true`
  ⇒ 搜索按钮 `:disabled="loading"` 永久禁掉 ⇒ 重开一直转圈、点搜索无反应。

### `#293` 搜索能力门控（**能力** vs **意愿**正交）
- 服务端 `publicSource` 加 `hasSearch`，判据**逐字对齐引擎**（`engine.ts:1986` `rule.searchUrl || rule.ruleSearch?.searchUrl`）；
  CMS/demo 恒 `true`（它们的搜索请求由引擎按站点形态拼，不依赖源里的 url）。
- 源管理：「搜索」滑块在无能力时是禁用态（点了**不改**服务端状态）；操作列 🔍 收进 ⋯ 菜单
  （有搜索规则才给这一项，与「登录」需 `loginKind !== 'none'` 同理）；发现页右栏「⌕ 搜索」同判据。
- 顶栏「可搜索 N」加 `hasSearch` 判据（原先只按用户开关统计 ⇒ 虚高）。
- ★ 实测：语料 479 条 legado **全都有 searchUrl** ⇒ 「无搜索能力的源」在真实语料里是 0 条，
  探针必须自己造一个（造法见下 `#295`）。

### `#294` 详情页目录定位
- 新增 `lastReadIdx`（**与 `chapterIdx` 分开**：详情模式 `chapterIdx` 恒 −1）＝ 书架记录
  `lastChapter.payload.chapterUrl` → payload 深比较 → `lastIdx` 回落；**不打开正文、不写阅读状态**。
- 目录选中态与自动滚动共用 `isCurChapter()`；滚动**只改列表自己的 `scrollTop`**
  （用 `scrollIntoView` 会把 `.se-scroll` 一起滚 ⇒ 详情页一打开自己往下跳）。
- 选中态样式加强（品牌色底 + 加粗 + 左侧竖条）：只描个边在密集目录里认不出来。

### `#295` 本轮修正 + 两条工具护栏（探针抓出来的）
- ★★ **`isCurChapter` 漏 `.value`**：把模板里的 `:class` 表达式搬进 `<script setup>` 的函数，
  而模板里 ref **自动解包**、脚本里**不会** ⇒ `isAudio`/`playingThis` 是 ComputedRef 对象、恒真
  ⇒ 所有章节都落进音频分支 ⇒ **一章都不高亮**（连原本正常的音频模式也一起坏）。
  为什么隐蔽：`vue-tsc` 不报（条件恒真是合法 TS），而「`lastReadIdx === 25`」这条**数字断言全绿** ——
  数据层完全正确、坏的只有渲染。⇒ 探针补一条**活性断言**（把 `lastReadIdx` 改 28 ⇒ 高亮必须跳到第 29 章、
  还原必须跳回第 26 章）才抓到。
- **搜索中不再禁用搜索按钮**（浮层 + 换源两处）：慢源挂住时按钮一灰，用户**没有任何中止手段**，
  而症状与 `#292` 修掉的「`loading` 卡死 ⇒ 按钮永久禁掉」**无法区分**。
- **新增 `pnpm check:probes`**（`scripts/check-script-syntax.mjs`）：探针里大量「JS 里嵌 JS」，
  内层注释写一个反引号就把外层模板字符串提前终止 ⇒ 文件 SyntaxError，且报错**指向模板串开头那行**
  （不是真凶那行）⇒ 白怀疑一整段逻辑。本仓累计 7 次（本轮同一文件 3 次）。
  ★ 该脚本**不能用 `execFileSync`**：本机同步 spawn 子进程直接 `EBUSY`（stdout/stderr 全空，
  看起来像「111 个文件全有语法错」）⇒ 用异步 `spawn`。
- **新增 `scripts/_probe-env.mjs` `probeTmp()`**：本机在**仓库 `tmp/` 下新建 SQLite 库**会永久卡死在
  `core/src/user-store/sqlite.ts` 的 `migrate()` 第一句（V8 inspector 抓到栈；事件循环同步阻塞 ⇒
  `app.listen` 都不返回、日志停在「已加载源」、**无任何报错**）。28 个老探针都是这个写法 ⇒
  一次回归里 **4 个全报「实例没起来」**，看起来像探针逻辑坏了、其实一行代码都没跑到。
  统一改走系统临时目录（`PROBE_TMP_ROOT` 可覆盖）。
- **同步 `#293` 引起的陈旧断言**：`probe-282`（常驻按钮 4→3）· `probe-285`（🔍 已进 ⋯）·
  `probe-288`（旧选择器 `td.src-ops > button[title*="搜索这个源"]` 找不到按钮，但代码写了 `if (btn)`
  ⇒ **静默不点、不报错** ⇒ 下一句 `.ss-bar .kw` 取到 null 抛错、整个 D 段崩掉）⇒ 补 `openSrcSearch()` 助手，
  **点不到就抛**，不再静默吞。

### 验收
- `probe-292-294-ux` **35/0**（A 封面填充 4 · B 可中止/会话隔离 6 · C 能力门控 8 · D 目录定位 8，含 3 条防空转）
- 回归：`probe-285` **29/0** · `probe-282` **20/0** · `probe-280` **18/0** · `probe-288` **22/0**
- 全仓 typecheck **0 错** · 单测 **1125/1125**（core 482 · web 313 · legado 224 · facade 40 · maccms 40 · server 26）
- 交付动作：`build-server.sh` 重打 bundle（17.2MB、3/3 补丁）· 前端 dist 重建 · 冒烟走临时实例（3541 + 独立数据目录）

### 用户需知
- **本轮含服务端改动（`hasSearch` + 可中止）⇒ 需要重启 3000**（前端 dist 本身不必重启，见 `project-status.md` 顶部）。
- 语料里没有「无搜索规则」的源 ⇒ 源管理上「搜索」滑块被禁用、⋯ 里没有「🔍 搜索…」的源，
  只在你**新导入**这类源时才会看到。

---

## 2026-10-02（`#213` 文档拆分 + 用户 Add `#214`/`#215` 本地书导入体验）

### a. 用户 Add 1：导入 txt 报「Not Found」+ 问「txt 有什么要求」

- **先回答**：TXT **没有格式硬性要求** —— 编码自动探测（BOM → 严格 UTF-8 → UTF-16 零字节规律 →
  `gb18030` 兜底），分章走 26 条内置目录规则（12 条默认启用）挑「分章最多」的那条，一条都不命中就按 10KB 硬切。
  所以「随便一个 txt」本来就能导入；**任何后缀是 `.txt` 的非空文件都会解析成功**（`core/local-book/txt.ts`）。
- **真因不在文件上，在服务端版本上**：报错串是 Fastify 默认 notFound 的
  `{"error":"Not Found","message":"Route POST:/api/local-books/import not found","statusCode":404}`，
  而接线层把 `o?.error` 原样透出 ⇒ 界面只剩 **「Not Found」** ⇒ 用户会一直去改自己的 txt。
  ⇒ `apps/web/src/user-data.ts` 新增 `isMissingRoute(j, status)`（`req()` 与导入共用）：
  判据是「`status===404` 且 body 是 Fastify 的路由不存在形态（`error==='Not Found' && statusCode===404`
  或 `message` 匹配 `Route … not found`，或纯文本 `Not Found`）」，命中就给
  「服务端没有这个接口 —— 请关闭并重新运行 start-server.bat」。
  ★ 为什么判据安全：本仓业务 404 一律带自己的码（`BOOK_NOT_FOUND` / `CHAPTER_NOT_FOUND`），不会是这个形态。

### b. 用户 Add 2：导入本地书的交互（两部分）

1. **入口下移到标题下方**：原来 `.bs-manage` 两枚按钮与 `.bs-title` **同一 flex 行** ⇒ 230px 左栏里
   被标题挤成竖排换行（用户截图可见）。改 `.bs-head` 为 `flex-direction: column`，新增 `.bs-tools` 一行
   等宽放两枚按钮。**判据用几何**（标题底边 ≤ 按钮组顶边、两按钮顶边差 ≤2px），不靠肉眼。
2. **复用「加入书架」对话框**：`AddToShelfDialog` 新增 `#extra` **具名插槽**（放在分组选择**之上**，
   向后兼容 —— 组件本身仍不 import 任何本地书类型）。ShelfView 在插槽里放
   「📄 选择本地书籍」（`multiple`、按 `name|size|lastModified` 去重、可逐条删）+ 已选列表。
   确认流程：逐个 `importLocalBookFile` → `reader.hydrateShelf()` → 按 `encodeItemKey(b.key)` 匹配这批书
   → `moveBooksToGroup(groupId)`。**未选文件不关框**；**取消零副作用**；**失败改用 toast**（原先 `window.alert`
   会阻塞且无头里测不了）。
3. 顺带补一个空洞：导入入口原先只写在 `v-else`（有书才渲染）⇒ **书架清空后再也导不进来**；空态也加了入口。

### c. 验收（临时实例 :3411，**未碰用户 3000**）

`scripts/probe-214-local-import.mjs` —— **46/46**：空态入口 · 标题/按钮几何 · 点开＝同一个 `.ats-panel` ·
未选文件不关框且不落库 · 多选两文件 · **重复挑同一文件不重复列出** · 就地新建分组后下拉自动选中 ·
点「导入」后服务端多 2 本且 `origin=loc_book`、`group>0` · 取消后服务端不变 ·
**⑦ 用 CDP `Fetch` 把导入请求伪造成「路由不存在 404」⇒ 断言提示可执行且不再含 `Not Found`**（防空转＝前一轮同流程成功导入）。
另有全仓 `pnpm -r typecheck` 0 错误、`apps/web/dist` 重建。

### d. `#213`：拆 `docs/live/agent-notes.md`

- 实测 **17814 非空白**，超 `docs/README.md` 的 live 容忍线（5000）3.5 倍 ⇒ 按主题拆成
  `live/notes-{collab,probe,env,conventions-ui,conventions-data,ops,local-book}.md`
  （非空白 1239 / 2404 / 2940 / 4695 / 3275 / 2346 / 1701），**原文搬运、零信息丢失**；
  `agent-notes.md` 只留索引（分册表 + `topics/` 与技能指针）。
- ★ **拆分时发现一个丢信息风险**：`MEMORY.md` 里有 4 条**只写在它自己**（不在 `agent-notes.md`）的坑
  —— `bookSourceUrl` 规范化 / `ShelfBook` 没有 `lastRead` / 累加型 API 不能用于恢复备份 /
  给前端 import 的类型要放契约层 —— 已**并入 `notes-conventions-data.md` 末节**，再压 MEMORY.md。
- `docs/README.md` live 表补 7 行；MEMORY.md 3999 → **2996** 非空白（此前超 3000 导致注入被截断）。
- 自查口径：`len(re.sub(r'\s','',s))`（**非空白**字符）。

### e. 顺手登记 `#216`（docs 阈值维护）

同轮自查发现**三处 live/logs 文件已超阈值**：`project-status.md` ≈5.3K（容忍 5000）·
`backlog.md` ≈9.9K（编号唯一源，**只许外移不许删条目**）· **本文件 ≈23.7K**（logs 阈值 8000 ⇒ 应轮换）。
按项目惯例**不静默放过、也不擅自大改** ⇒ 登记 **`#216`**（`backlog.md` §4），下一轮按规则处理。

---

## 2026-10-01（`#184` 用户 Add：封面字距两处 + 发现页布局四点）

### a. 封面字距（两张放大截图指出的两处）

用户给了两张放大截图：① 竖排「下方文字会遮挡一点上方文字」② 横排「字间距太小，字挨着字，
字上端离装饰线太近」，并要求「下移到不遮挡上面花纹位置，大概是图中第二行字的位置」。

★★ **两个现象同一个根因：描边把字距吃掉了**（不是坐标算错）。
本仓为了让字在浅色宣纸底上可见，给每字描了**内外双圈** `text-shadow`（外扩约 `0.055em + 0.11em
≈ 0.165em`），而竖排每列是 `display:flex; flex-direction:column`，字间距 = 行高 − 字号：
· `line-height: 1` ⇒ 行高 = 字号 ⇒ **上下字净空 = 0** ⇒ 下方字的描边直接压到上方字；
· 列步进也是字号（`0.2*宽 + textSize*列序`）⇒ **列间净空 = 0** ⇒ 同样被描边吃掉。

改法（新增两个常量，`apps/web/src/styles/ui-theme.ts`）：

| 常量 | 值 | 作用 |
|---|---|---|
| `COVER_CHAR_GAP` | `0.16` | 渲染行高 = `textSize × (1.2 + 0.16)` |
| `COVER_COLUMN_GAP` | `1.18` | 列步进 = `textSize × 1.18` |

⚠️ **分列决策仍用上游的 `textSize × 1.2`**（`coverTitleColumns` 一个字没改）——
用渲染行高去分列会让**列数与 Legado 不一致**。这就是为什么 `coverTitleLayout` 要同时返回
`textHeight`（决策用）与 `renderLineHeight`（渲染用）两个值。
⚠️ **步进 1.18 的副作用收益**：作者列固定在 `0.8*宽`，步进从1.0 提到 1.18 后列数上限从 6 降到 5
⇒ **长书名的末列不再撞上作者列**（上游那个步进会相撞）。
作者列（`coverAuthorLayout`）同步接上 `renderLineHeight` —— 它原来也是零间距。

横排（`CoverImage.vue` 的 `.cv-text.h .t`）：

* `letter-spacing: 0.14em` + `text-indent: 0.14em`（同值补偿，否则末字被推出、视觉偏左）
  —— 同样是「Android 逐字 drawText 天然字距 0、CSS 必须自己补」；
* 首行 `margin-top: 9%` → **16%**。上游 0.1 是给 4:3 竖版封面设计的，本仓横屏卡片顶部有一圈装饰花纹，
  9% 正好压在花纹上；16% 落在用户参考图「第二行字的位置」；
* `line-height: 1.2` → `1.34`。

回归锁 `tests/cover-layout.test.ts` 15 → 18 条：

* 新增「渲染行高**必须 >** 分列行高」（防将来有人把两者混用）；
* 新增「`COVER_CHAR_GAP ≥ 0.16`」—— 0.16 是对着描边外扩 0.165em 算的，小了会复发；
* 新增「作者列行高与书名列同口径」；
* 新增「末列不撞作者列」—— 直接锁住步进不能改回 1.0；
* 改「列 x = `0.2*宽 + 字号*COVER_COLUMN_GAP*列序`」。

### b. 发现页内容卡片布局（四点）

1. **移除瀑布**：删掉工具条里`seg-disabled` 的「▤ 瀑布」占位（**从没实现过**），连带删掉只服务于它的样式。
2. **列表自适应一/二/三列**：`.result-list` 从 `flex-direction:column` 改成
   `grid-template-columns: repeat(auto-fill, minmax(300px, 1fr))`。
   ⚠️ **不用 CSS `columns`**：那是「先竖填满一整列再流到下一列」，各列底部参差
   ⇒ 视觉上就是**不均匀的瀑布**，而用户要的是「每列按列表样式」（按行铺满的规整网格）。
   卡片内部的横向 flex 完全不变，只补 `min-width: 0`（grid item 默认 `min-width:auto`，
   长标题会把列撑变形）。
3. **横屏卡片**：`viewMode` 扩为 `'grid'|'list'|'wide'`；`.wide-grid` **唯一差别是封面
   `aspect-ratio: 16/10`**（默认 `2/3` 在 `theme.css:154`）。下方信息区 / 悬浮操作条 /
   `:key=itemIdentity` 全部复用，**不复制第二份卡片结构**（`#172` 的教训：同一规则写多遍就会漏）。
4. **持久化**：新增 `utils/discover-view-mode.ts` 收口读写 + 白名单校验；store 加 `setViewMode()`，
   组件的 setter 指向它（组件里直接 `b.viewMode = v` 会漏掉落盘 ⇒ 刷新就还原）。
   ⚠️ **键名不含 kind**：布局是用户偏好、全局一份；按 kind 分存会导致「书院选了列表、
   切到影院又变多列」，等于要设两遍。
   ⚠️ 落 localStorage **不落服务端**：契约里没有对应实体（同`navMode`/ 字典规则 / 音量倍速），
   硬塞进 24 个user 端点= 造第二份真相源。

新增回归锁 `tests/discover-view-mode.test.ts` 7 条。★★其中最该锁的是**「非法值必须回落默认」**：
localStorage 是**外部输入**（控制台手改 / 旧版本残留 / 别的项目写脏），而一个非法值会让
`DiscoverView` 里 `viewMode === 'grid'/'list'/'wide'` **三个分支全落空**
⇒ **内容区整块空白，而且不报错、不崩、控制台干净** —— 正是本项目最怕的那类「看起来坏了」。
⚠️ 这组测试用 `globalThis.localStorage` 替身 + `{ concurrency: false }`
（`node:test` 顶层 `test()` 默认并发，而这几条共享同一个 globalThis）。

### 验收

web 测试 **148 → 155 全绿** · `pnpm -r typecheck` **6 包全绿**。
提交：`f843daf`（a）· `8581aeb`（b）。

⚠️ **未做真浏览器复验**：本轮只跑了纯函数与单测，**没有起真浏览器截图对比字距效果**。
用户下一次在页面上看到效果后，若「字还是挨着」或「下移位置不对」，改的是
`COVER_CHAR_GAP` / `COVER_COLUMN_GAP` / `.cv-text.h .t` 的 `margin-top` / `letter-spacing`
这**四个魔数**，不要去动 `coverTitleColumns`（那会让列数偏离 Legado）。

---

## 2026-10-01（`#157` / `#182` 文档瘦身）

按 `docs/README.md` 的阈值规则清理两个长期超标的 live/logs 文件：

* **`#157` `project-status.md`**：48.6KB → **4502 字符**（阈值 4500，压掉 83%）。
  做法：① 「已完成」段从 23 条逐批细节改成**一张结论表**（编号 / 一句话结论 / 验收 / 提交号）；
  ② 前言块去掉与「阻塞点」段重复的条目；③ 「阻塞点」删掉 3 条**已关闭**的历史阻塞
  （`D1`/`D2`/`#66`/旧CORS）→ 压成表格下方一行指针；④ 「关键里程碑」里Phase 3 从
  「⏳ 未开工」纠正为**已交付主体**（`#145`+`#163`+`#164`），并记下「主题是三层」的口径。
  ⚠️ 全程**没删任何信息**，只是把「逐批过程」指回 `logs/` 与 `archive/project-status-snapshot-20261001.md`。
* **`#182` changelog轮换**：本文件即轮换产物（见头部说明）。

自检脚本（写文档后必跑，比肉眼看可靠）：

```python
import io, re
s = io.open(path, encoding='utf-8', newline='').read()   # ★ newline='' 保住原行尾
print(len(re.sub(r'\s','', s)))# 阈值按「非空白字符」口径
# 表格列数一致性：把连续 | 开头行按空行分块，比较每块的列数集合
```

⚠️ 顺手修掉 `docs/live/agent-handover.md` §2.4 的**过时说明**：它写着「工作区记忆在 WorkBuddy 的
会话时间戳目录下、换账号要手工复制」，而 2026-09-30 起已固定到 `F:\yuedu_PC\.workbuddy\memory`
（**随 git 走**）⇒ 那段会让接手的人白忙一场。旧做法保留并标注为「旧做法」。
---

## 2026-11-01（会话续）· `#186` 默认封面三缺陷 + 文档漂移修正

**用户 Ask（先答后修）**：「任务列表总是有『开工阶段1.4前端迁移』『核对Legado协议并处理源文件入git』，是遗留么？」
⇒ 核实结论：**都是文档漂移，不是真未完成**。`#143`（1.4/1.5）已于 2026-09-29 交付（`d1fe2c3`）；
`#141`/`#142` 用户已决断「先不动」（`D1`/`D2`=A，2026-09-28）⇒ backlog §7；
「核对Legado协议 + 源入git」＝ `#153`（2026-09-29，`3e368b1`：GPL-3.0 合规 + `YUEDU_RELEASE=1` 发布清源自检）。
但 `porting-roadmap.md` 的阶段表（1.4/1.5 还写「⬜ 待办」）与 `dev-plan.md` §4 的 checklist（7 项未勾选）
**长期没跟上** ⇒ 本轮把两处状态全部修正，并在 dev-plan 里留了一行「为什么会出现这种漂移」的说明。

### `#186` 三个缺陷的根因与修法（提交 `c16a62f`）

1. **列表模式默认封面只露左上角** —— `theme.css` 的 `.item-card .cover { background: var(--bg3) }`
   是**简写**，会把 `background-size`/`position` 重置为 `auto`/`0% 0%`；它与 `CoverImage` 里 scoped 的
   `.cv-gen[data-v-x] { background-size: cover }` **同为 (0,2,0) 特异性，谁在样式表里靠后谁赢**，
   构建产物里 theme.css 恰好在后 ⇒ 简写赢 ⇒ 600×900 底图按原始尺寸绘制。
   修法＝改 `background-color` 长写；同类隐患清了 5 处（`.poster`、Dashboard/Shelf/VideoLib），
   并加**源码级回归锁**（取规则体要**花括号计数**——注释里嵌 `{...}` 会让 `indexOf('}')` 提前截断，假失败）。
2. **装饰线高低不一 + 作者越线** —— 两个独立根因：
   (a) 列表封面 `84×112`（H/W=1.333）与底图 600×900（2:3）不符，`cover` 居中裁切量随比例漂移
   ⇒ 装饰线相对位置漂移 ⇒ 改 **84×126 零裁切**（底图装饰线位置由 PIL 逐行亮度实测：下方三条在
   0.930/0.938/0.955，上方在 0.034~0.091）；
   (b) `coverAuthorLayout` 的 y 按 `textHeight`(1.2) 算、渲染却按 `renderLineHeight`(1.36) 摆
   ⇒ 末字比预期低 `字数×GAP×字号`；加上底线 0.95H 高于装饰线 0.930H
   （上游 0.95 是给 **4:3 容器**定的：cover 裁切后那条线落 0.983H 压不到；本仓 2:3 零裁切必越线）
   ⇒ 占位/截断改**渲染行高口径** + 新常量 `COVER_AUTHOR_BOTTOM = 0.92`。
   **书名列同步补渲染坐标修正**（列顶 -= `字数×(renderLH-textH)`）——顺带恢复了 `#181` 加字距时
   被悄悄破坏的「渲染坐标系底部对齐」不变量（旧实现字多的列往下多坠）。
3. **横屏 16:10 文字错乱** —— 横竖排旧实现只看用户 pref，宽扁容器走竖排算法只能排 1 列。
   按用户拍板「横屏时书名/作者切横向展示」：组件按 **ResizeObserver 实测宽高比 `w/h>1.2` 强制横排**；
   并新增纯函数 `coverHorizontalLayout` —— 上游横排字号只看宽度、其控件最扁也是 4:3 放得下；
   16:10 下 4 行要 0.926W 而容器只有 0.625W 高 ⇒ 必然溢出 ⇒ 字号同时受**高度**约束。
   竖版容器下与旧 CSS 口径（`100cqw/div`）**逐值一致**（回归锁钉住，防竖版观感回退）。

**验收**：`tests/cover-layout.test.ts` 全量 **160/160**（新增渲染列底对齐/不越 0.930H、作者 ≤0.92H、
横排竖版同口径、16:10 四行放得下、CSS 简写护栏）· `pnpm -r typecheck` 6 包全绿 · dist 已重建
（`index-GvcUlq01.css`：`.item-card .cover` 已是 `background-color` + `height:126px`）。
⚠️ **前端改动 ⇒ 用户需重启 3000（或用 `start-web-dev.bat` 的 5173 热更新）才可见**。

⚠️ 顺手发现 **backlog §5 有两条 `#175`**（「封面图片侧按上游 onDraw 重做」与「选区菜单替换入口」撞号）
—— 未擅自改号，待用户拍板该给后者补哪个编号。

---

## 2026-11-01（晚）· `#186` 二轮（`8200ebb`）+ `#175` 撞号拍板落地

**用户三条新反馈（附两张截图）**：

1. **书名末字越线 + 字距偏松** —— 像素级取证确认：7 字书名（斗罗之诸天卡牌/我为人间斩太岁）
   在上游容量（`textHeight` 坐标 0.9H 阈值）下排 **1 列**，渲染列底 ≈0.98H ⇒ 压过 0.930H 装饰线。
   修法：`coverTitleColumns` 加可选 `{charSize, step}`（**缺省不传 = 与上游逐字节一致**），
   `coverTitleLayout` 传渲染步进 ⇒ 容量自动收缩（2:3 卡 ÷7 档 → 5 字/列）；
   底部对齐改为渲染坐标系直接公式（`y = 0.2H + (最长列字数−本列字数)×步进`），
   上一轮的「字数×漂移量」补丁被取代。字距 `COVER_CHAR_GAP` 0.16→**0.12**、
   列距 `COVER_COLUMN_GAP` 1.18→**1.12**（用户拍板的取舍：外圈描边轻微相切可接受）。
2. **第 2/6 列装饰横线「漂移」** —— 逐行亮度剖面 + 互相关 + em 底拟合三重取证：
   **不是位移**，是底图边框线只有 2~3px、缩放 0.24 倍后不足 1px，各列**亚像素相位**
   决定细线「渲染得出/渲染不出」（用户看到的是「不同的线」而非「同一条线移位」）。
   headless 8 列复现页 + DPR 1/1.25 双验证。治本 = 加固 `default-cover.jpg`：
   8 条线带掩码膨胀+加深（保虚线间隙与花枝色），处理后 8 列完全一致。
   ⚠️ 若嫌边框偏重，把加固脚本里的膨胀步数减 1 即可（脚本在 changelog 这条的工作目录 `tmp/repro186/`）。
3. **`#175` 撞号**（用户拍板）：「封面 onDraw 重做」= `#175`，「选区菜单替换入口 + 划线样式菜单」= **`#175-1`**。
   两条**均已交付**（`c572f92`，后者实现于 `ReaderOverlay.vue` 选区面板 + `utils/highlight-style.ts`）⇒ backlog §5/§9 已按新编号更正。

**验收**：161/161 · typecheck 6 包全绿 · dist 重建。
**⚠️ 用户需再次重启 3000（或用 5173 热更新）** —— 本轮又重建了 dist。

**挂账盘点（2026-10-01 晚口径，已向用户汇报待确认）**：主线下一项 = `#144` 剩余的 `read-records`；
非阻断待办 = `#150`（长期）/`#151`/`#152`（低优先）/`#155`/`#185`（backlog 瘦身）；待用户处理 = `#183`；无阻断项。

---

## 2026-11-01（晚 2）· 清理轮：`#185` 瘦身（`0f09963`）+ `#155`（`00a73e4`）+ `#141` 重新激活

**用户拍板**：清理顺序 A 通过；**文档阈值放宽**（live 目标 3000~4500、容忍到 5000，完整性优先、
不为达标而压缩 ⇒ `docs/README.md` 两处已改，硬触发 5000）；`#183` 用户自行处理完毕（关闭）；
**「书架已入库（服务端），影视也入库吧」⇒ `#141` 重新激活**（D1 由 A 改判；重启前提仍是先合并
`shelf` 与 `watchHistory` 集合——两数组同套主键，硬接会互相删；方案参考 D1 选项 B，
与 `read-records` 同批做最省；排 `#152`/`#155` 之后）。

**`#185` 瘦身（`0f09963`）**：backlog 75KB → **17.9K 非空白**。做法：① 整本逐字快照
`docs/archive/backlog-full-20261101.md`（零信息丢失）② 已交付条目压为一句 ③ §1/§8 历史轮次表并入
④ §9 只留最近 14 条 ⑤ 附:变更记录只留最近 3 条；59 个编号一条未删。
★ **结构性下限**：编号唯一源（59 编号 + §9 近 14 行 + 活跃任务详情）再压就要删条目（被禁止）
或把 §9/§5 外移成独立文件 —— 是否要做等用户拍板。
顺带发现 backlog 多个表格「表头 3 列、数据行 4 列」的**历史遗留**不一致（快照对照确认非本轮损坏）。

**`#155`（`00a73e4`）**：桌面离线页从 `data:text/html` 改为启动时写盘的**真实文件**（零脚本零请求），
轮询搬进**主进程**（2s/次、120s 放弃、就绪即 loadURL 回应用、关窗即停、file:// 自身失败不重载防循环）
⇒ 服务端 CORS 白名单的 `Origin: null` 特例**删除**（data: iframe 伪造绕过随之关闭）。
回归锁改为「白名单不得含 null」（server 26/26）；冒烟三断言 + 端点 200 存在。
⚠️ 服务端 bundle 已重打 ⇒ **需重启 3000**；桌面端下次启动桌面应用时生效。

**本轮未做**：`#152`（截断/空的界面层区分）——是引擎→服务端→前端的完整链路功能，需要独立一轮做
（含探针），本会话已很长，不宜仓促；仍排在队列里。主线当前位置：`#152` → **`#141` 影视入库** → `#144` read-records → `#150`。

---

## 2026-11-01（晚 3）· `#152` 交付（`789eaa5`）：截断与「返回空」在界面分得开

- **取证**：`truncated` 有两条断点——① `net/index.ts` fetchOnce 返回它，但 `java.ajax` 到脚本只有
  **body 字符串** ⇒ 标志丢失；② worker SAB 同步路径 `sync-fetch-worker.ts` 解析出了
  `parsed.truncated` 却在 `defaultSyncFetch` 返回值里**丢弃**（只剩 console.warn）。
- **实现**：core 新增 `net/truncated-log.ts`（登记环 200 条 + 单调水位，`takeTruncatedSince(mark)`）；
  登记出口两个——`fetchOnce`（异步文本；**arraybuffer 排除**，媒体走 /api/proxy 的 Content-Range 通路）
  与 `js.ts syncHttp`（L1 同步唯一出口）；`hub.run` 开跑前取水位 ⇒ 结果附
  `netTruncated{count,urls≤3}`（**参照 toasts 的挂载先例**，无截断不挂字段）；契约四个结果接口挂可选字段；
  前端 `runAction`（唯一行动入口）弹 Toast + `tocEmptyHint` 加「目录为空且有截断」分支。
- **踩坑**：hub.test 首版把登记放在运行窗口**外** ⇒ take 恒空（假失败）——修成引擎**运行中**登记
  （真实形态），并保留防空转成对断言（clean run 不得挂字段）。
- **验收**：core 394 / facade 34 / web 161 / server 26 全过 · typecheck 6 包 ·
  冒烟：demo search 正常响应**无** netTruncated。⚠️ bundle 已重打 ⇒ **需重启 3000**。

---

## 2026-11-01（晚 4）· `#141` 观影历史上服务端（`577da04`）

- **方案**：D1-B「books + `BookType.notShelf` 位」——**一部剧一行**（收藏行与历史行共用主键，
  不建第二个集合，否则「同主键两行、两个 plan 互相删」——`#141` 登记时的重启前提照此落地）。
- **实现**：① 契约 `ShelfBook` 加 `progressSec`/`durationSec`（秒，Legado 没有的本仓扩展）；
  ② SQLite **v3→v4**（`ALTER TABLE` + `version<=3` 跳版直升防重复加列）；③ `user-map` 位/进度双向往返
  （`notShelf` = 0b100_0000_0000 实测自 contract）；④ store：`recordWatch`/`recordProgress` upsert
  notShelf 行 ⇒ **复用书架增量推送，零新端点**；`removeWatch`/`clearHistory` 只删 notShelf 行
  （收藏行绝不动）；`hasInShelf`/`videoShelf` 排除 notShelf（看过≠收藏）；`toggleShelf`/`addToShelf`
  对历史行**转正**；`hydrateShelf` 把服务端历史行回填本地（跨设备恢复）。
- **踩坑**：冒烟第一次 PUT 手算 `type=4196` 漏了 notShelf 位（4196 & 1024 = 0）——
  正确值 1028（video 4 + notShelf 1024）；另：后台 `(… &)` 起的冒烟实例**跨调用会被回收**，
  PUT=000 不是服务端问题，起实例+请求+清理必须同一次调用。
- **验收**：全量 `pnpm -r test` exit=0（core 394 · engine-legado 219 · engine-maccms 40 ·
  facade 34 · web 162 · server 26）；typecheck 6 包；冒烟：位与 731.5s/2700s/集标题无损往返，NUL 主键完整。
- **遗留**：工作区有一个用户改的源文件（`303wx` 正文选择器），未混入本提交，待用户自行提交。
- ⚠️ dist 已重建 ⇒ **需重启 3000**。

---

## 2026-11-01（晚 5）· `#187` 33文学「正文空」结案（自愈）

- 探针（`probe-chain`，L1 与 worker 双路径）：33文学（`z.303wx.com`）搜索→详情→目录 27 章→**正文 97 段**全部正常。
- 用户自报「现在又好了，正常匹配正文」⇒ 定性**站点/网络抖动**（站点响应 200 且正文解析一直可用），非引擎缺陷，无需改代码。
- 用户在源编辑器改的规则（`.chapter_content@a.1@textNodes##` + 补 `title`）保留在语料文件，未入库（等用户自行提交或随下批入库）。
- 回归主线：`#144` read-records。

---

## 2026-11-01（晚 6）· `#144` 收尾（`e118fc1`）：read-records 阅读时长上服务端

- **阶段 1.4 四项端点双写全部完成**（prefs/highlights/replaceRules 已交付，本轮补最后一项）。
- **上游语义（逐条核实）**：`ReadRecord.kt:8-21` 主键 `(deviceId,bookName)` · `upReadTime()`（`ReadBook.kt:616-627`）
  = 门控第一行 + `readTime += now-readStartTime` + **结算即重启** + 墙钟；触发点 = 翻章（`:925`）。
- **实现**：契约 `enableReadRecord`（默认 true）；`utils/read-time.ts` 可注入计时器
  （now/pending/put/enabled 全注入 ⇒ 单测 6 条：翻章重启/门控连表不走/失败攒账先冲旧账/碎片攒凑/pause-resume/换书）；
  store：翻章 lap（影视不计）+ Overlay 挂卸 begin/end + visibilitychange/pagehide + 失败 warnOnce；
  SettingsView「阅读」区加开关。服务端端点/存储本就就绪（POST /api/user/read-time + addReadTime）。
- **测试坑**：计时器测试首版断言 puts[1] 恒空——失败的请求走 wrapped put **不进 puts 记录**（账在 pending 里）
  ⇒ 35s 那次其实是 puts[0]。独立复现脚本定案后改断言（教训：先跑独立 repro 再怀疑实现）。
- **验收**：web 168/168；冒烟 65s+30s ⇒ 明细 readTime=95000 累加 ✓、aggregate=1 聚合 ✓。
- **#187**（33文学正文空）已结案：探针 L1/worker 双路径 97 段正常 + 用户自报自愈 ⇒ 站点抖动，无需改码。
- **`#150` 批量归因已启动**：全量基线在 3000 后台跑（--concurrency 3，护栏确认 6/2/3.75MBps），
  跑完做错误分类统计（`--diff` 对照旧基线，只归已有类别）。

---

## 2026-11-01（晚 7）· `#188` 33文学正文空真因修复（`da6639e`）+ #189 登记

- **推翻「站点抖动」结论**：用户补充「规则改回原样仍空、App 端正常」⇒ 复跑探针正文 1 段（首段提示行）。
  之前两次探针「97 段正常」其实是用户工作区改的 `@a.1` 分支碰巧绕过；改回原规则后**稳定复现**。
- **真因（自闭合差值，jsdom vs jsoup）**：站点正文页有写坏的 `<a/>`（`<a href>303文学<a/>www…正文…`）。
  HTML5 忽略非 void 自闭合斜杠 ⇒ `<a/>` 开新 `<a>`，**后续正文全被吞进 `<a>`** ⇒ `@textNodes`
  （直接子 TextNode，上游 `AnalyzeByJSoup.kt:239-251` 同语义）只剩提示行。jsoup 尊重 `/>` ⇒ App 正常。
- **修**：`parseHtml` 单一出口加 `expandSelfClosing`（`<a/>`→`<a></a>`）；护栏：script/style/textarea/注释
  整块跳过 · void 元素不动（`</br>` 会多插换行）· 快速路径零开销。回归锁 5 条（判别式 1→4 段）。
- **验收**：core 399/399；33文学探针正文 **1 段 → 98 段**（与 App 一致）。
  ⚠️ 引擎改动 ⇒ bundle 待基线跑完后重打 + 重启 3000。
- **顺带**：SettingsView 内容区 `scrollbar-gutter: stable`（用户报净化界面右侧滚动条干扰——内容长后
  经典滚动条覆盖内容右侧，标准修法是永久预留槽位；若形态不同需截图再调）。
- **#189 登记**：字典规则只存 localStorage（`stores/dict.ts:19-21` 自述 Phase 1.4 再搬）⇒ 5173/3000
  是不同 origin 互不相通——这就是「3000 有、5173 没有」的原因；修法照 prefs 模式上服务端。

---

## 2026-11-01（深夜）· `#188`（前轮）+ `#189` 字典上服务端（`06e9c73`）+ `#190` 双滚动条（`9292618`）

- **`#189`**：字典规则从 localStorage 搬服务端（真因=5173/3000 两个 origin 各存各的）。
  契约 `DictRule`（name 主键，本仓自有实体）· SQLite **v4→v5** · 端点 GET/PUT/DELETE ·
  前端照 replaceRules 模式（reconcile + pendingSync + registerSyncTarget；两端空播种内置并回推）。
  踩坑：sqlite.ts 的 DDL 是模板字符串 ⇒ SQL 注释里**禁反引号**（`-- \`#189\`` 提前结束字符串，
  TS1127）——与 WORKER_SRC 同一条铁律，第三轮踩了。
- **`#190`**：设置→净化「双滚动条 + 界面错位」。**真浏览器探针量出**：main.omni-content 内滚是设计
  意图（overflow:auto + calc(100vh-52px)），但 body 未禁滚 ⇒ html 被内容撑出第二根滚动条。
  修 `body{overflow:hidden}`；CDP 量测 `winScrollbarW=0` + main 内滚正常。
  ★ 探针判据注意：`html.scrollHeight` 大 ≠ 有滚动条（要量 `innerWidth - clientWidth`）。
- **`#150` 基线作废重跑挂起**：2026-11-01 晚那轮在跑到 250/627 时被我并发跑 core 全量测试污染
  （成簇 75s TIMEOUT，违反「跑基线期间禁测试/构建」纪律），进程随后中断 ⇒ **样本无效**。
  教训已入 memory：基线运行期间任何 CPU 重负载都算违规，等通知期间只能做纯文档/编辑。
  #150 重跑择机（需 30-60 分钟静默窗口，期间不跑测试/构建/探针）。
- **验收**：全量 exit=0（server 26 · web 168 · core 399 · legado 219 · maccms 40 · facade 34）·
  dict-rules 冒烟原样往返 · **bundle 已重打 + dist 已重建 ⇒ 需重启 3000**。

---

## 2026-11-02（凌晨）· `#189` 修补：两端首开竞争丢用户字典（`32f79c4`）

- **用户实测**：3000 显示 4 条（含导入的汉典）、5173 只有 3 条；随后服务端只剩 3 条内置 ⇒ 汉典被清。
- **时序**：5173 首开（本地=3 内置兜底）把内置当「本地数据」搬迁上服务端（`pull` 的迁移路径）；
  3000 端 hydrate 时服务端已非空 ⇒ 以服务端为准 ⇒ 本地 4 条被覆盖。
- **修**：hydrate 三规则——① 本地=纯内置全集 ⇒ 视作无用户数据不搬迁；② 服务端非空 ⇒ **合并**
  （服务端 + 本地独有按主键，本地独有立即补推）③ 两端空 ⇒ 播种内置。删除仍走显式 removeRule。
- ⚠️ 用户需**再次重启 3000**（dist 又重建了）；5173 刷新即可。汉典若已从 3000 localStorage 丢失需重新导入一次（导入即自动上服务端）。

---

## 2026-11-02（凌晨 2）· `#191` 全部实体统一「合并」语义（`57e5da8`）+ 任务盘点

- **#191**：`server-sync.pull` 加可选 `{ mergeLocal }`（**默认关闭**）⇒ 服务端非空时 =
  **服务端条目 + 本地独有条目**（按 `plan.idOf` 主键），本地独有**立即补推**。
  开启的实体：书架 / 书签 / 高亮 / 分组 / 净化规则 / 字典（dict 那份合并下放到统一函数，
  只保留「纯内置视作无用户数据」的字典特有口径）。
  **删除语义不变**：合并只做加法，删除仍走显式动作 ⇒ 已删条目不会复活。
  回归锁 3 条（含**防空转**：默认仍是服务端为准；本地为空走普通路径）。
- **#190**（上一轮）：双滚动条 = `el-main` 内滚（设计意图）+ body 未禁滚（第二根）⇒ `body{overflow:hidden}`。
- **任务盘点（本轮）**：
  · 状态漂移自查：`#152`/`#155` 内容已交付但状态列仍是「待办」⇒ 已修正。
  · `#187` 结论改判：首轮「站点抖动自愈」**是错的**，真因以 `#188` 为准。
  · 新登记 `#190` `#191` **`#192`（多端一致性实测，需用户配合）**。
  · 主线顺位：用户 2026-09-30 指定的链只剩 **`#150`** 一项（走完回 §2 Phase 3 剩余）；`#151` 挂起。
  · backlog 二轮瘦身 13.7K → **8.93K**（§8 历史顺位表压成指针 + 「附:变更记录」外移到
    `docs/archive/backlog-changelog-history.md`，append-only 零丢失）。
- **阻塞：无**。`#150` 是「资源类挂起」（需 30-60 分钟静默网络窗口，期间不得跑测试/构建/探针）。

---

## 2026-11-02（上午）· `#150` 归因 + `#193` 清单 + `#195`/`#196` 源身份（`b47d986` `10c77b4` `96b8ce0`）

- **分段基线**（`#194` 绕过）：语料 481 源分 3 段 + 导入源 148 源 1 段，每段新实例。
  seg1 67% / seg3 77% / imp1 22% 有效；**seg2 两轮均环境退化**（NETWORK 106 + TIMEOUT 17，域名高度分散
  = 本机侧指纹）⇒ 作废未覆盖。
- **决定性对照（#194 确证）**：批量实例 3477 ⇒ `HTTP 000`；本机直连外网 `200/0.32s`；
  **用户 3000（未跑批量）`200`** ⇒ 是**服务端在批量负载下自身退化**，与本机网络/用户环境无关。
- **`#150` 归因（有效样本 479 源）**：search 57% / detail 100% / **toc 100%** / content 92%。
  **「目录 0」已 0 例**；正文空 18 例全部归入已有类别（站点失效 12 · RULE_PARSE@parse 4 · 其余 2）。
- **`#193` 清单**：完整 226 条 + 仅网络类 62 条（脚本 `scripts/faulty-sources.mjs`，多文件合并）。
- **`#195`/`#196`**：服务端错误响应带 `source{id,name,url}`；`[java-bridge]`/`[legado-toast]` 加「源 名(id)」。
  冒烟实证（临时实例 3479）：502 响应含 source、日志 `[run] 源 ⚡📂爱奇电子书 · id=http___m.bingfengzw.net · …`。
- **踩坑**：`#189` 的 `DictRule` import 漏了 —— 当时只跑 core/web 的 typecheck；**全仓 `pnpm -r typecheck` 才暴露**
  ⇒ 改任何服务端文件都必须跑全仓 typecheck（已入 memory）。
- 全仓验收：typecheck 0 错误 · 测试 **892 条全绿**（core 402 · legado 219 · maccms 40 · facade 34 · web 171 · server 26）·
  bundle 已重打 · dist 已重建 ⇒ **需重启 3000**。

---

## 2026-10-02（上午 2）· `#193-2` 基线工具升级（双链 + 停滞看门狗）+ `#198`/`#199` 登记

用户 2026-10-02 明确基线要求：**全量 · 双链（搜索→正文；发现→正文）· 网络护栏 · 后台 ·
新实例（不碰 3000）· 长阻塞要有区分与处理 · 停滞必须有监听有动作**。逐条对照后**旧基线不达标**，
停掉重做：

| 要求 | 旧基线 | 现在 |
|---|---|---|
| 跑双链 | ❌ 只跑 `搜索→详情→目录→正文` | ✅ `--chain both`：另加 `发现→详情→目录→正文` |
| 发现链正确性 | — | ✅ **必须两步**：`home` 多数源只回**分类清单**（items 空）⇒ 再 `category{filters:{explore:<选中分类 value>}}`（冒烟：未加兜底时发现链 0/2，加了 4/4） |
| 网络护栏 | ✅ | ✅ 实例 env `YUEDU_NET_MAX_CONCURRENT=6 / PER_HOST=2 / LINK 30%` |
| 后台 | ✅ | ✅ |
| 新服务不碰 3000 | ✅ | ✅ 独立端口 + 独立 `YUEDU_DATA_DIR`（含 kv/overlay/cookies **副本**） |
| 长阻塞区分与处理 | ❌ 无 | ✅ 分段（每 60 源换新实例）+ 低并发 2；`#194` 已定性（同步阻塞，非连接耗尽） |
| 停滞监听 | ❌ 无 | ✅ `--heartbeat-sec 30` 心跳（永远有输出，带「空闲多久/卡在谁」）+ `--stall-abort-sec 300`（抓 `/api/diag` 现场 + 落盘 partial + 退出码 3 → 外层换实例续跑） |
| 关键词 | 旧版拿 `checkKeyWord` 原样 / `剑` | ✅ **用户拍板只用 `我的`**（上游 `CheckSource.kt:17`） |

- 顺带登记两个缺陷：`#198`（`#194` 根治：渲染/重 L1 求值移出事件循环）·
  `#199`（`verifySource` 的 explore 只打 `home` 就断言 `items>0` ⇒ 好源被误标「校验失败」）。
- 冒烟（临时实例 3540，单并发）：51漫画 / 飞卢 / 33文学 **两条链各 4/4 全通**。

---

## 2026-10-02（中午）· 全量**双链**基线跑完 + `faulty-sources-2` 交付 + `#200` 护栏已验证

**基线**：627 源（479 语料 + 148 当前导入）· 11 段 · 每段新实例 · 并发 2 · 关键词 `我的` ·
`--chain both` · 心跳 30s / 停滞 300s 看门狗。全程 **exit=0，无停滞中止**（出现 4 次 66~78s 空闲，
心跳自动抓了 `/api/diag` 现场，全部自行恢复）。

| 链路 | 通过率 |
|---|---|
| 搜索链 | search **428/627 (68%)** · detail 425/428 (99%) · toc 392/392 (**100%**) · content 324/392 (83%) |
| 发现链 | 发现(home→category) **294/442 (67%)** · detail 290/294 (99%) · toc 266/266 (100%) · content 238/266 (89%) |

- 185 个源未声明 `exploreUrl`（不跑发现链）；**两条链都通过 259 个**。

**`faulty-sources-2`**（清单 `tmp/faulty-sources-2.md|csv` + `--only-net` 版）：
  参与 627 · 列入 **305**，其中 **✅ 可删 51**（DNS 失效 40 · 证书/TLS 11）。
  其余为「无结果（搜索 120 / 发现 31，需人工确认）」「其它 57」「网络失败 20」「规则/引擎 22」。

**独立复核（关键，防“清单不可信”）**：
- 抽 **12 个 DNS 失效域名**用 curl 直连（绕过引擎）⇒ **12/12 全部失败**（`time_mamelookup=0`）⇒ 域名真已不存在。
- 抽 **10 个「无结果」站点** curl ⇒ **10/10 站点存活**（200/301/403）⇒ 属**规则/关键词/反爬**问题，
  **不是**站点失效 ⇒ 明确标「⚠️ 先别删」。这条正是上一版清单被判错的地方。

**`#200` 流量护栏 v2 冒烟验证**（临时实例 3560）：`/api/diag` 的 `guard.maxBytesPerSec=5625000`
= 线路 **45.0%**；`traffic.global={limit:180,rpsLimit:25}`；跑一次搜索后
`domains:[{domain:'51acgs.com',limit:10}]`、`inFlight` 归零（socket 已释放）、返回 60 条。

**验收**：全仓 typecheck 0 错误 · 测试 **908 全绿**（core 413 · legado 224 · maccms 40 · facade 34 · web 171 · server 26）·
bundle 已重打 ⇒ **需重启 3000**。

---

## 2026-10-02（下午）· 基线方法沉淀为技能 + 任务盘点 + 回归主线

**① 方法沉淀（用户要求「成功跑通的方法也沉淀下来」）**
- 新增**用户级技能 `yuedu-batch-baseline`**：分段跑（每段全新实例 + 就绪门）· 心跳 30s ·
  停滞看门狗 300s（抓 `/api/diag` 现场 → partial → exit 3 → 换实例续跑）· 双链（搜索链 +
  发现链**两步** `home`→`category`）· 关键词只用 `我的`（按上游 `getCheckKeyword` 过滤）·
  网络护栏 env · **绝不碰用户 3000** · **独立复核法**（可删类 curl 复核 / 无结果类存活复核）·
  `#194` 停滞真因与 `blocks` 判读 · 7 条常见坑 · 验收清单。
- 方法论同时**代码化**：`tmp/` 里的一次性脚本升级为入库脚本 **`scripts/baseline-segmented.sh`**
  （全部参数可 env 覆盖，含就绪门与停滞续跑）。
- 入库全量双链基线快照 `data/baseline/fb1..fb11.json`（627 源 / 11 段）。（原文件已于 2026-11-25 删除，现行保留 `bn*` / `r21..r28` / `bz*`）

**② 任务盘点（用户要求「整理挂账/阻碍/主线/迁移进度」）**
- ★ **重要发现：`porting-roadmap.md` 严重漂移**（它是 2026-09-28 写的，早于 `#145`~`#200`）。
  逐项**对代码核对**后改正：
  · **Phase 2 阅读器深化实际已完成** —— 简繁转换（`ReadStylePanel` `chineseConverterType`）·
    划线高亮（`ReaderOverlay` `sideTab='highlights'` + `BookHighlight`）· 书内全文搜索（`sideTab='search'`）·
    用户级净化（`SettingsView` §purify）· 书签 · 阅读设置已扩到「布局/标题/下划线/简繁/动画」五组。
  · **Phase 5 的风险已由 `#156` 消除**（导航「RSS 订阅（引擎未实现）」+ 徽标「未实现」+ `.rss-note`），
    旧行的「入口仍未隐藏」已过期。
  · Phase 3/4/6/7/8 的 ❌ 逐条改正为「部分已交付 + 剩余项编号」。
- **编号化**：Phase 2~8 残项分配 `#201`~`#211`（下一个可用号 = `#212`）：
  `#201` 数据导出/导入前端入口 · `#202` 本地书导入 · `#203` TTS · `#204` 封面自定义 UI ·
  `#205` 阅读样式全字段(80) · `#206` 主题导入导出 · `#207` 整本下载管理 · `#208` WebDAV/分享口令 ·
  `#209` PC 专属(托盘/快捷键/文件关联) · `#210` 自动化与运维面板 · `#211` RSS 引擎（按需）。
- **清理**：25 条已交付行外移到 `docs/archive/backlog-archive.md`（Phase 1 四行 + §3/§4/§5 已交付），
  backlog **12023 → 9222** 非空白；§4 只留指针、§5 清空（无进行中支线）。

**③ 阻碍盘点**：**无硬阻塞**。`#194` 已诊断且有工程缓解（分段跑，已代码化）；
`#151`（站点挑战自动升级浏览器）仍是**主动挂起**（投入大）。
引擎侧迁移进度：字段**真缺口只剩 1 项**（`SearchRule` 的 1 个字段），其余未消费项均为「有意不实现 / 按需 / 0 覆盖」。

**④ 回归主线**：下一项 = **`#201`**。

---

## 2026-11-02（中午）· `#201` 用户数据导出/导入（`eaf11b1`）—— 回归主线第一项

- **背景**：导出端点 `GET /api/user/snapshot`（含 `includeChapters=1`）早就有了，缺的是**导入**与**前端入口**。
- **服务端**：新增 `POST /api/user/snapshot/import?overwrite=1`。缺省**合并**（只补服务端没有的），
  `overwrite=1` 时主键冲突**以快照为准**；两种模式都 **永不删除**任何数据（删除只能由界面显式操作）。
- **core**：新增 `user-store/import.ts` —— 把合并策略做成**可单测的纯存储模块**（放服务端就没法在 core 回归里跑）。
  逐实体主键与取舍写在文件头表格。两条例外都有明确判据、不是拍脑袋：
  · `readRecords` 取**阅读时长更大者**（相等取更晚 lastRead）—— 累加型数据「一律不动」会让换设备恢复
    看起来什么也没恢复，而盲目覆盖又会让时长倒退；
  · `prefs` **只填「服务端仍是默认值」的字段**（逐字段与 `emptyGlobalReaderPrefs()` 比对）—— 本机改过的
    设置不被备份覆盖，换设备（服务端全默认）时备份的设置能整片恢复。
  · 装配用 `base` 的**键集**从快照取值 ⇒ 老备份里的未知字段不会写进库（字段集变更也不怕）。
  · 新增 store 方法 `upsertReadRecord`（**置值**）：`addReadTime` 是累加，导入会让时长翻倍。
  · `ImportCounts`/`ImportResult` 类型放**契约层**（前端要 import，不能把 `node:sqlite` 拖进浏览器包）。
- **前端**：`SettingsView`「数据备份」分区补两个入口；导入**先预览**（待导入内容 + 条目数）再确认，
  完成后显示逐实体计数（新增/改动/保留/跳过）并自动重新 hydrate（与 `main.ts` 启动那份清单同一组，不刷新页面）。
- **回归**：`user-store-import.test.ts` 7 条（**同一套断言跑 sqlite + json 两个实现**，含防空转）：
  默认合并不覆盖已有值 / 覆盖以快照为准 / **空快照导入条数不变** / readRecords 取更大者 /
  prefs 只填默认字段 / 未知字段丢弃 + 缺主键跳过 + 目录只补新增 / 全量计数核对。
- **验收**：全仓 typecheck 0 错误 · 测试 **914 绿** · 冒烟（临时实例 3580）7 组断言全过。
  ⚠️ **一条既有 flake（与本轮无关）**：`apps/server` 的 `login-window` 测试在**全仓并行跑**时偶发失败
  （Chromium 多出一个 `?` 空标签页 ⇒ 「标签应只有 1 个」断言挂），**单跑必过**。本轮已复验两次。
- ⚠️ bundle 与 dist 均已重打 ⇒ **需重启 3000**。

---

## 2026-11-02（下午）· `#202` 本地书导入（txt / epub）（`dedbbb6`）

- **上游对照**：`model/localBook/`（`LocalBook` / `TextFile.kt` 623 行 / `EpubFile.kt` 481 行）。
  移植的是**判据**不是逐行照抄（上游为 Android 字节流缓存写得很绕，我们整篇解码后按字符偏移切）。
- **`core/local-book`（新包，可单测不碰网络）**
  · `encoding.ts`：BOM（事实）→ **严格 UTF-8**（`fatal:true`；宽松模式会把 GBK 解成乱码还「成功」）
    → UTF-16 零字节规律 → `gb18030` 兜底。零依赖（Node 自带 full-icu 的 `TextDecoder` 支持 gbk/big5/utf-16）。
  · `toc-rules.ts`：**26 条规则整表照搬**上游 `defaultData/txtTocRule.json`。唯一改动 = 把 3 条的
    Java 内联标志 `(?m)`/`(?im)` 剥到 `flags` 字段。生成脚本在 `tmp/gen-toc-rules.py`（避免手抄出错）。
  · `txt.ts`：取规则口径照抄（`csNum >= numE*3`；须比当前最优**多 2 条**才换；`csNum > 70` 直接采用）。
    ★ **偏移是字符不是字节**（上游按字节流读才需要字节）；★ **标题之间无内容 ⇒ 卷名**（`isVolume`，
    阅读器要跳过它取正文）；首标题前内容 ⇒ 前言章 + `intro`（>600 字截断）。
  · `epub.ts`：**自研 zip**（读**中央目录**而非 local header —— 流式写入的 zip 会把 `compressedSize`
    写成 0；解压用 `zlib.inflateRawSync`）+ container.xml → OPF → **EPUB3 nav 优先，退回 EPUB2 ncx
    并递归展开嵌套** → spine；首个目录目标之前的 spine 文件也补成章；正文按 fragment 用 **DOM 遍历**
    截取（上游对序列化 HTML 做字符串切，会把「同样的标签文本出现两次」切错），沿 spine 拼接跨文件章。
    ⚠️ DRM（`META-INF/encryption.xml`）**明确报错**，不静默给空正文（铁律 3）。
- **服务端**：`POST /api/local-books/import?bookUrl=`（新增 `application/octet-stream` 解析器；
  文件名只取 basename + 滤 Windows 非法字符 + 拼完再校验没跳出目录；写盘 → upsert 书 → 全量替换目录；
  **重新导入同一本保留阅读进度与排序**）+ `GET /api/local-books/content`（文件缺失 ⇒ 410 报文件名）。
- **前端**：书架「＋ 导入本地书」（多选，逐条报成功/失败原因）；阅读器新增 `fetchDetail`/`fetchContent`
  两个**统一取数口** —— 本地书没有 `sourceId`，硬走引擎只会得到「源不存在」；批量更新目录显式跳过本地书。
- ★★ **两条容易踩的约定**
  ① `bookUrl`（服务端主键）**由前端算**：`encodeItemKey(itemKey(LOCAL_TAG, {fileName}))`，
     与 `contractToShelfBook()` 读回时的算法**必须对称** —— 否则「打开本地书认成不在书架、进度不记」。
  ② **正文不落库**：章表只存定位（txt 的字符偏移 / epub 的 href+fragment），正文每次从原文件现取。
- **踩坑**：`pickTocRule` 的「距上次标题 <1000 字不计有效章节」会让**小样本**被判成误识别
  （上游同款行为）⇒ 测试样本必须按真实小说规模造（每章 >1000 字），否则测的是兜底分支而不是分章规则。
- **验收**：core 13 条（自造最小 zip）· 全仓 typecheck 0 错误 · 测试 **928 绿** ·
  冒烟（临时实例 3585）7 组 30 项断言全过。⚠️ bundle 与 dist 已重打 ⇒ **需重启 3000**。
- 挂账 **`#212`**：epub 图片/封面 · umd/pdf/mobi/azw · 压缩包批量导入 · epub 每章字数 · 超长章节拆分。

## 2026-11-04（凌晨）· `#250` 阅读界面三处修正（页脚拼接 / 背景图片透明度 / 栏位透明开关）

用户 2026-10-04 00:32 实测三条，全部**先读上游源码**再动手。

### ① 页脚浮在正文上方、正文文字从页脚下端透上来

- **根因不是「页脚定位错了」，而是 `#231` 的根治方案只做了一半**：
  页眉/页脚早已是 `position:absolute`（脱离滚动流治 `#231` 的闪烁反馈环），
  `#249` 又把它们的背景改成 `transparent` ⇒ **被盖住的正文最后几行直接透上来**。
  而**预留 padding 只写在分页模式**（`applyPagedMetrics` 内联），**滚动模式从来没预留**。
- 修法：`.se-scroll` 改 **flex 三段**，对齐上游 `view_book_page.xml` ——
  `ll_header`(wrap_content) + `content_text_view`(**layout_weight=1**) + `ll_footer`(wrap_content)
  ⇒ 正文被**挤压**在两者之间。padding 抽成 **`syncTipPadding()` 两模式共用**。
- `onReaderResize` / `ResizeObserver` 原先都是 `if (!isPaged) return` ⇒ 滚动模式永不重算，已改。

### ② 背景透明度调错了对象

- 上游 `PageView.kt:329-336` `upBg()` 挂 **`LayerDrawable(bgMeanColor, bg)` 两层**；
  `:342-344` `upBgAlpha()` **只给 `bg`（当前背景 Drawable）设 alpha**，第一层恒不透明
  ⇒ **有图时该淡的是「图」，底色不动**。
- 本仓旧实现（**先于本轮存在**）：`bgColorOf()` 内部 `bgWithAlpha(c, s.bgAlpha)` **把 alpha 混进底色**
  ⇒ 「底色在淡、图纹丝不动」。改为返回**纯底色**并**删掉已无调用方的 `bgWithAlpha`**。
- ★ 图片**独占 `.se-panel::before`**：CSS 的 `background-image` **没有独立 alpha 通道**，
  只能给元素加 `opacity`，而那会**连同层文字一起淡**。
- ★ 旧单测 `read-style.test.ts` ⑨ 断言的正是这个 bug（`bgAlpha=50 ⇒ rgba(...,0.5)`），已按新语义重写。

### ③ 标题栏铺图 + 栏位透明开关

- 背景层从 `.se-scroll` **上移到 `.se-panel`** —— `.se-head` 是前者的**兄弟**（在它之外）⇒ 永远铺不到。
- 契约加 **6 个本仓扩展字段**（三处「透明开关 + 不透明度」，**默认全透明**
  ⇒ 与上游 `ll_header`/`ll_footer` **恒透明**同观感）；store 折成 3 个 `--rd-bar-*-bg` 颜色变量
  （**预混色**而非 `opacity`，否则栏内文字一起淡）。
- 顺带把背景图与透明度做成**常驻区块**（原先只在双击编辑器里 ⇒ 用户在「预设」找不到入口）。

### 验收

- 探针 `scripts/probe-250-reader-bg-bars.mjs` **28/28**（临时实例 :3497）：正文下沿 929 ≤ 页脚上沿 929、
  预留 30px ≈ 页脚高 29.8px；图片层 opacity 1/0.4/0 而底色三档全等 `rgb(238,238,238)`；
  `head.top=41` vs `panel.top=40`；分页仍 2 页无回归。
- web 单测新增 `tests/reader-bg-alpha.test.ts` **8/8**；
  core 3 处「防空转：恰好 N 项」**如期变红**（87→93、73→79）后已登记。
- typecheck 7 包 0 错。⚠️ bundle 与 dist 已重打 ⇒ **需重启 3000**。
- 探针新踩的坑：模板字符串内（含注释）不能有反引号；判 inline 残留要读 `el.style.x` 而非 computed；
  `columnWidth` 是带单位字符串要用 `parseFloat`；就绪门限要按冷启动实测放宽（加载 479 源 >32s）。

## 2026-11-04（凌晨）· `#251` 阅读界面二次修正（更多菜单被遮挡 / 页眉页脚回归文档流）

用户 2026-10-04 01:51 二次实测两条，**第一条是 `#250` 自己引入的回归**，第二条证明 `#250` 的修法方向错了。

### ① 「更多」菜单滑不进、一动就消失（像被遮挡）

- **根因**：`#250` 给 `.se-head` 与 `.se-scroll` 同时设了 `z-index:1`。两者 z-index 相同时
  **DOM 靠后的画在上层** ⇒ `.se-scroll` 盖住了菜单悬垂进滚动区的下半截
  ⇒ 命中测试落到滚动区 ⇒ `.rd-more` 的 `@mouseleave` 立刻触发 ⇒ 菜单被收起。
- 修法：`.se-head` 抬 `z-index:2`（侧滑遮罩 z6 / 按钮显隐遮罩 z60 是更靠后的兄弟 ⇒ 仍能盖住标题栏）。
- ★ 探针教训：验「能不能点」**必须用真实 CDP 鼠标事件**（Input.dispatchMouseEvent）——
  `el.click()` 绕过命中测试，元素被遮住了照样「点得动」，假通过。

### ② 页眉页脚透明后正文文字透上来（`#250` 方案根本性错误）

- **根因**：`#250` 用「给滚动容器写 padding-top/bottom」预留页眉页脚高度 ——
  **滚动容器的 padding 会随内容一起滚走**，一滚正文就填进页眉/页脚脚下的区域。
  ★ 教训：**padding 永远造不出「固定不动的屏幕区域」，只有布局本身可以。**
- 修法（即用户要的块级语义）：页眉/页脚**回归文档流**占真实高度（`.rd-tip` 本就是 `flex:0 0 auto`），
  `.se-body` 是**唯一**滚动容器 ⇒ 正文被自己的 `overflow:auto` **裁剪**在栏位之间，
  物理上进不了页眉/页脚的盒子。`#231` 的闪烁反馈环不再成立（栏位在滚动容器外面）。
- 连带清理：删 `syncTipPadding()`；`scrolledDown` 判据从 `.se-scroll.scrollTop`（恒 0 ——
  意味着页眉「自动隐藏」在 `#250` 后**从未触发过**）移到 `onPageScroll` 读 `.se-body.scrollTop`；
  `updateProgress` / 换章回顶的几何基准换 `.se-body`；
  **删 `.se-paged-host` 分页特例**（页眉页脚 absolute + `.se-body height:100%` 与三段布局自相矛盾，
  探针实测分页正文格顶穿页脚 959 > 929）—— 分页与滚动现在共用同一套布局。

### 验收

- 探针 `scripts/probe-251-reader-bars-flow.mjs` **19/19**（临时实例 :3498，视口压到 900x560
  强制长文滚动 —— 1440x1000 下 demo 章节一屏装下，scrollRatio≈1，B 组全是假通过）：
  菜单悬垂进滚动区（menu.bottom=339 > head.bottom=69）+ 中点命中菜单自身 +
  真实鼠标滑入不消失 + 点开「按钮显示设置」；页眉下沿 86 == 正文格上沿、
  页脚上沿 507 == 正文格下沿、滚动后盒子纹丝不动；栏位中心命中栏位自身；分页 1/3 无回归。
- typecheck 7 包 0 错。⚠️ dist 与 bundle 已重打 ⇒ **需重启 3000**。

## 2026-10-04（凌晨）· `#252` 净化规则「正文被大量截断」根因修复（用户 2026-10-04 02:50 报）

### 现场与复现（先取证，不猜）
· 用**临时实例 + 用户数据副本**（DB/kv/源目录只读复制，不碰 3000）抓到《病宠成瘾》
  第 2/4/9 章真章原文（`scripts/repro-252-fetch.mjs`）；
· `scripts/repro-252-apply.ts` **直接调本仓真内核**（不是照抄一遍口径）逐条量吃字：
  ord=33「#14 净化标点」-969 字（第 9 章 1089 → 120，正是用户说的「仅残留一小段」）、
  ord=26「#07 标点——」-642 字。

### 真因：**本仓的正则口径 ≠ 上游 Android/ICU 口径**
Legado 的 `java.util.regex` 基于 ICU，简写类是 **Unicode 感知**的：
`\w = [\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\u200c\u200d]`（**中文算词字符**）；
而 **JS 的 `\w` 恒为 ASCII** 且无开关可改 ⇒ `[^\n\w…]{4,}`、`[^\w「」…●]+$`
这类「吃标点/行尾垃圾」的规则**反向命中**，把整章中文当垃圾吃掉。
叠加缺陷：Java 内联标志 `(?i)/(?m)/(?s)` 在 JS 里是**非法分组** ⇒ 启用规则 46 条里
**18 条整条静默失效**（净化一直是半残的，这也是「前置转换没跑 ⇒ 后续规则误伤」的成因）。

### 修法
新增 `apps/web/src/utils/regex-android.ts`：① 简写类 Unicode 化（区分字符类内/外）；
② 内联标志转 JS flags（中间出现的按无法等价处理 ⇒ 去掉 + 留痕）；
③ u 模式兼容（`\–`/`\×` 去掉反斜杠，**SyntaxCharacter 必须保留**）。
另加**灾难性删除护栏**（上游靠超时中断自动禁用规则，JS 单线程中断不了 ⇒ 按后果兜底）：
单条规则删 >50% 且 >200 字 ⇒ 本次不采用 + `warnOnce` 点名。

### 验收
三章保留率 100%/53.1%/11.0% ⇒ **94.4%/100%/100%**；正文规则「编译失败」18 ⇒ **0**；
单测 +8（防空转齐全）web 全量 242/242；typecheck 7 包 0 错。
⚠️ dist 与 bundle 已重打 ⇒ **需重启 3000**。

### 阶段划分（本轮只做 #252，其余已登记编号）
一期：`#253` 净化页全选/反选+批量 · `#254` 标题栏替换开关 · `#255` 选中工具栏改造 ·
`#256` 高亮标记一期（背景/字色/粗斜体/下划线删除线 + 多套预设）。
后续：`#257` `@js:` 替换（17 条规则依赖）· `#258` 高亮高级样式（阴影发光/着重号/字体）·
`#259` `\b`/`\B` 的 Unicode 词边界。下一个可用号 `#260`。
