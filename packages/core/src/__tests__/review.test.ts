/**
 * 段评解析用例（`#978` 段评能力第一步）。
 *
 * 语料现状（2026-12-08 实测源库 944 源）：**没有任何源带 `reviewRule`**
 * ⇒ 无法用真实站点回归，这里用**合成 HTML + 真 CSS 选择器求值**锁定字段语义，
 * 形状照 `F:\legado\app\...\ReviewRuleParser.kt` 的 `SummaryResult` / `DetailItem`。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { JSDOM } from 'jsdom';
import {
  parseReviewDetail,
  parseReviewSummary,
  reviewDetailConfigured,
  reviewDetailUrlOf,
  reviewNextPage,
  reviewSummaryConfigured,
  toCount,
  type ReviewRuleLike,
} from '../content/review';

/**
 * 用 jsdom 做**最小的 CSS 求值器**（真实选择器语法，但不依赖引擎 env）：
 * 支持 `选择器` = 取文本、`选择器@属性` = 取属性。
 */
function evalOnHtml(_html?: string) {
  return (rule: string, value: unknown): string => {
    const content = typeof value === 'string' ? value : String(value ?? '');
    const r = String(rule ?? '').trim();
    if (!r) return '';
    const doc = new JSDOM(content).window.document;
    const at = r.lastIndexOf('@');
    const sel = at === -1 ? r : r.slice(0, at);
    const attr = at === -1 ? '' : r.slice(at + 1);
    try {
      // `@属性` 且无选择器 ⇒ 指**当前条目根元素**（上游 `@data-id` 就是这个语义）
      const el = sel ? doc.querySelector(sel) : doc.body.firstElementChild;
      if (!el) return '';
      return attr ? String(el.getAttribute(attr) ?? '') : String(el.textContent ?? '').trim();
    } catch {
      return '';
    }
  };
}

/** 从 HTML 里按选择器切条目（模拟「列表规则」的输出：每条是 outerHTML 字符串） */
function slice(html: string, rule: string): string[] {
  try {
    const doc = new JSDOM(html).window.document;
    return Array.from(doc.querySelectorAll(rule)).map((el) => el.outerHTML);
  } catch {
    return [];
  }
}

const SUMMARY_HTML = `
<div class="chapter">
  <p class="para" data-idx="1">第一段<span class="rc" data-key="p1">3</span></p>
  <p class="para" data-idx="2">第二段<span class="rc" data-key="p2">0</span></p>
  <p class="para" data-idx="3">第三段<span class="rc" data-key="p3">7</span></p>
</div>`;

test('段评统计：按段序收录、0 条不收、键取 data-key', () => {
  const rule: ReviewRuleLike = {
    enabled: true,
    summaryListRule: '.para',
    summaryParagraphIndexRule: '.rc@data-idx',
    summaryCountRule: '.rc@data-key',
    summaryParagraphDataRule: '.rc@data-key',
  };
  // ⚠️ 真实源里 index 与 count 是**不同**属性；这里刻意用 data-idx 当段序、文本当条数，
  // 以覆盖「段序来自属性、条数来自文本」这种常见形态。
  const rule2: ReviewRuleLike = {
    ...rule,
    summaryParagraphIndexRule: '.rc@data-idx',
    summaryCountRule: '.rc',
  };
  const items = slice(SUMMARY_HTML, '.para');
  assert.equal(items.length, 3, '列表规则应切出 3 条');
  const out = parseReviewSummary(items, rule2, evalOnHtml(SUMMARY_HTML));
  assert.deepEqual([...out.counts.entries()], [[1, 3], [3, 7]], '第 2 段 0 条 ⇒ 不收录');
  assert.equal(out.keys.get(1), 'p1');
  assert.equal(out.keys.get(3), 'p3');
});

test('段评统计：段序缺失时退化为条目序号（上游同款）', () => {
  const rule: ReviewRuleLike = {
    enabled: true,
    summaryListRule: '.para',
    summaryParagraphIndexRule: '',
    summaryCountRule: '.rc',
  };
  const items = slice(SUMMARY_HTML, '.para');
  const out = parseReviewSummary(items, rule, evalOnHtml(SUMMARY_HTML));
  assert.deepEqual([...out.counts.keys()], [1, 3], '第 1/3 条有条数（序号 1 与 3）');
});

