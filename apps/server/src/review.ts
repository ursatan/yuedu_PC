/**
 * **段评服务**（用户 2026-12-08：造 fixture 源，跑通「统计 → 气泡 → 详情」链路）。
 *
 * ## 为什么放在 server 而不是 engine
 * 上游 Legado 把段评放在 `ReviewRuleParser`（与 `AnalyzeRule` 同级），**不进目录/正文主流程** ——
 * 段评是「按需拉一层附加数据」，拉失败不该影响正文。本仓同理：
 *  - 解析规则用 `@yuedu/core` 的纯函数（`content/review.ts`，已单测）；
 *  - 规则求值用 `AnalyzeRule`（与书源同一套，不另写选择器）；
 *  - 取页用**本进程内的 http**（带 sid 走代理/带 Cookie），也可直接取本服务的 fixture 页。
 *
 * ## 语料
 * 源库 944 条里 `reviewRule` 出现 0 次 ⇒ 真实源不可得。这里提供**内置 fixture**
 * （`/api/review/fixture/chapter` + 一套段评规则），先把链路跑通；真实源到位后只需换成源的 `ruleReview`。
 */
import {
  AnalyzeRule,
  createJsEvaluator,
  createVariableStore,
  parseHtml,
  parseReviewDetail,
  parseReviewSummary,
  reviewDetailConfigured,
  reviewDetailUrlOf,
  reviewNextPage,
  reviewSummaryConfigured,
  toCount,
  type AnalyzeEnv,
  type ReviewRuleLike,
} from '@yuedu/core';

export interface ReviewItem {
  id: string;
  avatar: string;
  name: string;
  badges: string[];
  content: string;
  time?: string;
  replies: Array<{
    id: string;
    avatar: string;
    name: string;
    badges: string[];
    content: string;
  }>;
}

/** 建一个最小可用的求值环境（与引擎测试里的 `makeEnv` 同款） */
function makeEnv(baseUrl: string): AnalyzeEnv {
  const variables = createVariableStore();
  return {
    baseUrl,
    variables,
    jsEval: createJsEvaluator({ variables }),
    /**
     * `#1079` **同步求值器也必须有**：段评规则是同步求值（`syncGetString`），
     * 它的 JS 段走 `env.jsEvalSync`；此前只给了异步的 `jsEval` ⇒ 规则里写 `@js:` 恒空
     * （实测「神评」徽章、按字段拼文案这类规则全部取不到值）。
     */
    jsEvalSync: createJsEvaluator({ variables }),
  };
}

/** 同步求值（段评场景：规则都是选择器级，不需要异步 JS 求值） */
function evalSync(rule: string, content: unknown, baseUrl: string): string {
  const r = String(rule ?? '').trim();
  if (!r) return '';
  try {
    return String(new AnalyzeRule(makeEnv(baseUrl)).setContent(content).syncGetString(r) ?? '');
  } catch {
    return '';
  }
}

