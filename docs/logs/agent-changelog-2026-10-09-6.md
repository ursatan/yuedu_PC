# 变更记录 · 2026-10-09（第 6 册）

> 同日多批按 `-2`/`-3`… 续号，**只追加**。本册从第十七批起。

---

## 第十七批（`#212` Step 3，2026-10-09）：压缩包批量导入（只做 zip）

### 做什么

把一个 `.zip` 当**容器**：枚举条目 → 挑出可导入的书（txt/epub/umd）→ **逐本**走与单本导入
**完全相同**的落库路径。前端 accept 加 `.zip`，确认时按后缀分流。

### 设计口径（都与「想当然」不同）

- **zip 读取器抽唯一实现** `local-book/zip.ts`：原先内联在 `epub.ts`（`readCentralDirectory`/
  `readEntryBy`/`EpubReader`）。批量导入要用**同一套判据** ⇒ 按仓内铁律（`#247`/`#312`）
  抽出，`epub.ts` 与 `archive.ts` 共用。
- **只做 zip**：rar/7z 的算法（RAR 专有 / LZMA）**没有纯 JS 实现**，引原生二进制会在
  Electron + Web 自托管两条线上都带分发包 ⇒ 遇到**明确报错**（铁律 3），不静默跳过。
  **不支持 ZIP64**（条目数 >65535 或单文件 >4GB）：EOCD 的溢出哨兵 + ZIP64 locator 签名
  一起判，报错**直说是 ZIP64**，别让用户对着一句「中央目录为空」发懵。
- **递归子目录**（真实书库常是「分类/书.zip」两层）。
- **跳过 macOS 垃圾**：`__MACOSX/`、`._*`、`.DS_Store` —— 它们是资源派生文件，会被误判成书。
- **单条失败不中断整包**：一个坏 epub 不该让另外 50 本导不进来；失败**逐条带原因**返回。
- **上限 `maxBooks` 默认 300**：防一次请求打爆内存/CPU（每个 epub 解析要读全部 XHTML 算字数）；
  超出**报数**（`skipped`），不静默丢弃。
- **服务端一次收包、内部逐本落库**：若让前端枚举后发 N 次请求，前端要自己解 zip
  （多一份会被写歪的实现），且 N 次往返在百本量级既慢又易断。

### ★★ 本批最关键的判据：主键必须与单本一致

压缩包内每本书的主键由**服务端**算（前端拿不到包内文件名）；而前端打开书时用
`localBookUrlOf(文件名)` 算 key 去书架里找。**两条式必须相同**，否则表现成
「导进去了但打不开 / 不在书架」。

历史遗留：`defaultLocalBookUrl()` 返回 `loc_book://<名>`，与前端算式
`encodeItemKey(itemKey('loc_book',{fileName}))` **不同** ⇒ 脚本/curl 直导的书前端认不出。

**修法**：把主键算法**下沉到契约层**（`contract/user-data.ts`）：
`localBookItemKey()` / `encodeItemKey()` / `localBookUrlOf()` 三个函数成为**唯一实现**；
前端 `utils/local-book-key.ts`、`utils/user-map.ts` 改为**委派**（对外签名不变），
`defaultLocalBookUrl()` 改调 `localBookUrlOf()`。`fileNameFromLocalBookUrl()` 保留对
老形态 `loc_book://` 的兼容（三种形态都要认）。

**对偶断言**：`zip 内书 bookUrl === localBookUrlOf(名)`（core 测试锁住）。

### 回归：Step2 的 `abs()` 判据收窄

Step2 为修 srcdoc 里 `/api/...` 抛错，把 `abs()` 写成「首字符是 `/` 就拼 ORG」——
**过宽**：站点自己的根相对图（`/LoadImage.ashx/x.jpg`）会被错认成「本服务的图」
⇒ 代理到 `127.0.0.1` ⇒ 404。本批**收窄为只认 `/api/` 前缀**（站点根相对图仍交 `<base href>`）。
这批同时补了**对偶测试**（`/api/` 放行 ↔ 站点 `/Uploads/...` 不动）。

