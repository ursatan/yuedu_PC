# 2026-12-09 · JS 源段评回复分页 + 阅读器补拉

## 1. 引擎动作 `reviewReplies`

`getReviewReplies(chapter, book, paraIndex, paraData, reviewId, page)` → `{ items }`：

- 没有该函数 ⇒ 空数组（**可选能力，不存在 ≠ 出错**）；
- 条目规范化复用 detail 那套（`normalizeJsReviewReplies` → `normalizeJsReviewDetail({items})`），
  保证 id 必填、`content` 支持字符串/对象两种形态。

契约新增 `UnifiedReviewReplies { items: UnifiedReviewItem[] }`，`capabilities` 同步加 `reviewReplies`。

## 2. 服务端

新增 `POST /api/sources/:id/review/replies`：
源码没有 `getReviewReplies` ⇒ 直接 `{ok:true, replies:{items:[]}}`（不报错，前端无需分支）；
有则走 `hub.run('reviewReplies', …)`。

## 3. 阅读器补拉

上游约定：**主评论不内嵌 replies**，回复按 id 分页拉。所以 `openReview()` 在拿到详情后：

```
need = items.filter(c => c.replyCount > 0 && !c.replies?.length)
未演示模式 ⇒ 并发补拉 /review/replies（page=1），拉到就挂到该条上
```

只对「有回复数但没内嵌」的条目发请求，避免每条评论都打一次。

## 4. 门禁

engine-legado **335/335**（js-source-engine 13/13，新增 2 条回复用例）· web **805/805** ·
全仓 typecheck 0 · 前端构建 48.6s · `web-dist` 已同步 · bundle 已重建。

## 5. `#979` 剩余

`getContentBatch`（批量正文）、`login*`（动态登录界面）、以及真实 JS 源的网络级回归。