/** 用列表规则把页面切成条目（与引擎同一套选择器实现） */
function sliceItems(html: string, rule: string, baseUrl: string): unknown[] {
  const r = String(rule ?? '').trim();
  if (!r) return [];
  try {
    /**
     * `#1077` **详情地址可能是 JSON 接口**（如某聚合站的 `/get_para_review?…`）。
     * 以前一律 `parseHtml` ⇒ `isJson=false`，`$.xxx` 列表规则永远空。
     * 这里按内容形态分流：看起来是 JSON 就把**原文**交给 `AnalyzeRule`（它会自行置 `isJson`）。
     *
     * `#1079` **正则列表规则直接用原文**：`parseHtml` 会做 HTML 实体解码，
     * 实测 `…&para=1…` 被解成 `…¶=1…`（`&para` 是合法实体）⇒ 正则里的 `para=` 再也匹配不到，
     * 段评统计恒空。正则模式本来就不需要 DOM（Legado 对 String 内容也是按原文匹配）。
     *
     * 纯文本形态（render-panel 伪标签）同样原样交出去：`&` 一旦被序列化成 `&amp;`，
     * 段键里的 query 就变了，详情地址会拼错。
     */
    const text = String(html ?? '').trim();
    const isRegexRule = r.startsWith(':');
    const content = /^[[{]/.test(text)
      ? text
      : isRegexRule
        ? text
        : /<[a-zA-Z!/]/.test(text)
          ? parseHtml(html, baseUrl).root
          : text;
    const els = new AnalyzeRule(makeEnv(baseUrl)).setContent(content).syncGetElements(r);
    return Array.isArray(els) ? els : [];
  } catch {
    return [];
  }
}

/** 段评统计：段落序号 → 条数（供正文气泡角标） */
export async function reviewSummaryOf(
  html: string,
  rule: ReviewRuleLike,
  baseUrl: string,
): Promise<{ counts: Record<string, number>; keys: Record<string, string> }> {
  if (!reviewSummaryConfigured(rule)) return { counts: {}, keys: {} };
  const items = sliceItems(html, String(rule.summaryListRule ?? ''), baseUrl);
  const out = parseReviewSummary(items, rule, (r, v) => evalSync(r, v, baseUrl));
  return {
    counts: Object.fromEntries(out.counts),
    keys: Object.fromEntries(out.keys),
  };
}

/** 段评详情：按段落键取该段评论列表（含一层回复） */
export async function reviewDetailOf(
  html: string,
  rule: ReviewRuleLike,
  baseUrl: string,
): Promise<{ items: ReviewItem[]; next: string }> {
  if (!reviewDetailConfigured(rule)) return { items: [], next: '' };
  const items = sliceItems(html, String(rule.detailListRule ?? ''), baseUrl);
  const parsed = parseReviewDetail(items, rule, (r, v) => evalSync(r, v, baseUrl), (item, r) => {
    // 回复：对单条目再跑一次列表规则
    try {
      const els = new AnalyzeRule(makeEnv(baseUrl)).setContent(item).syncGetElements(String(r));
      return Array.isArray(els) ? els : [];
    } catch {
      return [];
    }
  });
  const next = reviewNextPage(html, rule, (r, v) => evalSync(r, v, baseUrl));
  return { items: parsed as ReviewItem[], next: next ? new URL(next, baseUrl).toString() : '' };
}

/**
 * **内置 fixture**：一章正文 + 段评统计 + 段评详情，全部在同一个 HTML 里（省一次请求）。
 * 规则见 `FIXTURE_RULE`：真实源的 `reviewSummaryUrl` / `reviewDetailUrl` 各自指向一个地址，
 * fixture 用同一页 + 不同选择器模拟这个形状。
 */
export const FIXTURE_RULE: ReviewRuleLike = {
  enabled: true,
  summaryListRule: '.rc-item',
  summaryParagraphIndexRule: '@data-idx',
  summaryCountRule: '.cnt',
  summaryParagraphDataRule: '@data-key',
  detailListRule: '.rv',
  detailIdRule: '@data-id',
  /**
   * ⚠️ 回复块用**独立类名**（`.rp-nm` / `.rp-ct`），不要和主评论共用 `.nm` / `.ct`：
   * 共用时用后代选择器会把回复文字并进主评论（实测 `name: "阿甲\n读者乙"`），
   * 而 `> .nm` 这种带前导子代的选择器在本仓选择器里不成立（返回空）。
   * 真实源的规则也是按「各自独立的类名」写的。
   */
  detailAvatarRule: '.av@src',
  detailNameRule: '.nm',
  detailBadgeRule: '.bg',
  detailContentRule: '.ct',
  replyListRule: '.rp',
  replyIdRule: '@data-id',
  replyNameRule: '.rp-nm',
  replyContentRule: '.rp-ct',
};

export const FIXTURE_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>段评 fixture</title></head>
<body>
<div class="chapter"><p>第一段正文。</p><p>第二段正文。</p><p>第三段正文。</p></div>
<!-- 统计：段序 → 条数 -->
<div class="rc-list">
  <div class="rc-item" data-idx="1" data-key="p1"><span class="cnt">3</span></div>
  <div class="rc-item" data-idx="2" data-key="p2"><span class="cnt">0</span></div>
  <div class="rc-item" data-idx="3" data-key="p3"><span class="cnt">7</span></div>
</div>
<!-- 详情：两条 + 一层回复 -->
<ul class="reviews">
  <li class="rv" data-id="c1">
    <img class="av" src="/avatar/1.png"><span class="nm">阿甲</span><span class="bg">作者</span>
    <div class="ct">第一段真有画面感</div>
    <ul class="rps"><li class="rp" data-id="r1"><span class="rp-nm">读者乙</span><div class="rp-ct">同感</div></li></ul>
  </li>
  <li class="rv" data-id="c2">
    <img class="av" src="/avatar/2.png"><span class="nm">阿丙</span>
    <div class="ct">这里我觉得可以更快</div>
    <ul class="rps"></ul>
  </li>
</ul>
</body></html>`;

/** 供测试/诊断：把 fixture 跑一遍（不经过网络） */
export async function runFixture(): Promise<{
  summary: { counts: Record<string, number>; keys: Record<string, string> };
  detail: { items: ReviewItem[]; next: string };
}> {
  const base = 'http://fixture.local/chapter/1';
  return {
    summary: await reviewSummaryOf(FIXTURE_HTML, FIXTURE_RULE, base),
    detail: await reviewDetailOf(FIXTURE_HTML, FIXTURE_RULE, base),
  };
}

export { toCount, reviewDetailUrlOf };