### 改动面

- **core** 新增 `local-book/zip.ts`（zip 唯一实现）、`local-book/archive.ts`
  （`listArchiveBooks` / `importLocalBookArchive` / `ArchiveImportResult`）；
  `epub.ts` 删内联 zip 改用 `zip.ts`；`index.ts` 的 `defaultLocalBookUrl()` 改调 `localBookUrlOf()`；
  `contract/user-data.ts` 新增主键三函数。
- **server** 新增 `POST /api/local-books/import-archive`；把单本导入的落库逻辑抽成
  `persistLocalBook()`（**单本与批量共用**，`#212` Step3 抽出）。
- **web** `user-data.ts` 新增 `importLocalBookArchive()`；`ShelfView.vue` accept 加 `.zip`、
  按后缀分流、归组用**服务端回执的 `bookUrl`**（别照抄单本的「前端预算主键」写法）、
  失败 toast 截断 5 条；`html-shell.ts` 的 `abs()` 判据收窄。

### 验证（全部真跑）

- **core 单测 43/43**（新增 7 条：枚举挑书/跳垃圾/递归子目录 · txt+epub 混装装配 ·
  坏条目不中断且带原因 · `maxBooks` 报数 · ZIP64 明确报错 · **主键一致性（核心）** ·
  直导路径同主键）。其中一条既有断言（锁 `loc_book://` 旧形态）**按新口径改正**并注明原因。
- **web 单测 396/396**（新增 3 条 resource bridge 对偶：`/api/` 放行 · 站点根相对不动 ·
  相对地址不碰；node:test 口径 `tsx --test tests/**/*.test.ts`）。
- typecheck：core(tsc) / server(tsc) / web(vue-tsc) 全 **0 错**。
- **端到端冒烟（临时实例 3499，DEFLATE zip）8 项全 PASS**：
  `IMPORT 200 {ok:2,failed:1,total:3}` · 坏 epub 逐条带原因「不是有效的 ZIP」·
  mac 垃圾与 `.md` 未混入 · 格式识别（txt/epub）· **主键是 `loc_book%00{"fileName":…}` 形态** ·
  回执 `bookUrl` 能取到正文（index=1「第一章 起点」）。**对偶**：非 zip ⇒ 400
  `ARCHIVE_READ_FAILED`；空体 ⇒ 400 `EMPTY_BODY`（都不是 500）。
- server bundle 18.2MB（patch 3/3）；前端 dist 重建（`.zip` accept 与中文文案已 grep 到）。
- `pnpm check:docs` 超标 0。

### 待办

- Step4：mobi/azw3（移植优先，允许引 npm 包）+ PDF（优先，纯图片渲染走漫画通路）。
- ⚠️ **服务端 + 前端都改 ⇒ 需重启 3000**。
- `#212` 全步完成后 **回主线 `#217`**。

---

## 第十八批（`#212` Step4，2026-10-09）：MOBI/AZW3 完整移植 + PDF 前端渲染 ⇒ `#212` 全步完成

### 缘起

`#212` Step4 = 本地书最后两种格式。用户拍板两条：**PDF 走「纯前端 pdf.js 渲染」**（引入
`pdfjs-dist`，浏览器画 canvas，服务端只发原始字节）；**MOBI/AZW3 走「完整移植 KF6+KF8+三种解压」**
（照上游 `lib/mobi` 逐文件移植，不引 npm 包）。

### 交付（code）

