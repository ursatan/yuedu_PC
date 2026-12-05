/**
 * `#941` ext.prefs 配置注入用例。
 *
 * 11 个 home 失败的站里有 5 类只读 Android SharedPreferences（Emby/AList/WebDAV/DiyVod），
 * 这里锁住「用户能在源设置里填什么」的解析口径。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_PREFS_FILE, extractPrefs } from './tvbox-prefs';

test('对象 ext 里的 prefs 解析成默认 prefs 文件', () => {
  const p = extractPrefs({ config: 'AppV7Dsx', prefs: { Wex_Alist_url: '[]', Wex_Emby_Choose: 0 } });
  assert.deepEqual(p, {
    file: DEFAULT_PREFS_FILE,
    values: { Wex_Alist_url: '[]', Wex_Emby_Choose: 0 },
  });
});

test('JSON 字符串 ext 同样支持，并可自定义 prefsFile', () => {
  const p = extractPrefs('{"prefs":{"k":"v"},"prefsFile":"Other_prefs"}');
  assert.deepEqual(p, { file: 'Other_prefs', values: { k: 'v' } });
});

test('没填 prefs / 非对象 ⇒ null（保持「未配置」提示）', () => {
  assert.equal(extractPrefs(undefined), null);
  assert.equal(extractPrefs('https://x/alist.json'), null);
  assert.equal(extractPrefs({ config: 'AppV7Dsx' }), null);
  assert.equal(extractPrefs({ prefs: 'not-an-object' }), null);
  assert.equal(extractPrefs({ prefs: {} }), null);
});

test('只收 string/number/boolean，嵌套对象跳过', () => {
  const p = extractPrefs({ prefs: { a: 'x', b: 1, c: true, d: { nested: 1 }, e: null } });
  assert.deepEqual(p?.values, { a: 'x', b: 1, c: true });
});
