# 本地书（`#202`，txt / epub）

> 本文件由 `docs/live/agent-notes.md` 于 2026-10-02 按主题拆出（`#213`）——**原文搬运，未删信息**。
> 索引见 [`agent-notes.md`](agent-notes.md)；纪律总纲见 [`memory.md`](memory.md)；工具/命令见 [`handover-manual.md`](handover-manual.md)。

## 本地书（`#202`，txt / epub）

**分层**：`core/local-book`（纯解析，可单测）· 服务端 2 端点 · 书架导入入口 · 阅读器取数口。

### 四条不变量（违反的代价都是「静默」的）
1. **`bookUrl` 由前端算**：`encodeItemKey(itemKey(LOCAL_TAG, {fileName}))`。服务端按它落库；
   `contractToShelfBook()` 读回时算出的 key 必须与它相同 —— 否则本地书被判成「不在书架」，
   续读进度 / 书签 / 高亮全部丢失（**最容易踩、症状最像「功能没做」的一条**）。
2. **正文不落库**：`chapters` 行只存**定位**（txt = 字符偏移 `start/end`；epub = `url` 的
   `href#fragment` + `startFragmentId/endFragmentId` + `variable.nextUrl`）。一本 20MB 的 txt
   全量入库会让 SQLite 与「导出快照」一起爆炸。
3. **失败必须可解释**：文件缺失 ⇒ **410 并报出文件名**；DRM epub ⇒ 明确说「不支持解密」；
   不支持的后缀 ⇒ 报「暂不支持 X（当前支持 txt/epub）」。**任何情况下都不给静默空白**。
4. **不执行外来文件里的脚本**：上游支持用户 JS（`AppConfig.bookImportFileName`、`tocUrl` 里的
   JS 片段）改写书名/章节名；本仓导入**只做正则**。

### 解析判据（照上游，逐条可核对）
- **编码**：BOM（事实）→ **严格 UTF-8**（`fatal:true`；宽松模式会把 GBK 解成乱码还「成功」）
  → UTF-16 零字节规律 → `gb18030` 兜底。零依赖（Node 自带 full-icu 的 `TextDecoder`）。
- **TXT 分章**：规则表**整表照搬** `assets/defaultData/txtTocRule.json`（26 条 / 12 条默认启用；
  唯一改动 = 把 Java 内联标志 `(?m)`/`(?im)` 剥到 `flags`，JS `RegExp` 不接受内联写法）。
  选规则：`csNum >= numE*3` 且须比当前最优**多 2 条**才换，`csNum > 70` 直接采用。
  章节 `start` = 标题之后、`end` = 下个标题之前；**标题之间无内容 ⇒ 卷名**（`isVolume`）；
  首标题前内容 ⇒ 前言章 + `intro`（>600 字截断）；无规则命中 ⇒ 按 10KB 硬切。
  ⚠️ 因「距上次标题 <1000 字不计有效章节」，**小样本会被判成误识别**（上游同款）
  ⇒ 写 txt 分章测试**必须按真实小说规模造样本**（每章 >1000 字），否则测的是兜底分支。
- **EPUB**：zip 读**中央目录**（local header 的 `compressedSize` 可能是 0）+ `zlib.inflateRawSync`；
  `container.xml` → OPF → **EPUB3 nav 优先，退回 EPUB2 ncx（递归展开嵌套）** → spine；
  首个目录目标之前的 spine 文件也补成章（封面/扉页）；正文按 fragment 用 **DOM 遍历**截取
  （对序列化 HTML 做字符串切会在「同样的标签文本出现两次」时切错），并沿 spine 拼接跨文件章。
- **UMD**（`#212` ②a，`umd.ts`，**零依赖自研**）：魔数 `89 9b 9a de` →
  主块循环 「`#` + [2B LE type][1B flag][1B len+5]」 + 附加块「`$` + [4B checkNum][int32 len+9]」。
  **正文分散在若干压缩分片里**（type 132 主块的 checkNum ≠ 附加块 checkNum），
  `inflateSync` 解压后按顺序拼接 ⇒ 再按 type 131 的**字节偏移**切章；
  `0x2029`（Unicode 段分隔符）→ `\n`。⚠️ 正文压缩是 **zlib 头**（`inflateSync`），
  **不是** epub 那种裸 deflate（`inflateRawSync`），两者别混用。
  ⚠️ **主块读 checkNum 后必须把块内余量跳完**（129 的正文就在余量里），否则游标错位、后续块全不认。

### `#212` ① 进展（按四步走）
- **⑥ tocUrl 净化**（`sanitize.ts`）：**刻意不 eval** —— 只做受支持纯表达式子集
  （`@replace:正则@替换` / `@trim` / `@all` / 空串）；不支持 ⇒ 保留原标题 + `warnOnce`（铁律 3）。
  ★ 实测上游 26 条内置规则的 `replacement` 字段**全部为空串** ⇒ 默认行为本就是「不净化」。
- **⑤ 超长章节拆分**（`txt.ts splitLongChapters`）：章长 > `MAX_LENGTH_WITH_TOC`(102400) ⇒
  原章退化为 `isVolume=true` 卷名（`end=start`），正文按 10KB 重切，子章 `原标题(1)(2)…`。
