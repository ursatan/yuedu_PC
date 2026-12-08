# 2026-12-08 · 「纯 JS 源」上游勘察（#979）

## 结论

- 用户所指 = **单文件 JS 书源**（`mainJs`）：`config` + `search/getChapters/getContent`（+ 可选 `getBookInfo/explore/login*`，
  以及段评 `getReviewSummary/getReviewDetail/getReviewReplies`）；规则字段会被 `JsSourceConfig` 清空，解析全走脚本。
- **本仓未实现**（`engine-legado/src/index.ts:11` TODO 明列「JS 书源（mainJs 动态解析）」）。
- **语料 0**：`data/yuedu.db` 944 源里 `mainJs` 非空 **0 个**；可用的只有上游模板与两个测试脚本。
- 之前统计的 `@js:`（legado 571 / rss 64）与 `jsLib`（legado 130 / rss 31）**不是**这一类，用户已澄清。

## 上游可复用结论

1. 段评在 JS 源里是 `getReviewSummary → [{paraIndex,count,paraData}]`（`paraIndex=-1` 为章节标题）、
   `getReviewDetail → {items,nextPageUrl}`、可选 `getReviewReplies`（按评论 id 分页）；
2. 主评论必须带非空 `id` 与 `replyCount`，**不要内嵌 replies**；
3. 失败要原样透出脚本 `throw` 的信息。

详见 [`../live/notes-js-source.md`](../live/notes-js-source.md)。

## 待办

- `#979` 引擎支持 `mainJs`（能力探测 + 调用约定 + 结果规范化 + 失败语义）→ 造 fixture JS 源跑 search→toc→content→段评；
- `#976` 段评：真实源 / JS 源到位后，把 `/review-demo` 的数据源换成真实接口，并把气泡接进阅读器。
