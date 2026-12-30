/**
 * TVBox 外部解析设置用例（`#891`）。
 *
 * 这块容易出两类问题：
 * ① 模板里有占位符却没替换（解码后的地址被拼成一条坏链）；
 * ② 用户把 localhost 填进来 —— 那不是「解析接口」，是把自己的机器当出口。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildParseUrl, isPrivateHost, normalizeParseUrl } from './tvbox-parse';

test('buildParseUrl：{url} 占位符替换为 URL 编码后的目标', () => {
  const got = buildParseUrl('https://jx.test/api?url={url}', 'https://cdn.test/a.m3u8?x=1&y=2');
  assert.equal(got, 'https://jx.test/api?url=https%3A%2F%2Fcdn.test%2Fa.m3u8%3Fx%3D1%26y%3D2');
});

test('buildParseUrl：兼容 ${url} 与 %s', () => {
  assert.match(buildParseUrl('https://jx.test/?u=${url}', 'http://a/b') ?? '', /u=http%3A%2F%2Fa%2Fb/);
  assert.match(buildParseUrl('https://jx.test/%s', 'http://a/b') ?? '', /%2Fa%2Fb$/);
});

test('buildParseUrl：没有占位符时按 ?url= / &url= 追加', () => {
  assert.equal(buildParseUrl('https://jx.test/jx/', 'http://a/b'), 'https://jx.test/jx/?url=http%3A%2F%2Fa%2Fb');
  assert.equal(buildParseUrl('https://jx.test/jx?token=1', 'http://a/b'), 'https://jx.test/jx?token=1&url=http%3A%2F%2Fa%2Fb');
});

test('buildParseUrl：模板或目标为空 → undefined（调用方据此报错而不是拼出坏链）', () => {
  assert.equal(buildParseUrl('', 'http://a'), undefined);
  assert.equal(buildParseUrl('https://jx.test/', ''), undefined);
});

test('normalizeParseUrl：空串合法（= 关闭）', () => {
  assert.deepEqual(normalizeParseUrl('  '), { ok: true, value: '' });
});

test('normalizeParseUrl：只收 http(s)，且拒绝本机/内网', () => {
  assert.equal(normalizeParseUrl('ftp://x.test/a').ok, false);
  assert.match(normalizeParseUrl('http://127.0.0.1:8080/jx').error ?? '', /内网|本机/);
  assert.match(normalizeParseUrl('http://192.168.1.5/jx').error ?? '', /内网|本机/);
  assert.match(normalizeParseUrl('http://localhost/jx').error ?? '', /内网|本机/);
  assert.equal(normalizeParseUrl('https://jx.example.com/?url={url}').ok, true);
});

test('isPrivateHost：常见私网段与 IPv6 ULA', () => {
  for (const h of ['10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.0.1', '169.254.1.1', '127.0.0.1', 'fd00::1', 'fe80::1']) {
    assert.equal(isPrivateHost(h), true, h);
  }
  for (const h of ['8.8.8.8', '172.32.0.1', 'jx.example.com']) {
    assert.equal(isPrivateHost(h), false, h);
  }
});
