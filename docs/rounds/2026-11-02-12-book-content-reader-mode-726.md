# 2026-11-02-12 · #726 书籍正文阅读模式（B 窄口径）落地：净化闭环 · 图集互斥 · 书签锚定

**日期**：2026-11-02
**编号**：`#726`（`#712` 在途改动的补全与收口）
**关联**：`#569`（P3 站点定制 · 阅读模式）· `#583`（书籍正文回文本分支）· `#634`（书籍正文阅读模式挂账）
**改动面**：`apps/web`（`stores/reader.ts` · `utils/reader-mode.ts` · `utils/chapter-text.ts` · `components/ReaderOverlay.vue` · `tests/reader-mode-569.test.ts` · 新增 `tests/reader-mode-726.test.ts`）· `packages/core/src/site-customize.ts` + 其测试
**未动**：`docs/live/backlog.md`（合并建议见 §7）· 引擎 · `data/**`

## 0. 结论

| 事项 | 结果 |
|---|---|
| 坑① 净化/替换规则作用于抽取文本，且关闭还原拿原文 | ✅ 修 + 锁（2 条） |
| 坑② 漫画 / PDF 与文本化互斥 | ✅ 修 + 锁（1 条，覆盖 5 种输入） |
| 坑③ 书签 / 高亮偏移随开关失准 | ✅ 修 + 锁（2 条：同段文本 / 多处不挪） |
| `uiMarks`（本章说/段评） | 保持不渲染 + 每会话一次轻提示（成本低，见 §3） |
| 简繁转换瞬态 | ✅ 顺手修（清 `convertedChapter`），见 §4 |
| `#634` | **建议结案**（B 窄口径已落地；剩用户实机确认） |
| 方向 | 仍是 **B 窄口径**：书籍 HTML 正文 → `paragraphs`，**不新增书籍 iframe 分支** |

### 来龙去脉

`#712` 的实现是**评估完成后约 35~45 分钟**在同一工作区写下的（文件 mtime 16:23~16:31；评估提交 `813d6e3` 15:46），
写完但**没有 rounds、没有提交**，也没补齐三个已知坑。本轮 `#726` 只做「补齐 + 验证 + 落库」，
没有偏离「转 paragraphs、不开 iframe」的既有方向（评估结论见
`docs/rounds/2026-11-02-06-book-content-reading-mode-eval.md`）。

## 1. 坑①：净化/替换规则作用于抽取文本

### 改法

| 位置 | 改动 |
|---|---|
| `apps/web/src/stores/reader.ts` `replaceContext(title)` | 把 `purify()` 里的 `book`（本书开关 / 手动规则集 / `isImage`）、`g`、`jsCtx` 抽成**唯一构造点** |
| 同上 `purifyReaderModeParagraphs(paragraphs)` | 新增：走同一套 `replaceRules.applyContent()`，并回填 `effectiveReplaceIds`（「起效的替换规则」面板数据源） |
| 同上 `applyReaderModeText()` | 入参（**未净化**抽取原文）先过 `purifyReaderModeParagraphs()` 再写入 `chapter.paragraphs` |

**`readerModeRawParagraphs` 语义（自洽）**：只存**关掉时要还原的引擎段落**，
绝不写抽取结果、更不写净化结果 ⇒
① 关闭时还原的是原文（不是净化文本）；
② 再次开启时 watcher 仍传「未净化抽取值」⇒ 不会「净化的净化」。

### 锁（`apps/web/tests/reader-mode-726.test.ts`）

1. 「净化规则作用于阅读模式抽取文本」：全局规则删「广告」⇒ 抽取段被净化；备份仍是引擎段落。
2. 「关闭阅读模式还原原文，且再次开启不会净化两次」：`apply(null)` 回到 `['原始甲','原始乙']`；再开结果与首次一致。

## 2. 坑②：漫画 / PDF 分支互斥

### 改法

