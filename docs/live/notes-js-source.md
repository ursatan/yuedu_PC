# Legado「JS 书源（单文件 mainJs）」现状与对口实现要点

> 用户 2026-12-08 明确：关注的是**纯 / 单 JS 源**（不是 `@js:` 规则、也不是 `jsLib` 注入库）。
> 本文是上游 `F:/legado` 的实证摘要 + 本仓缺口，供实现时对照。

## 1. 上游是什么形态

单文件 JS（一个 `.js` 文本就是整个书源），由 `model/jsSource/JsSourceConfig.kt` 解析成 `BookSource`：

- 顶层 `var config = { bookSourceUrl, bookSourceName, bookSourceType, bookSourceGroup, exploreUrl, header, loginUi, maxBatchSize, … }`；
- **必需函数**：`search(key, page)`、`getChapters(book)`、`getContent(chapter, book, nextChapterUrl)`
  （文件型源改为 `search` + `getBookInfo`）；
- **可选函数**：`explore(url, page)`、`getBookInfo(book)`、`login()` / `loginUi(state)` + `loginAction(...)`、
  `getContentBatch(chapters, book)`（配 `config.maxBatchSize`）；
- **段评三函数**（成对声明即启用）：`getReviewSummary(chapter, book)`、
  `getReviewDetail(chapter, book, paraIndex, paraData, page)`、可选 `getReviewReplies(..., reviewId, page)`；
- 可用的脚本绑定：`java`（`java.ajax` 等）、`source` / `sourceApi`、`cookie`、`cache`、`baseUrl`。

`JsSourceConfig` 会把 `mainJs` 之外，把 `ruleSearch/ruleExplore/ruleBookInfo/ruleToc/ruleContent/ruleReview` 等**清空**
（`strippedKeys`）—— 也就是说 JS 源的解析**完全走脚本**，不再走选择器规则。

## 2. 段评在 JS 源里的数据形状（`JsSourceReview.kt`）

```js
// 统计：paraIndex = -1 表示「章节标题」；count>0 才收；paraData 是不透明键（缺省用序号字符串）
[{ paraIndex: 1, count: 5, paraData: "token" }]

// 详情：items 里 content 可以是字符串，也可以是对象
{ items: [{ id: "comment-1", content: { text, replyToName, img, audio, time, likeCount, replyCount } }],
  nextPageUrl: null }   // 只是「还有下一页」的信号；翻页时应用递增 page 再调

// 回复（可选，按评论 id 分页）
{ items: [{ id: "reply-1", content: "回复内容" }] }
```

⚠️ 上游要求：主评论必须带**非空 id 与 replyCount**，且**不要内嵌 replies**（回复走 `getReviewReplies`）。
`id` 是不透明字符串；超过 JS 安全整数的 ID 必须在 `JSON.parse` 前保留为字符串。

## 3. 本仓现状（2026-12-08 实测）

| 项 | 状态 |
|---|---|
| 引擎支持 `mainJs` | ❌ **未实现**（`packages/engine-legado/src/index.ts:11` 明确列在 TODO：「JS 书源（mainJs 动态解析）」） |
| 源库语料 | **0 / 944**（扫描 `sources` 表，`mainJs` 非空的源一个都没有） |
| 可用参考实现 | 上游模板 `app/src/main/assets/js_source_template.js`、测试 `JsSourceConfigTest.kt` / `JsSourceReviewTest.kt` |
| 本仓已有可复用的底座 | `core/selector/js.ts` 的 `createJsEvaluator`（java 桥、cookie、cache 都在）、`java.ajax` 桥、段评纯解析器（`core/content/review.ts`） |

## 4. 实现要点（若要补）

1. **能力探测**：解析脚本 AST 判断 `search/getChapters/getContent` 是否存在（上游用 Rhino `Parser` 遍历顶层函数/变量初始化）；
   本仓可用 JS 解析器或正则近似（先拒绝注释里的声明）。
2. **调用约定**：把 `Book` / `BookChapter` 以可读字段对象传入（`bookUrl`/`title`/`url`/`index`…），返回值按上游 `normalizeJsResult` 规范化：
   - `search` 返回数组 ⇒ 逐条映射到列表项字段；
   - `getChapters` 返回 `[{title,url}]`，顺序即目录；
   - `getContent` 返回正文文本（空串视为失败）；
   - 段评三函数按第 2 节形状解析（可直接复用 `parseReviewSummary` / `parseReviewDetail` 的输入结构）。
3. **失败语义**：脚本 `throw` 的信息要原样回给用户（上游 `NoStackTraceException`），不要吞。
4. **语料**：先造 1 个 fixture JS 源（上游模板改造，指向本机 fixture 页），跑通 search→toc→content→段评，
   真实 JS 源到位后回归。**注意**：`mainJs` 源与现有个 `@js:` 语料（legado 571 源 / rss 64 源）**不是一回事**。
