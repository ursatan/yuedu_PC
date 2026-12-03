/**
 * `#930` 直播「按频道记忆线路」的持久化回归锁。
 *
 * 记忆值是 localStorage 里的外部输入：手改、旧版本残留、清单刷新后 URL 失效都可能发生。
 * 这里锁三件事：
 *  ① 非法 JSON / 非对象 / 非字符串值不能把页面带崩，读出来必须是干净的对象；
 *  ② 按源隔离，换源不能串用别的源的记忆；
 *  ③ 写失败（隐私模式 / 配额满）如实返回 false。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  liveLinesKey,
  loadLiveLines,
  normalizeLiveLines,
  saveLiveLines,
} from '../src/utils/live-prefs';

function stubStorage(initial: Record<string, string> = {}): { map: Map<string, string> } {
  const map = new Map(Object.entries(initial));
  (globalThis as unknown as { localStorage: unknown }).localStorage = {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => {
      map.clear();
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
  return { map };
}

const serial = { concurrency: false };

test('★ 非法存储值 ⇒ 空对象，不抛也不放行脏值', serial, () => {
  assert.deepEqual(normalizeLiveLines(null), {});
  assert.deepEqual(normalizeLiveLines([]), {});
  assert.deepEqual(normalizeLiveLines('x'), {});
  assert.deepEqual(normalizeLiveLines({ a: null, b: 1, c: '', '  ': 'u', d: '  http://x  ' }), {
    d: 'http://x',
  });
});

test('★ JSON 坏值 / 键不存在 ⇒ 空对象', serial, () => {
  stubStorage({ [liveLinesKey('s1')]: '{坏 JSON' });
  assert.deepEqual(loadLiveLines('s1'), {});
  stubStorage();
  assert.deepEqual(loadLiveLines('s1'), {});
  assert.deepEqual(loadLiveLines(''), {}, '空 sourceId 不读写任何键');
});

test('★ 按源隔离：同一频道键在不同源互不影响', serial, () => {
  const { map } = stubStorage();
  assert.equal(saveLiveLines('s1', { 'CCTV1\u0000http://a': 'http://a/2' }), true);
  assert.equal(saveLiveLines('s2', { 'CCTV1\u0000http://b': 'http://b/3' }), true);
  assert.deepEqual(loadLiveLines('s1'), { 'CCTV1\u0000http://a': 'http://a/2' });
  assert.deepEqual(loadLiveLines('s2'), { 'CCTV1\u0000http://b': 'http://b/3' });
  assert.ok(map.has(liveLinesKey('s1')) && map.has(liveLinesKey('s2')));
});

test('★ 存-取往返保留频道键与线路 URL', serial, () => {
  stubStorage();
  const lines = { 'CCTV1综合\u0000http://a': 'http://a/line2' };
  assert.equal(saveLiveLines('s1', lines), true);
  assert.deepEqual(loadLiveLines('s1'), lines);
});

test('★ localStorage 不可用 / 写失败 ⇒ 不抛，返回 false', serial, () => {
  (globalThis as unknown as { localStorage: unknown }).localStorage = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceeded');
    },
  };
  assert.deepEqual(loadLiveLines('s1'), {});
  assert.equal(saveLiveLines('s1', { k: 'u' }), false);
});
