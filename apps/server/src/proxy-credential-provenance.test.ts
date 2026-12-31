/**
 * `#R18-P0-2` **凭据 provenance（作者声明 vs 用户登录态）**的回归锁。
 *
 * 用户已拍板（方案 A，不要再放宽）：
 *  · 作者在源 `header` 规则里**显式声明**的凭据类键（`Cookie` / `Authorization` / `X-Token` …）⇒ 跨站**保留**；
 *  · 登录头（`loadSourceLoginHeader`）+ jar Cookie（`getSourceCookies`）⇒ 跨站**丢弃** + 限流 warn；
 *  · `Referer` / `User-Agent` 等非凭据键 ⇒ 照常。
 *
 * 判据能成立的前提：`parseStaticSourceHeader` 只收纯 JSON 字面量（`@js:` / `<js>` 一律拒绝）
 * ⇒ `declared` 档不可能夹带用户登录态。
 *
 * 本文件只测**纯函数**（`mergeSourceProxyHeaders` + `scopeProxyCredentialHeaders`），
 * 路由层的透传见 `proxy-credential-scope.test.ts` 的 ③/④。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mergeSourceProxyHeaders } from './proxy-source-headers';
import { scopeProxyCredentialHeaders } from './proxy-credential-scope';

const SOURCE_SITE = 'https://a.com/';
const THIRD = 'https://img.third.test/p.jpg';

/** 作者静态 header：声明了 Cookie + X-Token（常量），Referer/UA 照常 */
const AUTHOR_STATIC = {
  Cookie: 'AUTHOR_FIXED=1',
  'X-Token': 'tok-author',
  Referer: 'https://a.com/list',
  'User-Agent': 'Author-UA',
};

test('#R18-P0-2 declared（作者静态 header 的凭据键）+ 异站 ⇒ 保留；jar Cookie 异站 ⇒ 丢弃且 warn', () => {
  const lines: string[] = [];
  // ① 只有作者声明：跨站保留 Cookie / X-Token，且**不打印**丢弃日志
  const authorOnly = mergeSourceProxyHeaders({ staticHeaders: AUTHOR_STATIC });
  assert.deepEqual(authorOnly.declared.sort(), ['Cookie', 'X-Token'], 'declared = 静态 header 里的凭据类键（原大小写）');
  const kept = scopeProxyCredentialHeaders({
    headers: authorOnly.headers,
    declared: authorOnly.declared,
    targetUrl: THIRD,
    siteUrl: SOURCE_SITE,
    warn: (l) => lines.push(l),
  });
  assert.deepEqual(kept.dropped, [], '作者声明的常量跨站不许丢');
  assert.equal(kept.headers.Cookie, 'AUTHOR_FIXED=1');
  assert.equal(kept.headers['X-Token'], 'tok-author');
  assert.equal(kept.headers.Referer, 'https://a.com/list');
  assert.deepEqual(lines, [], '没丢东西就不许有 warn');

  // ② 用户登录态（jar Cookie）≠ declared ⇒ 跨站丢弃 + 一条 [proxy-cred]
  const withJar = mergeSourceProxyHeaders({ staticHeaders: { Referer: 'https://a.com/list' }, jarCookie: 'USER_SID=secret' });
  assert.deepEqual(withJar.declared, [], 'jar Cookie 绝不算 declared');
  assert.equal(withJar.headers.Cookie, 'USER_SID=secret', '同站/默认路径上仍要带（合并语义不变）');
  const warned: string[] = [];
  const scoped = scopeProxyCredentialHeaders({
    headers: withJar.headers,
    declared: withJar.declared,
    targetUrl: THIRD,
    siteUrl: SOURCE_SITE,
    sid: 'src-a',
    warn: (l) => warned.push(l),
  });
  assert.deepEqual(scoped.dropped, ['Cookie'], 'jar Cookie 跨站必须丢');
  assert.equal(scoped.headers.Cookie, undefined);
  assert.equal(scoped.headers.Referer, 'https://a.com/list', 'Referer 照常');
  assert.equal(warned.length, 1);
  assert.match(warned[0]!, /^\[proxy-cred\] host=img\.third\.test sid=src-a dropped=Cookie reason=not-same-site srcSite=a\.com /);
});

test('#R18-P0-2 登录头同名覆盖静态声明 ⇒ 该键不再算 declared（值已不是作者常量），跨站丢弃', () => {
  const merged = mergeSourceProxyHeaders({
    staticHeaders: AUTHOR_STATIC,
    loginHeaders: { 'X-Token': 'user-session-token' },
  });
  assert.deepEqual(merged.declared, ['Cookie'], '只有没被覆盖的 Cookie 仍是作者声明');
  assert.equal(merged.headers['X-Token'], 'user-session-token', '登录头覆盖语义不变（② 覆盖 ①）');

  const scoped = scopeProxyCredentialHeaders({
    headers: merged.headers,
    declared: merged.declared,
    targetUrl: THIRD,
    siteUrl: SOURCE_SITE,
    warn: () => {},
  });
  assert.deepEqual(scoped.dropped, ['X-Token'], '登录态 token 跨站必须丢');
  assert.equal(scoped.headers['X-Token'], undefined);
  assert.equal(scoped.headers.Cookie, 'AUTHOR_FIXED=1', '未被覆盖的作者声明仍保留');
});

