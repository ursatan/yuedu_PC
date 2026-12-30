/**
 * `#908` 设置 · 关于页自动检测更新：版本比较与 release 解析。
 *
 * 只测纯逻辑（不发网络请求）——「检测失败不打扰」由界面状态机保证。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RELEASES_PAGE_URL,
  compareVersions,
  isUpdateAvailable,
  parseLatestRelease,
  versionParts,
} from '../src/utils/app-update';

test('versionParts：去掉前导 v，按点分段', () => {
  assert.deepEqual(versionParts('v1.0.26120103'), [1, 0, 26120103]);
  assert.deepEqual(versionParts(' 1.0.26120102 '), [1, 0, 26120102]);
  assert.deepEqual(versionParts(''), []);
});

test('compareVersions：数值比较，不是字符串比较', () => {
  assert.equal(compareVersions('1.0.26120103', '1.0.26120102'), 1);
  assert.equal(compareVersions('1.0.26120102', '1.0.26120102'), 0);
  assert.equal(compareVersions('1.0.26110101', '1.0.26120102'), -1);
  // 段数不同时缺省段按 0 补
  assert.equal(compareVersions('1.0', '1.0.0'), 0);
});

test('isUpdateAvailable：只有严格更新才提示', () => {
  assert.equal(isUpdateAvailable('1.0.26120102', '1.0.26120103'), true);
  assert.equal(isUpdateAvailable('1.0.26120102', 'v1.0.26120103'), true);
  assert.equal(isUpdateAvailable('1.0.26120102', '1.0.26120102'), false);
  assert.equal(isUpdateAvailable('1.0.26120103', '1.0.26120102'), false, '回退版本不提示');
  assert.equal(isUpdateAvailable('', '1.0.26120103'), false, '当前版本缺失不提示');
  assert.equal(isUpdateAvailable('1.0.26120102', 'latest'), false, '解析不出数值不提示');
});

test('parseLatestRelease：取 tag / html_url，缺字段回落 releases 页', () => {
  const rel = parseLatestRelease({
    tag_name: 'v1.0.26120103',
    html_url: 'https://github.com/ursatan/yuedu_PC/releases/tag/v1.0.26120103',
    name: '1.0.26120103',
    published_at: '2026-12-01T10:00:00Z',
  });
  assert.ok(rel);
  assert.equal(rel.version, '1.0.26120103');
  assert.equal(rel.url, 'https://github.com/ursatan/yuedu_PC/releases/tag/v1.0.26120103');
  assert.equal(rel.publishedAt, '2026-12-01T10:00:00Z');

  const fallback = parseLatestRelease({ tag_name: '1.0.26120104' });
  assert.ok(fallback);
  assert.equal(fallback.url, RELEASES_PAGE_URL);

  assert.equal(parseLatestRelease(null), null);
  assert.equal(parseLatestRelease({ name: '无 tag' }), null);
});
