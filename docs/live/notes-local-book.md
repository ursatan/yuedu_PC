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

### 已知边界（挂账 `#212`）
epub 内嵌图片 / 封面不展示 · 只支持 txt/epub（umd/pdf/mobi/azw3/azw 未做）· 压缩包批量导入未做 ·
epub 每章字数未统计 · 超长章节不自动拆分 · txt 目录的 `tocUrl` JS 净化刻意不做。

---

## ★ 未结案缺口（`#217` / `#228`，登记在 [`backlog.md`](backlog.md) §5）

> `#263`（2026-10-06）二轮瘦身时从 `backlog.md` §5 **原文搬来**（信息未删，只为让编号清单达标）。

### `#217` 服务端不校验 `bookUrl` 与 `originName` 的一致性

⚠️ **2026-10-02 晚二次取证推翻了原结论**：原记「`originName` 落库为空 ⇒ 取正文 500 文件名越界」，
但实测**走前端导入不复现** —— `bookUrl` 形如 `loc_book://文件名.txt` ⇒ SQLite `origin_name` 有值、
`GET /api/local-books/content` 正常返回正文。当初判定「复现」的那次是**用 python 直接 import**，
`bookUrl` 形如 `loc_book%00{"fileName":"…"}` ⇒ **另一种形态**。

⇒ **真正的缺口是**：服务端**不校验 `bookUrl` 与 `originName` 的一致性**，任何非 `importLocalBookFile`
途径写进去的书（脚本 / curl / 手改 DB）都会让 content 端点拿不到文件。
**修法建议**：导入端点之外也允许写库时**强制 `originName` 由 `bookUrl` 推导**，
或在 content 端点对「`originName` 空 ⇒ 从 `payload.fileName` 兜底」并 `warnOnce`。
★ **判据**：`GET /api/user/books` 的 `bookUrl` 形态 与 `originName` 是否自洽。

### `#228` 关掉阅读浮层重开后，从详情页点目录进正文报 500

（`#227` 探针副产物，2026-10-03）症状：`detailErr = 正文加载失败：Internal Server Error`，
`sourceId = loc_book`，payload `{index:0}`。

★ **读缓存能绕过** ⇒ 「书架点封面直接进正文」正常，只有「关闭 → 重开 → 详情页点目录」这条路径暴露
⇒ 高度怀疑 `it0` / `bookUrl` 在**重开路径**上算错（`#220` 修的是另一条赋值点）。
★ **判据**：重开后 `GET /api/local-books/content` 的 `bookUrl` 与 `GET /api/user/books` 里那一行是否一致
+ 服务端 500 的具体堆栈。
