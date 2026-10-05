/**
 * `#273` 跨源搜索归并纯函数 —— 回归锁。
 * 语义参考 OmniFlow aggregate-search.ts（dedup 规范化 / 合并补缺 / 排序 / 截断）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  aggregatePerSrc, dedupIdOf, normalizeTitleForDedup, type RawSearchItem,
} from '../src/utils/search-merge';

const item = (over: Partial<RawSearchItem> & { title: string }): RawSearchItem => ({
  kind: 'book',
  payload: { url: `/${over.title}` },
  ...over,
});

test('规范化：去空格/括号/标点/集号，保留季词缀', () => {
  assert.equal(normalizeTitleForDedup('《凡人修仙传》（精校版）'), '凡人修仙传精校版');
  assert.equal(normalizeTitleForDedup('凡人修仙传 第1集'), normalizeTitleForDedup('凡人修仙传'));
  assert.equal(normalizeTitleForDedup('某剧 EP12'), normalizeTitleForDedup('某剧'));
  // 「第一季」是区分作品的词缀 ⇒ 保留
  assert.notEqual(normalizeTitleForDedup('某剧 第一季'), normalizeTitleForDedup('某剧'));
  assert.equal(normalizeTitleForDedup('  ABC  '), 'abc');
});

test('dedupId：kind 参与区分（同名书/同名片不合并）', () => {
  assert.notEqual(dedupIdOf('book', '斗破苍穹'), dedupIdOf('video', '斗破苍穹'));
  assert.equal(dedupIdOf('book', '斗破 苍穹'), dedupIdOf('book', '《斗破苍穹》'));
});

test('聚合：同作品跨源合并，sources 追加 + 补封面/简介', () => {
  const now = aggregatePerSrc({
    'src-a': { pages: [[item({ title: '斗破苍穹', cover: 'a.jpg', kind: 'book' })]] },
    // ⚠️ OmniFlow 规范化只删括号**字符**、保留括号内文字（「（精校）」≠ 原标题 ⇒ 不同条目）
    'src-b': { pages: [[item({ title: '斗破苍穹', summary: '简介B', kind: 'book' })]] },
    'src-c': { pages: [[item({ title: '斗破 苍穹', cover: 'c.jpg', kind: 'book' })]] },
  });
  assert.equal(now.length, 1);
  assert.equal(now[0].sources.length, 3);
  assert.equal(now[0].cover, 'a.jpg'); // 首个命中即有封面 ⇒ 不补
  assert.equal(now[0].summary, '简介B');
  // 括号内文字不同 = 版本不同 ⇒ 不合并（OmniFlow 原语义）
  const withVariant = aggregatePerSrc({
    'src-a': { pages: [[item({ title: '斗破苍穹' })]] },
    'src-b': { pages: [[item({ title: '斗破苍穹（精校）' })]] },
  });
  assert.equal(withVariant.length, 2);
  // 单源视图数据不受影响：原样保留
});

test('聚合：不同作品不合并；不同 kind 同名不合并', () => {
  const hits = aggregatePerSrc({
    'src-a': { pages: [[item({ title: '斗破苍穹' }), item({ title: '武动乾坤' })]] },
    'src-b': { pages: [[item({ title: '斗破苍穹', kind: 'video' })]] },
  });
  assert.equal(hits.length, 3);
});

test('排序：被越多源收录越靠前；同 sources 数按 updatedAt 降序', () => {
  const hits = aggregatePerSrc({
    'src-a': { pages: [[item({ title: '孤品' }), item({ title: '热门' })]] },
    'src-b': { pages: [[item({ title: '热门' })]] },
    'src-c': { pages: [[item({ title: '热门' })]] },
  });
  assert.equal(hits[0].title, '热门');
  assert.equal(hits[1].title, '孤品');
});

test('截断：maxHits 生效', () => {
  const pages: RawSearchItem[][] = [Array.from({ length: 30 }, (_, i) => item({ title: `书${i}` }))];
  const hits = aggregatePerSrc({ 'src-a': { pages } }, 10);
  assert.equal(hits.length, 10);
});

test('同源同标题（翻页重叠）在聚合视图去重，但 per-src 原样保留', () => {
  const perSrc = {
    'src-a': { pages: [[item({ title: '书X' })], [item({ title: '书X' })]] },
  };
  const hits = aggregatePerSrc(perSrc);
  assert.equal(hits[0].sources.length, 1, '聚合视图同源同标题只留一个 ref');
  assert.equal(perSrc['src-a'].pages.flat().length, 2, 'per-src 原始数据不动');
});

test('空安全：空对象 / 缺 title 条目跳过', () => {
  assert.deepEqual(aggregatePerSrc({}), []);
  assert.deepEqual(aggregatePerSrc({ 'src-a': { pages: [[{ kind: 'book', payload: {} }]] } }), []);
});

/* ---- `#286` 校验作者：作者并进 dedup key（换源对话框用） ---- */

test('authorAware：同名书不同作者拆成不同卡；默认（关）仍合并', () => {
  const perSrc = {
    'src-a': { pages: [[item({ title: '夜无疆', payload: { author: '甲' } })]] },
    'src-b': { pages: [[item({ title: '夜无疆', payload: { author: '乙' } })]] },
    'src-c': { pages: [[item({ title: '夜无疆', payload: { author: '甲' } })]] },
  };
  // 默认：同名即同作品（旧行为不变）
  assert.equal(aggregatePerSrc(perSrc).length, 1);
  // 开校验：作者参与判据 —— 甲/乙分两张卡，甲的两个源并一张
  const aware = aggregatePerSrc(perSrc, 200, { authorAware: true });
  assert.equal(aware.length, 2);
  const bySources = aware.map((h) => h.sources.length).sort((a, b) => b - a);
  assert.deepEqual(bySources, [2, 1]);
});

test('authorAware：缺作者的条目不与有作者的合并（各成卡）', () => {
  const hits = aggregatePerSrc({
    'src-a': { pages: [[item({ title: '书Q', payload: { author: '甲' } })]] },
    'src-b': { pages: [[item({ title: '书Q', payload: {} })]] },
  }, 200, { authorAware: true });
  assert.equal(hits.length, 2);
  assert.equal(aggregatePerSrc({
    'src-a': { pages: [[item({ title: '书Q', payload: { author: '甲' } })]] },
    'src-b': { pages: [[item({ title: '书Q', payload: {} })]] },
  }).length, 1, '默认关：仍然合并');
});
