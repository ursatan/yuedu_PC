/**
 * **段评（Review）解析** —— 对齐 Legado `ReviewRuleParser.kt`（用户 2026-12-08：「补齐段评能力」）。
 *
 * ## 上游怎么做的（`F:\legado` 实证）
 * | 上游位置 | 语义 |
 * |---|---|
 * | `data/entities/rule/ReviewRule.kt` | 30 个字段：`reviewUrl` / `avatarRule` / `contentRule` / `postTimeRule` / `reviewQuoteUrl` + **统计**（`reviewSummaryUrl` / `summaryListRule` / `summaryParagraphIndexRule` / `summaryParagraphDataRule` / `summaryCountRule`）+ **详情**（`reviewDetailUrl` / `reviewDetailNextPageUrl` / `detailListRule` / `detailIdRule` / `detailAvatarRule` / `detailNameRule` / `detailBadgeRule` / `detailContentRule`）+ **回复**（`replyListRule` / `replyIdRule` / `replyAvatarRule` / `replyNameRule` / `replyBadgeRule` / `replyContentRule`） |
 * | `model/analyzeRule/ReviewRuleParser.kt#parseSummary` | 列表规则取条目 → 每条取**段落序号**与**条数**（`count > 0` 才收录） |
 * | `#parseDetailPage` | 列表规则取条目 → 每条取 id/头像/昵称/徽章/内容/图片/音频/时间/赞/回复数，**回复嵌套一层** |
 * | `ReviewRule.configuredSummaryUrl()` | `enabled` **且** 三个统计规则（list/index/count）非空，才认为段评统计可用 |
 *
 * ## 本模块的边界
 * 只做**纯函数**：规则求值通过 `evalRule(rule, value)` 回调注入（实现在引擎里是 `AnalyzeRule`），
 * 这样既能被引擎调用，也能在单测里用假求值器验证「字段怎么取、边界怎么处理」，
 * 不必启动 jsdom/网络。UI 与网络由调用方负责。
 */

/** 段评规则（字段名与 `engine-legado/model/book-source.ts` 的 `ReviewRule` 一致；此处只声明本模块用到的） */
export interface ReviewRuleLike {
  enabled?: boolean;
  reviewSummaryUrl?: string | null;
  summaryListRule?: string | null;
  summaryParagraphIndexRule?: string | null;
  summaryParagraphDataRule?: string | null;
  summaryCountRule?: string | null;
  reviewDetailUrl?: string | null;
  reviewDetailNextPageUrl?: string | null;
  detailListRule?: string | null;
  detailIdRule?: string | null;
  detailAvatarRule?: string | null;
  detailNameRule?: string | null;
  detailBadgeRule?: string | null;
  detailContentRule?: string | null;
  replyListRule?: string | null;
  replyIdRule?: string | null;
  replyAvatarRule?: string | null;
  replyNameRule?: string | null;
  replyBadgeRule?: string | null;
  replyContentRule?: string | null;
}

/** 规则求值回调：`evalRule('<css/jsonpath/js>', 当前内容)` → 字符串（列表由调用方先切分成条目） */
export type EvalRule = (rule: string, value: unknown) => string;

/** 段落序号 → 段评条数 / 段评键（`keys` 供详情页按段取列表用） */
export interface ReviewSummary {
  /** 段落序号（1 起）→ 条数 */
  counts: Map<number, number>;
  /** 段落序号 → 该段的键（上游 `summaryParagraphDataRule`，缺省用序号字符串） */
  keys: Map<number, string>;
}

export interface ReviewDetailItem {
  id: string;
  avatar: string;
  name: string;
  badges: string[];
  content: string;
  time?: string;
  replies: ReviewDetailItem[];
}

/**
 * 统计规则是否**配置齐全**（对齐上游 `configuredSummaryUrl()`）。
 * 四个条件缺一不可：`enabled` + 列表 + 段序 + 条数；`reviewSummaryUrl` 允许为空（相对当前章节 URL）。
 */
export function reviewSummaryConfigured(rule: ReviewRuleLike | null | undefined): boolean {
  if (!rule || rule.enabled !== true) return false;
  return !!(
    nonEmpty(rule.summaryListRule) &&
    nonEmpty(rule.summaryParagraphIndexRule) &&
    nonEmpty(rule.summaryCountRule)
  );
}

/** 详情规则是否配置齐全（列表 + 内容足够展示；其余字段缺省用空串/空数组） */
export function reviewDetailConfigured(rule: ReviewRuleLike | null | undefined): boolean {
  if (!rule || rule.enabled !== true) return false;
  return !!(nonEmpty(rule.detailListRule) && nonEmpty(rule.detailContentRule));
}

function nonEmpty(v: unknown): boolean {
  return typeof v === 'string' && v.trim() !== '';
}

