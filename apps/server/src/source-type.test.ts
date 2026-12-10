/**
 * `sourceTypeOf` 用例（`#237` / `#891`）。
 *
 * 它决定源在「影院」页的类型筛选里归哪一档。判错的后果很具体：
 * TVBox 源被判成「文本」⇒ 用户点「视频」筛选看到 0 条，以为源没导进来。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sourceTypeOf } from './source-caps';

test('maccms / tvbox 缺省 video（它们的配置里没有 bookSourceType）', () => {
  assert.equal(sourceTypeOf('maccms', undefined), 'video');
  assert.equal(sourceTypeOf('tvbox', undefined), 'video');
  assert.equal(sourceTypeOf('tvbox', 0), 'video', '引擎级特例优先于 bookSourceType');
});

test('`#893m` TVBox 音乐源（🎵┃库库┃音乐 / csp_KuKuMusic）判成 audio', () => {
  assert.equal(
    sourceTypeOf('tvbox', undefined, { key: 'KuKuMusic', name: '🎵┃库库┃音乐', api: 'csp_KuKuMusic' }),
    'audio',
  );
  assert.equal(
    sourceTypeOf('tvbox', undefined, { key: 'KuKu', name: '库库', api: 'csp_KuKuMusic' }),
    'audio',
    'key/api 带 music 也算（名称可能被用户改掉）',
  );
  assert.equal(
    sourceTypeOf('tvbox', undefined, { key: 'AppRJ', name: '热播', api: 'csp_AppRJ' }),
    'video',
    '普通影视源不受影响',
  );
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
