# 2026-12-08 · 段评能力第 1 步：解析器 + 用例（#976）

## 1. 上游实现（`F:/legado` 实证）

| 文件 | 内容 |
|---|---|
| `data/entities/rule/ReviewRule.kt` | **30 字段**：基础（`reviewUrl`/`avatarRule`/`contentRule`/`postTimeRule`/`reviewQuoteUrl`）+ 交互（`voteUpUrl`/`voteDownUrl`/`postReviewUrl`/`postQuoteUrl`/`deleteUrl`）+ **统计 5**（`reviewSummaryUrl`/`summaryListRule`/`summaryParagraphIndexRule`/`summaryParagraphDataRule`/`summaryCountRule`）+ **详情 9**（`reviewDetailUrl`/`reviewDetailNextPageUrl`/`detailListRule`/`detailIdRule`/`detailAvatarRule`/`detailNameRule`/`detailBadgeRule`/`detailContentRule`）+ **回复 6** |
| `model/analyzeRule/ReviewRuleParser.kt#parseSummary` | 列表规则切条目 → 每条取**段落序号**与**条数**；`count > 0` 才收录；段序缺失退化「条目序号」 |
| `#parseDetailPage` | 列表 → id/头像/昵称/徽章/内容/图片/音频/时间/赞/回复数；**回复嵌套一层** |
| `ReviewRule.configuredSummaryUrl()` | `enabled` + 列表 + 段序 + 条数 四条齐全才算可用 |

## 2. 本仓现状

- 契约**已完整**：`engine-legado/model/book-source.ts` 的 `ReviewRule` 30 字段与上游逐个对齐（`#539` 只保数据）；
- **语料为零**：`data/yuedu.db` 944 条源里 **`reviewRule` 出现 0 次**（enabled 也为 0）⇒ 无法真站回归。

## 3. 本轮交付：`packages/core/src/content/review.ts`

纯函数（规则求值通过 `evalRule(rule, value)` 回调注入 ⇒ 可单测、可被引擎复用）：

- `reviewSummaryConfigured()` / `reviewDetailConfigured()`：与上游 `configuredSummaryUrl()` 同判据；
- `parseReviewSummary(items, rule, evalRule)` → `{ counts, keys }`（只收 `count>0`；段序缺失退化为条目序号）；
- `parseReviewDetail(items, rule, evalRule, replyItemsOf)` → 条目数组，**回复嵌套一层**；
- `reviewNextPage()`、`toCount()`（负数/NaN 归 0）。

用例 `packages/core/src/__tests__/review.test.ts`（**4/4**）：用 jsdom 做最小 CSS 求值，
覆盖「段序来自属性 + 条数来自文本」「0 条不收录」「回复一层」「配置判据」「边界值」。

## 4. 下一步（未做）

1. 引擎动作：新增 `reviewSummary` / `reviewDetail`（`EngineAction` 联合类型 + `engine.ts` 分支 + hub 路由）；
2. API：`POST /api/sources/:id/review/summary|detail`（入参 `{ chapterUrl, paragraphKey }`）；
3. UI：正文段落尾部气泡（角标数字）→ 点开详情对话框（列表 + 回复）；
4. 语料：由于源库无 `reviewRule`，端到端验证需要 ①用户提供一个带段评的源，或 ②我造一个**本地 fixture 源**
   （`data:`/本地 HTML + 段评规则）跑通全链路。
