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

/**
 * `#896` 扫码登录之后的两条新约束（都是实测出来的形态）：
 *  ① 玩偶（`csp_WoggSite`）的 ext 是 **base64(JSON)**，旧实现完全不认 ⇒ 从来没注入过；
 *  ② 它的字段名是 `quarkCookie` / `ucCookie`，不是通用的 `cookie` ⇒
 *    只存一条「全局 cookie」会把夸克的凭证塞进 UC 的字段。
 */
test('★ base64(JSON) 形态的 ext 也能注入，且还原成 base64', () => {
  const plain = JSON.stringify({ site_urls: ['https://a'], token: '', ucCookie: '', quarkCookie: '' });
  const b64 = Buffer.from(plain, 'utf8').toString('base64');
  const r = injectCookieIntoExt(b64, '', { quark: 'Q=1', uc: 'U=2' });
  assert.equal(r.injected, true);
  const out = JSON.parse(Buffer.from(String(r.ext), 'base64').toString('utf8')) as Record<string, string>;
  assert.equal(out['quarkCookie'], 'Q=1');
  assert.equal(out['ucCookie'], 'U=2');
  // 没有平台标识的字段不该被乱填
  assert.equal(out['token'], '');
});

test('★ 按平台字段名匹配：quarkCookie 只吃夸克，不会被百度覆盖', () => {
  const r = injectCookieIntoExt('{"quarkCookie":"","baiduCookie":""}', '', { quark: 'Q=1', baidu: 'B=2' });
  assert.equal(r.injected, true);
  const out = JSON.parse(String(r.ext)) as Record<string, string>;
  assert.equal(out['quarkCookie'], 'Q=1');
  assert.equal(out['baiduCookie'], 'B=2');
});

test('通用 cookie 字段吃「站点/全局」那一条；没有则退到任一平台 cookie', () => {
  const withSite = injectCookieIntoExt('{"site":"x","cookie":""}', 'SITE=1', { quark: 'Q=1' });
  assert.equal((JSON.parse(String(withSite.ext)) as Record<string, string>)['cookie'], 'SITE=1');

  const fallback = injectCookieIntoExt('{"site":"x","cookie":""}', '', { quark: 'Q=1' });
  assert.equal((JSON.parse(String(fallback.ext)) as Record<string, string>)['cookie'], 'Q=1');
});

test('ext 里没有 cookie 字段时补一个通用 cookie', () => {
  const r = injectCookieIntoExt('{"site":["a"]}', '', { uc: 'U=2' });
  assert.equal(r.injected, true);
  assert.equal((JSON.parse(String(r.ext)) as Record<string, string>)['cookie'], 'U=2');
});

/**
 * `#891` 回归锁：ext 为空/缺省 + **只有**扫码平台 cookie 时不许注入。
 *
 * 真实症状：日志 `[tvbox-jar] [cookie] 站点「」已注入字段：cookie` —— 站点名是空的
 * （`jarList/jarSearch/jarPlay` 调 prepare 时没带 key/name），而夸克 cookie 被当成通用
 * `cookie` 塞进了每个 ext 为空的 jar 站点。音乐源「🎵┃库库┃音乐」正是 ext 为空的
 * `csp_KuKuMusic`，被塞进去后 spider 的 ext 语义被污染。平台 cookie 只属于网盘源。
 */
test('★ 空 ext + 只有平台 cookie ⇒ 不注入（库库音乐源回归锁）', () => {
  for (const ext of ['', undefined]) {
    const r = injectCookieIntoExt(ext, '', { quark: 'Q=1', uc: 'U=2' });
    assert.equal(r.injected, false, `ext=${String(ext)} 不该被注入`);
    assert.equal(r.ext, ext);
  }
});

test('空 ext + 站点/全局 cookie（用户明确配置）仍然注入', () => {
  const r = injectCookieIntoExt('', 'SITE=1', { quark: 'Q=1' });
  assert.equal(r.injected, true);
  assert.deepEqual(JSON.parse(String(r.ext)), { cookie: 'SITE=1' });
});