test('#R18-P0-2 不传 declared ⇒ 与 R14 逐字一致（所有凭据类键跨站一律丢）', () => {
  const lines: string[] = [];
  const r = scopeProxyCredentialHeaders({
    headers: AUTHOR_STATIC,
    targetUrl: THIRD,
    siteUrl: SOURCE_SITE,
    sid: 'src-a',
    warn: (l) => lines.push(l),
  });
  assert.deepEqual(r.dropped.sort(), ['Cookie', 'X-Token']);
  assert.equal(r.headers.Cookie, undefined);
  assert.equal(r.headers['X-Token'], undefined);
  assert.equal(r.headers.Referer, 'https://a.com/list');
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /dropped=Cookie,X-Token/);

  // 空与省略等价（两种写法都走同一条 R14 路径）
  const empty = scopeProxyCredentialHeaders({ headers: AUTHOR_STATIC, declared: [], targetUrl: THIRD, siteUrl: SOURCE_SITE, warn: () => {} });
  assert.deepEqual(empty.dropped.sort(), ['Cookie', 'X-Token']);
});

test('#R18-P0-2 同站 ⇒ 全部保留（jar / 登录头 / 作者声明都不丢，R14 回归）', () => {
  const merged = mergeSourceProxyHeaders({
    staticHeaders: AUTHOR_STATIC,
    loginHeaders: { Authorization: 'Bearer user' },
    jarCookie: 'USER_SID=secret',
  });
  // 静态已声明 Cookie ⇒ jar 不覆盖（合并顺序 ③ 只在没有 Cookie 时生效）
  assert.equal(merged.headers.Cookie, 'AUTHOR_FIXED=1', '静态声明优先于 jar（现状保持）');
  const same = scopeProxyCredentialHeaders({
    headers: merged.headers,
    declared: merged.declared,
    targetUrl: 'https://m.a.com/p.jpg',
    siteUrl: SOURCE_SITE,
    warn: () => {
      throw new Error('同站不该 warn');
    },
  });
  assert.deepEqual(same.dropped, []);
  assert.equal(same.headers.Authorization, 'Bearer user', '同站必须带登录态');
  assert.equal(same.headers['X-Token'], 'tok-author');
});

test('#R18-P0-2 子域 / 反向子域各一条（与 site-same.cases.json 同语义）', () => {
  const merged = mergeSourceProxyHeaders({ staticHeaders: { 'X-Token': 'tok' } });
  const forward = scopeProxyCredentialHeaders({
    headers: merged.headers, declared: merged.declared, targetUrl: 'https://img.a.com/p.jpg', siteUrl: SOURCE_SITE, warn: () => {},
  });
  assert.deepEqual(forward.dropped, [], '正向子域 = 同站');

  const reverse = scopeProxyCredentialHeaders({
    headers: merged.headers, declared: merged.declared, targetUrl: 'https://a.com/p.jpg', siteUrl: 'https://img.a.com/', warn: () => {},
  });
  assert.deepEqual(reverse.dropped, [], '反向子域 = 同站（镜像语义对称）');

  const declaredCross = scopeProxyCredentialHeaders({
    headers: merged.headers, declared: merged.declared, targetUrl: 'https://other.com/p.jpg', siteUrl: SOURCE_SITE, warn: () => {},
  });
  assert.deepEqual(declaredCross.dropped, [], '异站但作者声明 ⇒ 保留');
  const jarCross = scopeProxyCredentialHeaders({
    headers: { 'X-Token': 'tok' }, targetUrl: 'https://other.com/p.jpg', siteUrl: SOURCE_SITE, warn: () => {},
  });
  assert.deepEqual(jarCross.dropped, ['X-Token'], '异站且无声明 ⇒ 丢');
});

test('#R18-P0-2 合并顺序逐字不变：静态 → 登录头覆盖 → jar 只在没有 Cookie 时补', () => {
  const noLogin = mergeSourceProxyHeaders({ staticHeaders: { Referer: 'r' }, jarCookie: 'a=b' });
  assert.deepEqual(noLogin.headers, { Referer: 'r', Cookie: 'a=b' });
  const withStaticCookie = mergeSourceProxyHeaders({ staticHeaders: { Cookie: 'x=y' }, jarCookie: 'a=b' });
  assert.deepEqual(withStaticCookie.headers, { Cookie: 'x=y' }, '静态 Cookie 优先于 jar');
  const withLogin = mergeSourceProxyHeaders({ staticHeaders: { Foo: '1' }, loginHeaders: { Foo: '2', Bar: '3' } });
  assert.deepEqual(withLogin.headers, { Foo: '2', Bar: '3' });
  const none = mergeSourceProxyHeaders({});
  assert.deepEqual(none, { headers: {}, declared: [] });
});