/** 数字解析：上游 `parseInt` 失败按 0；负数/NaN 也归 0 */
export function toCount(v: unknown): number {
  const n = Number.parseInt(String(v ?? '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * 解析段评**统计**（每个段落有多少条）。
 *
 * @param items 由 `summaryListRule` 切出来的条目（切分由调用方做：HTML 用选择器、JSON 用列表）
 * @param rule 段评规则
 * @param evalRule 规则求值（在**单条目**内容上求值）
 * @returns `counts` 只收录 `count > 0` 的段落（与上游一致：0 条不显示气泡）；
 *          段序缺失时退化为「条目序号」（`index + 1`，上游同款）
 */
export function parseReviewSummary(
  items: unknown[],
  rule: ReviewRuleLike,
  evalRule: EvalRule,
): ReviewSummary {
  const counts = new Map<number, number>();
  const keys = new Map<number, string>();
  const list = Array.isArray(items) ? items : [];
  const indexRule = String(rule.summaryParagraphIndexRule ?? '');
  const countRule = String(rule.summaryCountRule ?? '');
  const dataRule = String(rule.summaryParagraphDataRule ?? '');
  list.forEach((item, i) => {
    const indexRaw = evalRule(indexRule, item);
    const paragraphIndex = toCount(indexRaw) || i + 1;
    const count = toCount(evalRule(countRule, item));
    if (paragraphIndex > 0 && count > 0) {
      counts.set(paragraphIndex, count);
      keys.set(paragraphIndex, nonEmpty(dataRule) ? evalRule(dataRule, item) || indexRaw : indexRaw || String(paragraphIndex));
    }
  });
  return { counts, keys };
}

/** 徽章：上游是列表规则（可能多个），这里允许 `;`/`,`/换行分隔的字符串 */
function splitBadges(v: string): string[] {
  return String(v ?? '')
    .split(/[;,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 解析段评**详情页**（含一层回复）。
 *
 * @param items 由 `detailListRule` 切出来的条目
 * @param replyItemsOf 由 `replyListRule` 从**单条目**里切出回复条目（没有规则时传空数组）
 */
export function parseReviewDetail(
  items: unknown[],
  rule: ReviewRuleLike,
  evalRule: EvalRule,
  replyItemsOf: (item: unknown, rule: string) => unknown[] = () => [],
): ReviewDetailItem[] {
  const list = Array.isArray(items) ? items : [];
  const replyRule = String(rule.replyListRule ?? '');
  const build = (item: unknown, prefix: 'detail' | 'reply'): ReviewDetailItem => {
    const g = (suffix: string): string => {
      const r = (rule as Record<string, unknown>)[`${prefix}${suffix}Rule`];
      return nonEmpty(r) ? evalRule(String(r), item) : '';
    };
    const item2: ReviewDetailItem = {
      id: g('Id'),
      avatar: g('Avatar'),
      name: g('Name'),
      badges: splitBadges(g('Badge')),
      content: g('Content'),
      replies: [],
    };
    return item2;
  };
  return list.map((item) => {
    const it = build(item, 'detail');
    if (nonEmpty(replyRule)) {
      const replies = replyItemsOf(item, replyRule) ?? [];
      it.replies = (Array.isArray(replies) ? replies : []).map((r) => build(r, 'reply'));
    }
    return it;
  });
}

/**
 * 详情页**下一页**地址（上游 `reviewDetailNextPageUrl` 是规则，值可能是相对地址 ⇒ 由调用方解析）。
 * 空串表示没有下一页。
 */
export function reviewNextPage(raw: unknown, rule: ReviewRuleLike, evalRule: EvalRule): string {
  const r = String(rule.reviewDetailNextPageUrl ?? '');
  if (!nonEmpty(r)) return '';
  return evalRule(r, raw).trim();
}

/**
 * `#1077` 段评**详情页地址**：按段落键拼出来，再相对章节地址解析。
 *
 * 对齐上游 `ReviewDetailDialog` 的
 * `AnalyzeUrl(detailUrlRule, extraParams = {paraIndex, paraData, page}, baseUrl = chapter.url)`：
 *
 * | 占位符 | 值 |
 * |---|---|
 * | `{{paraData}}` / `{{key}}` | 该段的键（`summaryParagraphDataRule` 的求值结果） |
 * | `{{paraIndex}}` | 段落序号（**1 起**，与我们的 `counts` 同一口径） |
 * | `{{page}}` | 页码（缺省 1） |
 *
 * 未配置 `reviewDetailUrl` 返回空串 —— 调用方据此回落「章节地址」（老行为不变）。
 *
 * 为什么要这层：有的站段评详情**不在章节页**，而是独立的 `GET <host>/get_para_review?…`
 * （墨阅·极速 即此类：段键就是 `ident` 的路径 + query）。此前路由固定抓章节 URL，
 * 这类源的详情永远拿不到。
 */
export function reviewDetailUrlOf(
  rule: ReviewRuleLike,
  opts: { chapterUrl: string; key?: string; paraIndex?: number; page?: number },
): string {
  const raw = String(rule.reviewDetailUrl ?? '').trim();
  if (!raw) return '';
  const page = opts.page && opts.page > 0 ? Math.floor(opts.page) : 1;
  const out = raw
    .replace(/\{\{\s*(?:paraData|key)\s*\}\}/gi, String(opts.key ?? ''))
    .replace(/\{\{\s*paraIndex\s*\}\}/gi, String(opts.paraIndex ?? 1))
    .replace(/\{\{\s*page\s*\}\}/gi, String(page));
  try {
    return new URL(out, opts.chapterUrl).toString();
  } catch {
    return '';
  }
}
