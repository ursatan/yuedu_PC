# 2026-12-08 · 段评 fixture 端到端（#976 第 2 步）

## 1. 为什么先做 fixture

源库 **944 条源里 `reviewRule` 出现 0 次**（实测 `sources` 表全量扫描）⇒ 没有真实书可挂气泡。
按用户拍板：**先造 fixture 跑通链路**，真实源到位再回归。

## 2. 服务端（`apps/server/src/review.ts`）

- `reviewSummaryOf(html, rule, baseUrl)` / `reviewDetailOf(...)`：取页 HTML → `AnalyzeRule` 切条目
  → 交给 `@yuedu/core` 的纯解析器（`parseReviewSummary` / `parseReviewDetail`）；
- 求值走 `syncGetString` / `syncGetElements`（段评规则是选择器级，无需异步 JS）；
- 内置 `FIXTURE_HTML` + `FIXTURE_RULE`：三段正文、段 1/3 有条数（3 / 7）、详情两条 + 一层回复。

## 3. 路由

| 路由 | 作用 |
|---|---|
| `GET /api/review/fixture/chapter` | fixture 正文页（HTML） |
| `POST /api/review/fixture/run` | 一次跑「统计 + 详情」（演示页用） |
| `GET /api/review/fixture/rule` | 当前 fixture 规则（排查用） |
| `POST /api/sources/:id/review/summary` | 真实源：按 `ruleReview` 取页并解析统计 |
| `POST /api/sources/:id/review/detail` | 真实源：详情（含回复） |

**实测**（3421 临时实例）：

```json
{"summary":{"counts":{"1":3,"3":7},"keys":{"1":"p1","3":"p3"}},
 "detail":{"items":[{"id":"c1","name":"阿甲","badges":["作者"],"content":"第一段真有画面感",
                    "replies":[{"id":"r1","name":"读者乙","content":"同感"}]}, …]}}
```

> 踩坑记录：主评论与回复**共用 `.nm` / `.ct`** 时，后代选择器会把回复文字并进主评论
> （实测 `name: "阿甲\n读者乙"`）；而 `> .nm` 这种**带前导子代**的选择器在本仓选择器里不成立（返回空）。
> 结论：fixture 回复块改用独立类名（`.rp-nm` / `.rp-ct`），真实源也是这么写的。

## 4. 前端演示页 `/review-demo`

`views/ReviewDemoView.vue`（路由已注册，**侧栏不放入口**，直接访问 `/review-demo`）：

- 段落末尾显示角标（条数 > 0 才显示），位置与 Legado 一致（段尾）；
- 点角标弹层列出该段评论：头像 / 昵称 / 徽章 / 内容 + 一层回复；
- 真实源到位后，把数据源从 `/api/review/fixture/*` 换成 `/api/sources/:id/review/*` 即可。

## 5. 门禁

core 用例 **1395/1395**（含 review 4 条）· server/web typecheck 0 · web 构建 44.8s · `web-dist` 已同步。

## 6. 下一步

1. 真实源到位后：把 `reviewDetailUrl` / `reviewSummaryUrl` 的取页换成源里的地址（目前用 chapterUrl）；
2. 阅读器集成：在 `ReaderOverlay` 的正文段落尾部插入角标（现在是独立演示页）；
3. 交互类规则（点赞/回复/删除 `voteUpUrl` 等）按需再排。
