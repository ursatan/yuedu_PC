# 本地书（`#202` / `#212`，txt / epub / umd / pdf / mobi / azw3）

> 本文件由 `docs/live/agent-notes.md` 于 2026-10-02 按主题拆出（`#213`）。
> 索引见 [`agent-notes.md`](agent-notes.md)；纪律总纲见 [`memory.md`](memory.md)；工具/命令见 [`handover-manual.md`](handover-manual.md)。
> ★ **各格式的完整判据 / 踩坑长文已移到 [`.workbuddy/memory/topics/60-存储-用户数据-导入持久化.md`](../../.workbuddy/memory/topics/60-存储-用户数据-导入持久化.md)**（本文件只留结论与防线）。

**分层**：`core/local-book`（纯解析，可单测）· 服务端端点 · 书架导入入口 · 阅读器取数口。

### 四条不变量（违反的代价都是「静默」的）
1. **`bookUrl` 由前端算**：`encodeItemKey(itemKey(LOCAL_TAG, {fileName}))`。服务端按它落库，
   读回时算出的 key 必须相同 —— 否则被判成「不在书架」，续读/书签/高亮全丢。
   ★ `#212` Step3 已把主键算法**下沉契约层**（`localBookUrlOf` 等），前端两文件改委派。
2. **正文不落库**：章行只存定位（txt = 字符偏移 `start/end`；epub = `href#fragment` +
   `start/endFragmentId` + `variable.nextUrl`；pdf = 页码区间；mobi = `<idx>:<href>`）。
3. **失败必须可解释**：缺文件 ⇒ **410 报文件名**；DRM epub / 加密 PDF ⇒ 明说；不支持后缀 ⇒
   报清单。**任何情况下都不给静默空白**。
4. **不执行外来文件里的脚本**：上游支持用户 JS（`bookImportFileName`、`tocUrl`）本仓**只做正则**。

### 支持格式与类型位（改一处须同步三处：服务端端点 / 桌面端文件关联 / 前端 accept）
- `.txt .epub .umd` —— 文本类。
- `.pdf` ⇒ `BookType.image | BookType.local`（**不叠 text**）⇒ 前端走漫画通路（`PdfPages.vue` 画 canvas）。
- `.mobi .azw3` ⇒ `BookType.text | BookType.local`，`variable.mobiKind` 记 KF6/KF8。
- `.zip` ⇒ **批量导入**（服务端 `import-archive` 一次收包逐本落库），accept 单列。

### ★★ 三条最易复犯
- **MOBI 头字段偏移一律相对 record0 起点**（`identifier@16`…`firstImageIdx@108`…`INDX@244`），
  **不是 `16+N`**。造 fixture 写错 ⇒ 封面取成 record0 字节头（Step4 真踩；单测当时无封面断言未发现）。
- **`isPdfChapter` 必须排在 `isComic` 前**：PDF 书 `kind` 也是 `image`，否则落进漫画分支把
  「页标记地址」当图片喂 `<img>` ⇒ 全是破图。判据 = 「`detail.kind==='image'` 且本章 `paragraphs`
  全含 `/pdf-page?`」。
- **pdf.js worker 必须 `?url` 显式指定 `workerSrc`**（版本须与 `pdfjs-dist` 完全一致，否则拒载）。

---

## 判据缺口（`#217` / `#228` **均已结案**）

> `#263`（2026-10-06）二轮瘦身时从 `backlog.md` §5 **原文搬来**（信息未删，只为让编号清单达标）。

### `#217` ✅ 已结案（2026-10-09）：`originName` 与 `bookUrl` 的自洽性

**取证过程（别再重复走一遍）**：
- 2026-10-02 晚二次取证**推翻原结论**：原记「`originName` 落库为空 ⇒ 取正文 500」，实测**走前端导入不复现**；当初判「复现」的那次是 **python 直导**（另一种 `bookUrl` 形态）。
- 2026-10-09 本轮实测（临时实例 3217 + raw SQL 直改制造最脏数据）：
  · `POST /api/user/books/batch` 确实把 `originName` 冲成 `""`（用 `emptyShelfBook()` 起底）；
  · `content`/`file` 端点的**读时兜底**（`originName || fileNameFromLocalBookUrl(bookUrl)`）**能挡住**，返 200 正常正文；
  · **但 `asset` 端点不行**：它**先**用 `extOf(book.originName ?? '')` 判 epub、**后**才兜底 ⇒ 一本真 epub 被误判「非 epub」回 **400**，内嵌插图/封面整批取不到；
  · **`content` 端点还有一条更隐蔽的**：它把**原样的 `book`**（`originName` 可能为空）传给 `readLocalBookContent`，而后者凭 `originName` 判格式 ⇒ `ext === ''` ⇒ 落进「先 txt 后 epub」试探 ⇒ **真 epub 被当纯文本按字节切，正文返回 zip 二进制**（`PK\x03\x04…mimetype application/epub+zip`），且因 `paragraphs.length > 0` 连下面那条报错都绕过了。

