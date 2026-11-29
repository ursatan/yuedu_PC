/**
 * jar spider 响应解析用例（`#891` S6）。
 *
 * 样本取自真实 catvod spider（`boosj_open.js` 等的返回形状），
 * 重点锁住「空/非 JSON 不抛错」「字段名兼容」「pagecount 是字符串」三种现实情况。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseCatvodList, pickVod, toUnifiedItems } from './response';

test('homeContent 样本：class + list 都能解出来', () => {
  const raw = JSON.stringify({
    class: [{ type_id: '1', type_name: '电影' }, { type_id: '2', type_name: '剧集' }],
    list: [
      { vod_id: '/v/1.html', vod_name: '电影甲', vod_pic: 'https://img/a.jpg', vod_remarks: '更新至3集' },
      { vod_id: '/v/2.html', vod_name: '电影乙' },
    ],
  });
  const r = parseCatvodList(raw);
  assert.equal(r.classes.length, 2);
  assert.equal(r.classes[1]?.type_name, '剧集');
  assert.equal(r.items.length, 2);

  const items = toUnifiedItems(r);
  assert.equal(items[0]?.title, '电影甲');
  assert.equal(items[0]?.cover, 'https://img/a.jpg');
  assert.equal(items[0]?.subtitle, '更新至3集');
  assert.equal(items[0]?.kind, 'video');
  assert.deepEqual(items[0]?.payload, { vodId: '/v/1.html' });
});

test('categoryContent 样本：pagecount 是字符串也要认', () => {
  const r = parseCatvodList(JSON.stringify({
    page: 2, pagecount: '12', limit: 30, total: 360,
    list: [{ vod_id: '3', vod_name: '丙' }],
  }));
  assert.equal(r.page, 2);
  assert.equal(r.pageCount, 12);
  assert.equal(r.total, 360);
  assert.equal(r.items.length, 1);
});

test('字段名兼容：id/name/pic 简写也能取', () => {
  const p = pickVod({ id: '9', name: '简写项', pic: 'https://i/b.jpg', note: 'HD' });
  assert.deepEqual(p, { id: '9', title: '简写项', pic: 'https://i/b.jpg', remarks: 'HD' });
});

test('空串 / "null" / 非 JSON：给 reason 而不是抛错', () => {
  const a = parseCatvodList('');
  assert.equal(a.items.length, 0);
  assert.match(a.reason ?? '', /空结果/);

  const b = parseCatvodList('null');
  assert.equal(b.items.length, 0);

  const c = parseCatvodList('<html>拦截</html>');
  assert.equal(c.items.length, 0);
  assert.match(c.reason ?? '', /不是 JSON/);
});

test('空列表但给了分类：保留分类（首页常见），不算完全失败', () => {
  const r = parseCatvodList(JSON.stringify({ class: [{ type_id: '1', type_name: '电影' }], list: [] }));
  assert.equal(r.classes.length, 1);
  assert.equal(r.items.length, 0);
  assert.equal(r.reason, undefined, '有分类就不该判成失败');
});

test('列表项缺 id 但有标题：仍产出条目（用标题兜底 id）', () => {
  const items = toUnifiedItems(parseCatvodList(JSON.stringify({ list: [{ vod_name: '只有标题' }] })));
  assert.equal(items.length, 1);
  assert.equal(items[0]?.id, '只有标题');
});

test('全空条目被丢掉，不会产出空标题卡片', () => {
  const items = toUnifiedItems(parseCatvodList(JSON.stringify({ list: [{}, { vod_id: '' }] })));
  assert.equal(items.length, 0);
});
