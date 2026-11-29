/**
 * `sourceTypeOf` 用例（`#237` / `#891`）。
 *
 * 它决定源在「影院」页的类型筛选里归哪一档。判错的后果很具体：
 * TVBox 源被判成「文本」⇒ 用户点「视频」筛选看到 0 条，以为源没导进来。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sourceTypeOf } from './source-caps';

test('maccms / tvbox 一律 video（它们的配置里没有 bookSourceType）', () => {
  assert.equal(sourceTypeOf('maccms', undefined), 'video');
  assert.equal(sourceTypeOf('tvbox', undefined), 'video');
  assert.equal(sourceTypeOf('tvbox', 0), 'video', '引擎级特例优先于 bookSourceType');
});

test('legado 按 bookSourceType 映射，缺省文本', () => {
  assert.equal(sourceTypeOf('legado', 0), 'text');
  assert.equal(sourceTypeOf('legado', 1), 'audio');
  assert.equal(sourceTypeOf('legado', 2), 'image');
  assert.equal(sourceTypeOf('legado', 3), 'file');
  assert.equal(sourceTypeOf('legado', 4), 'video');
  assert.equal(sourceTypeOf('legado', undefined), 'text');
});

test('rss 走默认映射（按 bookSourceType）', () => {
  assert.equal(sourceTypeOf('rss', undefined), 'text');
  assert.equal(sourceTypeOf('rss', 2), 'image');
});
