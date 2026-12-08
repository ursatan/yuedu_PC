# 2026-12-08 · 单文件 JS 源（mainJs）POC 第一层（#979）

## 本轮做了什么

`packages/engine-legado/src/js-source.ts`：**纯函数 + 显式求值器**，不依赖网络即可单测。

| 导出 | 作用 |
|---|---|
| `isJsSource(source)` | `mainJs` 非空才算 |
| `stripJsComments` / `detectTopLevelFunctions` | 去注释后探测顶层函数（`function x()` 与 `var x = function`，分隔符允许行首/分号） |
| `jsSourceCapabilities(source)` | 必需三件套（`search/getChapters/getContent`；文件型源按上游换 `search/getBookInfo`）+ 段评成对（`getReviewSummary`+`getReviewDetail`）+ `getReviewReplies`/`explore`/`getBookInfo` |
| `callJsFunction(evalJs, source, fn, args)` | 把 mainJs 与调用表达式拼成**一段代码**一起求值；参数走 `bindings.__args`（不拼源码）；返回 `{exists, value}`（`exists=false` = 脚本没声明该函数） |
| `normalizeJsSearch` / `normalizeJsChapters` / `normalizeJsContent` | 按上游字段规范化（缺 `name/bookUrl`、`title/url` 的条目丢弃；正文 `trim`，空串视为失败） |

用例 `js-source.test.ts` **6/6**：能力探测（含注释假声明、文件型源）、调用存在/不存在的函数、参数含引号换行、规范化边界。

## 踩坑（值得记）

- **宿主求值器把 code 当函数体** ⇒ 末尾必须有 `return (function(){…})()`，只写 IIFE 表达式结果会被丢掉
  （实测返回 `undefined`，6 条用例里 4 条直接红）；
- 能力探测的正则分隔符要允许 **`;`**：上游测试脚本就写成 `function a(){}; function b(){}` 一行。

## 未做（下一步）

1. **引擎接线**：`search` / `detail`（含目录）/ `content` 三个动作在入口判 `isJsSource(rule)` 走脚本分支，
   把 `JsBookItem` / 章节 / 正文映射到 `UnifiedListResult` / `UnifiedDetail.chapters` / `UnifiedContent`；
2. **段评**：`getReviewSummary` / `getReviewDetail` 接进 `/api/sources/:id/review/*`（数据形状见
   `docs/live/notes-js-source.md`，可直接复用 `core/content/review.ts` 的输入结构）；
3. **fixture**：以上游 `js_source_template.js` 为骨架造一个指向本机 fixture 页的 JS 源，跑通
   `search → toc → content → 段评`，等真实 JS 源到位再回归。

---

## 附：第二层（引擎接线）已完成

| 动作 | 分支 |
|---|---|
| `search` | `isJsSource(rule)` ⇒ `runJsSearch()`：`search(key, page)` → `UnifiedItem`（`id=bookUrl`、`subtitle=author`、`payload={bookUrl,author,order}`） |
| `detail` | `runJsDetail()`：可选 `getBookInfo(book)` 覆盖简介/封面 + 必需 `getChapters(book)` → `chapters[].payload.chapterUrl` |
| `content` | `env.chapterData/bookData` 就位后 ⇒ `getContent(chapter, book, '')`；空串按上游判 `RULE_PARSE`，文本按空行切段 |

用例 `packages/engine-legado/src/js-source-engine.test.ts` **5/5**：
search 映射、detail（getBookInfo 覆盖 + 目录）、content 切段、缺函数报 `SOURCE_INVALID`、空正文报 `RULE_PARSE`。
（`ctx.http` 故意 `throw`：JS 源**不该**发主请求，一走 HTTP 就说明分支没生效。）

### 已知既有失败（与本轮无关，已用 `git stash` 复核）

`src/__tests__/media-fallback.test.ts` 第 9 条「⑤ 优先级顺序：②（变量）胜过 ④（裸媒体 URL）」
**在干净工作区同样失败**（期望 `tag.mp4`、实际 `from-var.m3u8`）⇒ 既有缺陷，另行挂账。