- `apps/web/src/utils/reader-mode.ts` 新增 `canExtractBookHtml({ html, isComic, isPdf, webDoc })` —— **唯一判据**（组件与单测共用）。
- `ReaderOverlay.vue` 的 reader-mode watcher 改用它：漫画（`detail.kind === 'image'`）/ PDF / 网页即正文一律 `applyReaderModeText(null)`，
  避免带 `html` 的图集章被抽成 `['[图]', …]` 后交给图集分支破图。

### 锁

3. 「漫画/PDF 章不抽段落」：普通 HTML 章 `true`；`isComic` / `isPdf` / `webDoc` / 无 `html` 全 `false`。

## 3. 坑③：书签 / 高亮偏移

### 方案（文本锚定，成本可控）

开关阅读模式会把整章段落**整体替换**（引擎段落 ↔ 抽取段落），段落下标与整章偏移都会变，
`#146` 已有的 `reanchor()` 只在 ±256 字窗口内纠偏 —— 这种整体位移下必然失效。

新增 `apps/web/src/utils/chapter-text.ts` `anchorRange(text, start, end, snippet)`：
1. 先走 `reanchor()`（本地窗口，保持旧行为）；
2. 失败再做**整章唯一命中**兜底：`snippet` 在整章**只出现一次**才采用；
   出现 0 次或 ≥2 次一律**原样返回**（`#146` 踩过 `indexOf` 把《第1章》划线挪到另一处的坑，这里必须挡住）。

接入三处：
- `hlRanges`（高亮渲染区间）改用 `anchorRange` ⇒ 渲染时就纠偏；
- `jumpBookmark`：用书签自带的 `content`（选中文本）锚定后再滚；
  仍对不上 ⇒ `toast`「书签原文未找到（可能因阅读模式切换），已按原偏移定位」，**不静默错位**；
- `jumpHighlight`：用 `bookText` 锚定，滚动与闪烁区间都用锚定后的偏移。

### 锁

4. 「切换后书签仍指向同一段文本」：前面插入 400 字（超过 ±256 窗口）⇒ 唯一命中兜底后落在同一文本段（`bodyPosToPara` = 2）。
5. 「同名文本多处 ⇒ 不挪动」：整章两处「第1章」⇒ 保持原偏移（宁可略偏，也不悄悄移到另一处）。

## 4. `uiMarks` 取舍（保持现状 + 低成本提示）

- `uiMarksAt` 在 `readerModeText` 时仍返回空表：抽取后的段落下标与引擎 `uiMarks.para` 不对应，
  **错位渲染比不渲染更糟**（点「段评」会挂到别的段落上）。
- 成本低的补充：`ReaderOverlay` 新增一次性 watcher —— 当本章**确实有** `uiMarks` 且刚进入文本化时，
  弹一次 `toast`（每会话一次）：「阅读模式下本章的『本章说/段评』不显示（抽取后的段落与源按钮位置无法对齐）」。
- 不做：更多菜单灰条 / 逐章提示（成本与收益不匹配，硬做会给后续 UI 留死代码）。

## 5. 简繁转换瞬态：确认 + 顺手修

- `stores/reader.ts` 已有 `watch(chapter, () => void applyChineseConvert())`（`:1006`），
  而 `applyReaderModeText()` 是**替换 `chapter` 对象** ⇒ 会触发重算，**没有「永不重算」的问题**。
- 但 `displayParagraphs` 优先读 `convertedChapter`（`:957`），而转换是异步的 ⇒ 有一帧会显示**旧段落**的转换结果。
  已修：`applyReaderModeText()` 在改写（开/关两个方向）后都 `convertedChapter.value = null`，
  让这一帧直接回落到新的 `chapter.paragraphs`，转换完成后自然接管。

## 6. 验证

