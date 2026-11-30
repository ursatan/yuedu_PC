/**
 * `#893` 网盘 cookie 注入用例。
 *
 * 三个真实约束：① ext 非 JSON 时**不能塞**（会让 spider 解析失败）；
 * ② 站点名与 key 都要能匹配（用户看到的是名称）；③ 空配置不注入。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cookieForSite, injectCookieIntoExt } from './tvbox-cookies';

test('injectCookieIntoExt：JSON 字符串形态合入 cookie 字段', () => {
  const r = injectCookieIntoExt('{"site":"https://a"}', 'k=v');
  assert.equal(r.injected, true);
  assert.deepEqual(JSON.parse(String(r.ext)), { site: 'https://a', cookie: 'k=v' });
});

test('★ ext 是 URL/脚本时**不注入**（否则 spider 解析失败）', () => {
  const r = injectCookieIntoExt('https://x/json/Bili.json', 'k=v');
  assert.equal(r.injected, false);
  assert.equal(r.ext, 'https://x/json/Bili.json');
});

test('ext 为空时生成 cookie 对象', () => {
  const r = injectCookieIntoExt('', 'k=v');
  assert.equal(r.injected, true);
  assert.deepEqual(JSON.parse(String(r.ext)), { cookie: 'k=v' });
});

test('空 cookie 不注入', () => {
  assert.equal(injectCookieIntoExt('{"a":1}', '   ').injected, false);
});

test('cookieForSite：站点名优先于全局，key 也能命中', () => {
  const cfg = { global: 'G', bySite: { '花卷┃4K💖': 'S1', hjkey: 'S2' } };
  assert.equal(cookieForSite(cfg, { key: 'hjkey', name: '花卷┃4K💖' }), 'S2');
  assert.equal(cookieForSite(cfg, { key: 'other', name: '花卷┃4K💖' }), 'S1');
  assert.equal(cookieForSite(cfg, { key: 'none', name: '别的源' }), 'G');
});
