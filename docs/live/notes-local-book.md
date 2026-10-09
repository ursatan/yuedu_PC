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