| 命令 | 结果 |
|---|---|
| `pnpm --filter web typecheck` | ✅ `EXIT=0`，`error TS` 0 条 |
| `pnpm --filter web test`（**全量**） | ✅ **602 tests / 602 pass / 0 fail**（50.8s） |
| `pnpm --filter web build` | ✅ `EXIT=0`（vite build 通过） |
| `apps/web/tests/reader-mode-726.test.ts`（新增） | ✅ **5 / 5** |
| `apps/web/tests/reader-mode-569.test.ts`（既有） | ✅ **6 / 6** |
| `pnpm --filter @yuedu/core typecheck` | ✅ `EXIT=0` |
| `packages/core/src/__tests__/site-customize-567.test.ts` | ✅ **8 / 8** |

> 无既有红：本轮先跑基线（`typecheck` / 全量测试）即全绿；未出现需要「区分本轮引入 vs 既有」的情况。

## 7. 文件清单

| 文件 | 改动 |
|---|---|
| `apps/web/src/stores/reader.ts` | `replaceContext()` 抽取 + `purifyReaderModeParagraphs()` + `applyReaderModeText()` 净化和清转换缓存 |
| `apps/web/src/utils/reader-mode.ts` | 新增 `canExtractBookHtml()`（漫画/PDF 互斥唯一判据） |
| `apps/web/src/utils/chapter-text.ts` | 新增 `anchorRange()`（本地窗口 → 整章唯一命中兜底） |
| `apps/web/src/components/ReaderOverlay.vue` | watcher 用 `canExtractBookHtml`；`hlRanges` / `jumpBookmark` / `jumpHighlight` 用 `anchorRange`；`uiMarks` 一次性提示 |
| `apps/web/tests/reader-mode-726.test.ts` | 新增 · 5 条锁 |
| `apps/web/tests/reader-mode-569.test.ts`（`#712` 在途） | 补 `paragraphs` 断言 + 书籍段落抽取 1 条 |
| `apps/web/src/components/ReaderOverlay.vue`（`#712` 在途部分） | 书籍 HTML → 文本分支、`readerModeText` 接线 |
| `packages/core/src/site-customize.ts` | `readerModeAppliesTo('book')` 放行 |
| `packages/core/src/__tests__/site-customize-567.test.ts` | 同步断言 |
| `docs/rounds/2026-11-02-12-book-content-reader-mode-726.md` | 本文 |

## 8. backlog 合并建议（**未直接编辑** `docs/live/backlog.md`）

```
#634 → 结案（建议）：书籍正文阅读模式按「B 窄口径」落地（#712 + #726）。
      · 形态：书籍 HTML 章抽正文 → paragraphs，交阅读样式体系；不新增书籍 iframe 分支；
      · 三个已知坑已修并带锁：净化规则生效/还原原文、漫画+PDF 互斥、书签/高亮文本锚定；
      · `uiMarks` 保持不渲染（有意取舍）+ 每会话一次轻提示；
      · 残留：需用户实机确认「长按选中/高亮/书签跳转」在真源上的表现（见 §9）。
      · 证据：docs/rounds/2026-11-02-06-book-content-reading-mode-eval.md（评估）
             docs/rounds/2026-11-02-12-book-content-reader-mode-726.md（落地）
#712 → 与 #634 同提交收口（评估 + 实现 + 补齐）。
#569 → 仍为 P3 站点定制/阅读模式的父项；其「书籍正文」子项由 #634 结案覆盖。
```

## 9. 仍需用户实机确认

1. **真源书籍 HTML 章**：自动抽取在复杂版面（多 `<div>` 嵌套 / 广告段 / 懒加载图）下是否抽到「正文容器」，以及
   `[图]` 占位是否符合预期（抽不出时应自动回落 iframe，不黑屏）。
2. **净化规则**：开一条全局替换规则后，文本化正文里确实看不到被替换内容；关掉阅读模式后原文完整。
3. **书签/高亮**：先在阅读模式开时加书签/划线，再关闭（或再开启）后点「跳转」⇒ 是否仍落在同一句；
   找不到时是否出现提示（而不是停在一个错段）。
4. **图集/漫画源**：对已开启 `readerMode` 的站点，带 `html` 的图集章应继续按图集渲染（不被文本化）。