- **core** 新增 `local-book/mobi.ts`（~950 行，零依赖完整移植：PDB 容器 / PalmDOC+MOBI 头 /
  EXTH / Plain+LZ77+Huffcdic 三种解压 / INDX-TAGX-CNCX 目录 / KF6 `<mbp:pagebreak>` 切节 /
  KF8 skeleton+fragment 拼装 / 正文清洗 `recindex`→`<img src>`）与 `local-book/pdf.ts`
  （结构解析：页数 + 每 10 页切章；`/Encrypt` 明确拒绝；魔数 `%PDF-`）。
  `index.ts` 接两分支：PDF ⇒ `type=image|local` + `variable.pdfPageCount`，章 `paragraphs`
  为页标记地址；MOBI ⇒ `type=text|local` + `variable.mobiKind`，章 url `<idx>:<href>`。
  `readLocalBookContent` 加 `pdfPageUrl` 注入点（同漫画段落出口）。
- **server** `persistLocalBook` 增 MOBI 封面抽取（EXTH `coverOffset` → 资源记录 → blob，
  MIME 按魔数猜，猜不出不谎报）；新增 `GET /api/local-books/file`（整本 PDF，ETag/304，
  `private, max-age=86400`）+ `mimeOfLocalFile`/`mimeOfImageMagic`。
- **web** 新增 `PdfPages.vue`（`pdfjs-dist` 逐页串行画 canvas，`workerSrc` 用 `?url` 指定）；
  `ReaderOverlay.vue` 加 `isPdfChapter` 分支（**排在 `isComic` 前**）；`reader.ts` 透传 `kind`；
  `ShelfView.vue` accept/文案扩到 6 格式 + zip。
- **desktop** `BOOK_EXTS`/`BOOK_FILE_RE` 扩到 6 项；`desktop-lib.test.mjs` 三条断言同步。

### 验证（全部真跑）

- **core 单测 55/55**（新增 PDF 5 条 + MOBI 6 条 + **readMobiCover 1 条**）；desktop **37/37**；
  typecheck core(tsc) / server(tsc) / web(vue-tsc) 全 **0 错**。
- **端到端冒烟（临时实例 3211，数据目录副本）**：PDF 25 页 ⇒ 3 章（10/10/5，末章页码
  `[20..24]`），`type=320`、`variable.pdfPageCount=25`；`/file` 首取 200 `application/pdf`
  + ETag，`if-none-match` 命中 **304**、错 ETag **200**（对偶）、字节与源文件 `cmp` 一致；
  MOBI 导入 `type=264`、`mobiKind=KF6`、封面 blob `image/jpeg` **160 字节与 fixture JPEG 逐字节相同**；
  zip 内含 pdf+mobi+txt **3/3 成功**；加密 PDF ⇒ 400「不支持加密 / 带口令」；坏 MOBI ⇒ 400
  带原因；不支持后缀 `.azw` ⇒ 400 且文案列出 6 个已支持格式（对偶）。
- server bundle 18.2MB（patch 3/3）；前端 dist 重建（`pdf.worker.min-*.mjs` 与 `pdf-*.js`
  chunk 在，`rd-pdf`/`pdf-page`/`.mobi`/`azw3` 均 grep 到）。

### ★ 本轮踩坑（写进 notes，防复犯）

- **MOBI 头字段偏移一律相对 record0 起点**（`identifier@16`…`firstImageIdx@108`…`INDX@244`），
  **不是 `16+N`**。单测 fixture 与冒烟 fixture 起初**都**写成 `16+N` ⇒ `readMobiCover` 取回的是
  record0 的 322 字节头而非资源记录里的 JPEG。**单测没发现**是因为原来没有一条断言碰封面
  ⇒ 本轮补 `readMobiCover` 单测（含「不许瞎给一条记录」对偶）后才暴露。冒烟（真 blob 字节）
  先于单测发现该问题——印证「功能面交付必须跑真数据 × 真语料」。

### 待办

- ⚠️ **服务端 + 前端都改 ⇒ 需重启 3000**。
- `#212` **全步完成** ⇒ 回主线 **`#217`**（注意 Step3 主键下沉可能已收敛其「两形态差异」，待验）。