**修法（三处，全部落地）**：
1. **判据唯一实现**：`@yuedu/core` 新增 `normalizeLocalBookOriginName(book)`（写时归一）—— 空 `originName` 由 `bookUrl` 反推；非空不动；非本地书不碰；返回新对象。服务端**所有写书路径**（`PUT /api/user/books`、`batch`、cover 三端点、`saveBook`）都过它。
2. **`asset` 端点**：把「是不是 epub」的判据挪到读时兜底**之后** —— `fileName` 只算一次，三个端点（content/asset/file）共用同一个值。
3. **`content` 端点**：把 `{ ...book, originName: fileName }` 传给 `readLocalBookContent`；并**删掉**该函数里那条「先 txt 后 epub」的试探分支，未知后缀改为**明确报错**（`asTxt()` 对 zip 字节不抛错 ⇒ 试探的「成功」其实是把二进制当文本切，比报错坏得多）。

★ **判据**：`GET /api/user/books` 的 `bookUrl` 形态 与 `originName` 是否自洽。
★ **回归锁**：`core/user-store.test.ts`（归一三条边界 + 三形态 + 不改入参）、`core/local-book.test.ts`（空 `originName` 时 epub 不许拿乱码）。
★ `#212` Step3 附带：「两形态差异」（`loc_book://` vs `loc_book%00{…}`）**已随主键算法下沉收敛**，本轮实测确认两者都能反推。

### `#228` ✅ 已结案：关掉阅读浮层重开后，从详情页点目录进正文报 500

（`#227` 探针副产物，2026-10-03 登记；**同日 `bb79d78` 已修**；2026-10-10 本轮补**回归锁**）
症状：`detailErr = 正文加载失败：Internal Server Error`（`sourceId = loc_book`）。

**根因链**（与 `#217` **同源**，每一环都实测过 —— 当初疑「`it0`/`bookUrl` 在重开路径上算错」是**误判**）：
1. 本地书主键由**前端**算（`loc_book` + NUL + `{"fileName":"x.txt"}`），文件名**只在 payload 里**；
2. **前端契约里没有 `originName`** ⇒ 任何一次 `PUT /api/user/books`（**关浮层时同步进度就是它**）
   都会把它**覆盖成 `''`** —— 这正好解释「**读缓存能绕过**」（缓存根本不走 content 端点）；
3. 旧代码 `localBookPath(book.originName ?? '')` 抛「文件名越界」，而**那行在 try 之外**
   ⇒ Fastify 兜成**裸** 500（**没有 JSON 信封** ⇒ 前端 `j?.detail` 取不到原因，
   只剩 `Internal Server Error` 这一句）。

**为什么 backlog 一直挂「待办」**：修了代码没同步状态（**登记债**）。本轮补的是**锁**——
`apps/server/src/index.ts` **不导出任何东西**（单体入口，单测 import 不到）⇒ content/asset/file
三个端点那段判据**从未被自动化测试覆盖**，只在 10-03 手工验过一次。
现已抽到 `apps/server/src/local-book-file.ts`：`resolveLocalBookFile` = 反推 → 拼路径 → 越界 → 存在性，
**契约：对任何输入都不抛**，失败一律 `ok:false` + **410 + 说清原因**（`localBookFileName` 供 `asset`
先判格式用；`safeLocalBookName`/`localBookPath` 一并入住）。

- ★ **回归锁**：`apps/server/src/__tests__/local-book-file.test.ts` **12 条**（含「任一组脏输入都不抛」穷举 **7×12 组合**；A/B 实证：去掉反推 ⇒ **5 条 fail**，方向正确）。
- ★ **判据**：content/asset/file 三端点对脏行只回 **200 / 410**，**绝不 500**。
- ★ **连带修复**：`patch-bundle.mjs` 的 `fs\d?` / `require\d?` 正则只认**个位数**编号 —— 新增一个 `import fs` 的模块就让 esbuild 编号涨到两位（`fs10`）⇒ 构建以「命中 2/3」失败。已改 `\d*`（对整类生效）。
