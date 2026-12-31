/**
 * `#893u` ext 序列化用例。
 *
 * 真实事故：引擎把站点的 `ext`（JSON **对象**）直接传给运行时，
 * `String(obj)` = `"[object Object]"` ⇒ spider init 解析失败 ⇒
 * home 有分类、categoryContent 全空（苹果/橘子/大鹅实测）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { normalizeExtForSpider } from './tvbox-jar-runtime';

test('对象 ext 必须序列化成 JSON（不能是 [object Object]）', () => {
  const out = normalizeExtForSpider({ site: 'https://a', block: ['x'] });
  assert.equal(out, '{"site":"https://a","block":["x"]}');
});

test('字符串 ext 原样保留（URL / 脚本地址）', () => {
  assert.equal(normalizeExtForSpider('https://x/Bili.json'), 'https://x/Bili.json');
  assert.equal(normalizeExtForSpider('{"a":1}'), '{"a":1}');
});

test('空 / null ⇒ 空串', () => {
  assert.equal(normalizeExtForSpider(undefined), '');
  assert.equal(normalizeExtForSpider(null), '');
  assert.equal(normalizeExtForSpider(''), '');
});