const DETAIL_HTML = `
<ul class="reviews">
  <li class="rv" data-id="c1">
    <img class="av" src="a1.png"><span class="nm">阿甲</span><span class="bg">作者</span>
    <div class="ct">第一条评论</div><span class="tm">12:01</span>
    <ul class="rps"><li class="rp" data-id="r1"><span class="nm">乙</span><div class="ct">回复乙</div></li></ul>
  </li>
  <li class="rv" data-id="c2">
    <img class="av" src="a2.png"><span class="nm">阿丙</span>
    <div class="ct">第二条评论</div>
    <ul class="rps"></ul>
  </li>
</ul>`;

test('段评详情：id/头像/昵称/徽章/内容 + 一层回复', () => {
  const rule: ReviewRuleLike = {
    enabled: true,
    detailListRule: '.rv',
    detailIdRule: '@data-id',
    detailAvatarRule: '.av@src',
    detailNameRule: '.nm',
    detailBadgeRule: '.bg',
    detailContentRule: '.ct',
    replyListRule: '.rp',
    replyIdRule: '@data-id',
    replyNameRule: '.nm',
  };
  const evalRule = evalOnHtml(DETAIL_HTML);
  const items = slice(DETAIL_HTML, '.rv');
  const out = parseReviewDetail(items, rule, evalRule, (item, r) => slice(String(item), r));
  assert.equal(out.length, 2);
  assert.equal(out[0]!.id, 'c1');
  assert.equal(out[0]!.name, '阿甲');
  assert.deepEqual(out[0]!.badges, ['作者']);
  assert.equal(out[0]!.content, '第一条评论');
  assert.equal(out[0]!.replies.length, 1, '回复嵌套一层');
  assert.equal(out[0]!.replies[0]!.id, 'r1');
  assert.equal(out[1]!.replies.length, 0, '没有回复时是空数组');
});

test('配置判据与边界', () => {
  assert.equal(reviewSummaryConfigured({ enabled: true, summaryListRule: '.a', summaryParagraphIndexRule: '.i', summaryCountRule: '.c' }), true);
  assert.equal(reviewSummaryConfigured({ enabled: false, summaryListRule: '.a', summaryParagraphIndexRule: '.i', summaryCountRule: '.c' }), false, 'enabled=false 一律不可用');
  assert.equal(reviewSummaryConfigured({ enabled: true, summaryListRule: '.a', summaryParagraphIndexRule: '.i' }), false, '缺 count 不算配好');
  assert.equal(reviewDetailConfigured({ enabled: true, detailListRule: '.l', detailContentRule: '.c' }), true);
  assert.equal(reviewDetailConfigured({ enabled: true, detailListRule: '.l' }), false);
  assert.equal(toCount('7'), 7);
  assert.equal(toCount('0'), 0);
  assert.equal(toCount('-3'), 0);
  assert.equal(toCount('abc'), 0);
  assert.equal(reviewNextPage('<a class="nx" href="/p2">下一页</a>', { reviewDetailNextPageUrl: '.nx@href' }, evalOnHtml('')), '/p2');
  assert.equal(reviewNextPage('x', {}, evalOnHtml('')), '', '没配规则 ⇒ 空串');
});

/**
 * `#1077` 详情地址按段落键拼（对齐上游 `ReviewDetailDialog` 的 extraParams）。
 * 某聚合站的详情是独立地址：段键（`summaryParagraphDataRule`）= `/get_para_review?…`。
 */
test('#1077 reviewDetailUrlOf：占位符替换 + 相对章节地址解析', () => {
  const base = 'https://moyue.app/legado/content?url=x&fmt=legado';
  const key = '/get_para_review?book_id=1&para=0&source=%E7%95%AA%E8%8C%84';

  assert.equal(
    reviewDetailUrlOf({ reviewDetailUrl: 'https://moyue.app{{paraData}}' }, { chapterUrl: base, key, paraIndex: 3 }),
    'https://moyue.app/get_para_review?book_id=1&para=0&source=%E7%95%AA%E8%8C%84',
  );
  // `{{key}}` 是 `{{paraData}}` 的别名
  assert.equal(
    reviewDetailUrlOf({ reviewDetailUrl: 'https://x.test/c?k={{key}}&p={{paraIndex}}&n={{page}}' }, {
      chapterUrl: base, key: 'K1', paraIndex: 4, page: 2,
    }),
    'https://x.test/c?k=K1&p=4&n=2',
  );
  // 相对地址按章节地址解析
  assert.equal(
    reviewDetailUrlOf({ reviewDetailUrl: '/review/list?para={{paraIndex}}' }, { chapterUrl: base, paraIndex: 2 }),
    'https://moyue.app/review/list?para=2',
  );
  assert.equal(reviewDetailUrlOf({}, { chapterUrl: base, key }), '', '没配地址 ⇒ 空串（调用方回落章节 URL）');
});
