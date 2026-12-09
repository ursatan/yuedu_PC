# 2026-12-09 · JS 源段评动作（`#979` 收尾之一）

## 1. 为什么做成「引擎动作」而不是塞进 content

段评是**按需拉一层附加数据**：拉失败不该让正文变成 `RULE_PARSE`，上游也是独立入口
（`ReviewRuleParser` / `JsSourceReview`）。所以新增两个动作：

```ts
export type EngineAction =
  | … | 'play'
  | 'reviewSummary'   // getReviewSummary
  | 'reviewDetail';   // getReviewDetail
```

`EngineHub.run` 本来就是 `(engine as any)[action]` 动态分派 ⇒ **hub 不需要改路由**，
只需引擎声明能力 + 实现方法。

## 2. 新增契约类型

```ts
UnifiedReviewSummary { counts: Record<string, number>; keys: Record<string, string> }
UnifiedReviewDetail  { items: UnifiedReviewItem[]; next?: string }
UnifiedReviewItem    { id; avatar?; name?; badges?; content; time?; replyCount?; replies? }
```

键用**字符串化段落序号**：`-1` = 章节标题（上游语义），避免 JSON 里出现非法键。

## 3. 引擎实现（`engine-legado`）

| 方法 | 脚本调用 | 说明 |
|---|---|---|
| `reviewSummary(rule, req, ctx)` | `getReviewSummary(chapter, book)` | `paraIndex=-1` 保留、`count<=0` 不收、`paraData` 作不透明键（缺省用序号） |
| `reviewDetail(rule, req, ctx)` | `getReviewDetail(chapter, book, paraIndex, paraData, page)` | `content` 支持字符串或 `{text,time,replyCount}`；**缺 `id` 的条目丢弃**（上游：主评论必须带非空 id） |

- `chapter` / `book` 以**纯字段对象**传给脚本（本仓没有 Kotlin 实体；脚本里 `chapter.title` 照样能读）；
- 规则源调这两个动作 ⇒ 明确 `UNSUPPORTED_ACTION`（不静默返回空）；
- `capabilities` 已加这两个动作名。

## 4. 服务端接线

`/api/sources/:id/review/summary|detail` 现在**先判 JS 源**：
源码里有 `function getReviewSummary(` / `getReviewDetail(` ⇒ 走 `hub.run('reviewSummary'…)`；
否则回落到原来的 `ruleReview` + 选择器路径。两条路的返回形状统一为 `{counts,keys}` / `{items,next}`。

## 5. 门禁

engine-legado **335/335**（新增 3 条段评用例）· facade **172/172** · 全仓 typecheck 0 · bundle 已重建。

## 6. 仍未做（`#979` 尾巴）

- `getReviewReplies`（按评论 id 分页拉回复）；
- `getContentBatch`（批量正文）、`login*`（动态登录界面）。
