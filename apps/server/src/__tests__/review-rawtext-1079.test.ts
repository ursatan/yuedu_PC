/**
 * `#1079` 段评取页的**纯文本形态**（墨阅系聚合站 render-panel 正文）。
 *
 * 该站段评标记不是 HTML 注释，而是「去掉尖括号的伪标签」：
 * `p正文 comment ident="/get_para_review?book_id=…&para=1&source=…" count="64" //p`
 *
 * 两条回归：
 *  ① 这种正文交给 `parseHtml` 会把 `&` 变 `&amp;`（段键里的 query 被转义 ⇒ 详情地址拼错）
 *    ⇒ `sliceItems` 必须**原样**交给规则求值器；
 *  ② HTML 形态（fixture）不能被这次改动带坏。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FIXTURE_HTML, FIXTURE_RULE, reviewDetailOf, reviewSummaryOf } from '../review';

const BASE = 'https://moyue.app/c/107580_20901221';

/** 墨阅系真实标记形态（`p` / `comment ident` / `//p` 三件套） */
const RULES = {
  enabled: true,
  summaryListRule: ':comment\\s+ident="/get_para_review\\?([^"]*?para=(\\d+)[^"]*)"\\s+count="(\\d+)"',
  summaryParagraphIndexRule: '$2',
  summaryCountRule: '$3',
  summaryParagraphDataRule: '$1',
  reviewDetailUrl: 'https://moyue.app/api/v1/review/para_page?{{paraData}}',
  detailListRule: '$.data.data_list[*]',
  detailIdRule: '$.comment.comment_id',
  detailAvatarRule: '$.comment.common.user_info.base_info.user_avatar',
  detailNameRule: '$.comment.common.user_info.base_info.user_name',
  detailContentRule: '$.comment.common.content.text',
  detailBadgeRule: "@js:result.comment && result.comment.is_god ? '神评' : ''",
};

const RAW =
  '【广告】聚合站会一直更新\n' +
  'p上架了，忘语也不说什么废话！ comment ident="/get_para_review?book_id=107580&item_id=107580_20901221&para=1&source=精品限免" count="64" //p\n' +
  'p第二段正文。 comment ident="/get_para_review?book_id=107580&item_id=107580_20901221&para=2&source=精品限免" count="3" //p';

/** 段评详情 JSON（`/api/v1/review/para_page` 的真实形状，缩到两条） */
const DETAIL_JSON = JSON.stringify({
  code: 0,
  data: {
    common_list_info: { cursor: 2, has_more: true, total: 64, total_page: 4 },
    data_list: [
      {
        comment: {
          comment_id: '553283962810793984',
          common: {
            content: { image: '', text: '那时候呵呵还是一个普通的语气词！' },
            user_info: { base_info: { user_avatar: 'https://img.test/120.jpg', user_name: '我笑随风' } },
          },
          is_god: true,
        },
      },
      {
        comment: {
          comment_id: '512692702761123840',
          common: {
            content: { image: '', text: '那时候，作者们还挺朴实。' },
            user_info: { base_info: { user_avatar: 'https://img.test/1.jpg', user_name: '春水共长天' } },
          },
          is_god: false,
        },
      },
    ],
  },
});

test('`#1079` render-panel 纯文本：段序/条数/段键都取到，且 query 不被转义', async () => {
  const out = await reviewSummaryOf(RAW, RULES as never, BASE);
  assert.deepEqual(out.counts, { '1': 64, '2': 3 });
  assert.equal(
    out.keys['1'],
    'book_id=107580&item_id=107580_20901221&para=1&source=精品限免',
    '段键必须是原始 query（`&` 不能变成 `&amp;`）',
  );
});

test('`#1079` 详情走 JSON 接口：字段按 data_list 取到（含徽章）', async () => {
  const out = await reviewDetailOf(DETAIL_JSON, RULES as never, BASE);
  assert.equal(out.items.length, 2);
  assert.equal(out.items[0]?.id, '553283962810793984');
  assert.equal(out.items[0]?.name, '我笑随风');
  assert.equal(out.items[0]?.content, '那时候呵呵还是一个普通的语气词！');
  assert.deepEqual(out.items[0]?.badges, ['神评']);
  assert.deepEqual(out.items[1]?.badges, []);
});

test('`#1079` HTML 形态（fixture）不受影响', async () => {
  const out = await reviewSummaryOf(FIXTURE_HTML, FIXTURE_RULE, 'http://fixture.local/chapter/1');
  assert.deepEqual(out.counts, { '1': 3, '3': 7 });
});

test('`#1079` 正则列表规则走原文：`&para=` 不会被 HTML 实体解码成 `¶=`', async () => {
  /**
   * 实测（墨阅系 render-panel）：`<div rs-native>p正文 comment ident="…&para=1…" count="64" //p</div>`
   * 交给 `parseHtml` 后 `&para` 被当成合法实体解码成 `¶` ⇒ 正则里的 `para=` 永远匹配不到，
   * 段评统计恒空（用户实测「段评也没有了」的直接原因）。
   */
  const html = `<div rs-native>p上架了！ comment ident="/get_para_review?book_id=107580&item_id=107580_20901221&para=1&source=精品限免" count="64" //p</div>`;
  const out = await reviewSummaryOf(html, RULES as never, BASE);
  assert.deepEqual(out.counts, { '1': 64 });
});