- **④ 每章字数**：epub 由 `epubChapterWordCounts()` 逐章读出后统计（曾硬编码 0）；UMD 用去空白字符数。
- **②a UMD**：见上。
- **②b epub 内嵌图 / 封面（Step2）**：
  - 含图章**顺带**返回 `html` 字段（与 `paragraphs` 并存）；**无图章不出 `html`**
    ⇒ 继续走段落渲染，保住字号/行距/高亮。前端 `isHtmlChapter = !!r.chapter?.html`
    走 `<iframe srcdoc>` 通路（`#352` 已规定「html 存在时正文分支优先」）。
  - 图片地址 = 根相对 `/api/local-books/asset?bookUrl=…&path=…`（同源）。
    core 不认识 HTTP，只接受抽象 `toAssetUrl(zipPath)`。
  - ★★ iframe 内图片必须放行两道：`abs()` 见 `/api/` 前缀拼 ORG（srcdoc 的
    `baseURI=about:srcdoc` 会让 `new URL` 抛；**判据只认 `/api/`**，站点根相对图仍交 base）；
    `prox()` 见 `ORG+'/api/'` 前缀原样返回（**只改 resource bridge，NET 桥不动**）。
  - ★ epub 净化口径 = **留文字也留图**（上游 `formatKeepImg` 是「只留 img、文字全丢」）：
    去 `script/style/title/rp/rt` + 所有属性，只留 `img` 的 `src`/`alt`。
  - ★ 外链图判据 `/^[a-z][a-z0-9+.-]*:/i` ⇒ 丢弃；**必须有**，否则 `normaliseHref`
    会把 `https://a/b.png` 拼成 `OEBPS/Text/https:/a/b.png` 这种假路径。
  - ★ 封面落点 = **源封面** ⇒ 写 `coverUrl`（不是 `customCoverUrl`）；独立 blob key
    `localcover-<sha256(bookUrl).slice(0,32)>`（**不复用** `coverBlobKey`，否则重导入会
    覆盖用户自选封面）；条件 `!existing?.customCoverUrl`；失败只 `console.warn` 不阻导入。
- **③ 压缩包批量导入（Step3，只做 zip）**：
  - zip 读取器抽**唯一实现** `local-book/zip.ts`（`readCentralDirectory`/`readEntryBy`），
    `epub.ts` 与 `archive.ts` 共用（原先内联在 `epub.ts`）。
  - `local-book/archive.ts`：`listArchiveBooks()` 枚举 + `importLocalBookArchive()` 逐本装配。
    **递归子目录**（真实书库常是「分类/书.zip」）；跳过 `__MACOSX`/`._*`/`.DS_Store`
    （资源派生文件会被误判成书）；**单条失败不中断整包**，逐条带原因；`maxBooks` 默认 300，
    超出**报数**（`skipped`）。
  - 服务端 `POST /api/local-books/import-archive`：**一次收包、内部逐本落库**；与单本共用
    `persistLocalBook()`（落盘→抽封面→保进度→upsert→替换目录）。
  - ★★ **主键必须与单本一致**：把主键算法**下沉契约层**（`localBookItemKey`/`encodeItemKey`/
    `localBookUrlOf`），前端 `local-book-key.ts` / `user-map.ts` 改为**委派**。
    `defaultLocalBookUrl()` 历史返回 `loc_book://<名>`（与前端算式不同 ⇒ 前端判成「不在书架」），
    现改调 `localBookUrlOf()`；`fileNameFromLocalBookUrl()` 保留老形态兼容。
  - 前端 `ShelfView`：accept 加 `.zip`，按后缀分流（`.zip`→批量端点 / 其余→单本端点）；
    归组用**服务端回执的 `bookUrl`**（前端算不出包内主键，别照抄单本写法）。
  - ★ 不支持 rar/7z（无纯 JS 实现）⇒ **明确报错**；ZIP64 同样直说。
- **未做**：mobi/pdf/azw3（挂账同编号后续步）。

---

## ★ 未结案缺口（`#217` / `#228`，登记在 [`backlog.md`](backlog.md) §5）

> `#263`（2026-10-06）二轮瘦身时从 `backlog.md` §5 **原文搬来**（信息未删，只为让编号清单达标）。

### `#217` 服务端不校验 `bookUrl` 与 `originName` 的一致性

⚠️ **2026-10-02 晚二次取证推翻原结论**：原记「`originName` 落库为空 ⇒ 取正文 500」，
实测**走前端导入不复现**；当初判「复现」的那次是 **python 直导**（另一种 `bookUrl` 形态）。
⇒ 真缺口 = 服务端**不校验两者一致性**，任何非 `importLocalBookFile` 途径写入的书
（脚本 / curl / 手改 DB）都可能让 content 端点拿不到文件。
**修法**：导入端点之外写库时**强制 `originName` 由 `bookUrl` 推导**，或 content 端点对
「`originName` 空 ⇒ 从 payload 兜底」并 `warnOnce`。
★ **判据**：`GET /api/user/books` 的 `bookUrl` 形态 与 `originName` 是否自洽。
★ `#212` Step3 附带：主键算法下沉契约层后，`defaultLocalBookUrl()` 也产前端同形主键 ⇒
本条提及的「两形态差异」**可能已被收敛**，待单独验证。

### `#228` 关掉阅读浮层重开后，从详情页点目录进正文报 500

（`#227` 探针副产物，2026-10-03）症状：`detailErr = 正文加载失败：Internal Server Error`，
`sourceId = loc_book`，payload `{index:0}`。
★ **读缓存能绕过** ⇒ 只有「关闭 → 重开 → 详情页点目录」暴露 ⇒ 疑 `it0`/`bookUrl`
在**重开路径**上算错。★ **判据**：重开后 content 请求的 `bookUrl` 与书架那行是否一致 + 500 堆栈。
