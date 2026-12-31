/**
 * `#1019` `ext` 是 http URL 时必须内联成配置文本（否则 category 永远 0 条）。
 *
 * 真实事故：26 个 `csp_Bili` 源的 ext 指向 `<镜像>/<名称>.json`，spider 只
 * `JSON.parse(ext)`，URL 解析失败 ⇒ classes 为空 ⇒ category 全空。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { inlineRemoteExt, looksLikeSpiderConfig } from './tvbox-ext-remote';

const CONFIG = JSON.stringify({ cookie: 'SESSDATA=x', classes: [{ type_name: '幼儿英语', type_id: 'tid' }], filter: {} });

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-ext-'));
}

test('非 http(s) 的 ext 一律不动（JSON / base64 / 空）', async () => {
  const dir = tmp();
  for (const ext of ['{"a":1}', '', undefined, 'Y3VzdG9t', 'ftp://x/a.json']) {
    assert.equal(await inlineRemoteExt(ext, { dir }), undefined);
  }
});

test('抓到 spider 配置 ⇒ 返回配置文本，并写盘缓存', async () => {
  const dir = tmp();
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response(CONFIG, { status: 200 });
  }) as unknown as typeof fetch;

  const out = await inlineRemoteExt('https://example.test/a/幼儿英语.json', { dir, fetchImpl });
  assert.equal(out, CONFIG);
  assert.equal(calls, 1);
  assert.equal(fs.readdirSync(dir).length, 1);
});

test('同 URL 第二次直接命中缓存（不再发请求）', async () => {
  const dir = tmp();
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response(CONFIG, { status: 200 });
  }) as unknown as typeof fetch;

  const url = 'https://example.test/b.json';
  await inlineRemoteExt(url, { dir, fetchImpl });
  await inlineRemoteExt(url, { dir, fetchImpl });
  assert.equal(calls, 1);
});

test('不是配置（HTML / 普通 JSON / 数组）⇒ undefined，保持原 ext', async () => {
  const dir = tmp();
  const bodies = ['<!doctype html><html></html>', '{"code":0,"data":[]}', '[{"a":1}]'];
  for (const body of bodies) {
    const fetchImpl = (async () => new Response(body, { status: 200 })) as unknown as typeof fetch;
    assert.equal(await inlineRemoteExt(`https://example.test/c-${encodeURIComponent(body.slice(0, 8))}.json`, { dir, fetchImpl }), undefined);
  }
});

test('抓取失败但有磁盘缓存 ⇒ 回落到缓存文本', async () => {
  const dir = tmp();
  const url = 'https://example.test/stale.json';
  const file = path.join(dir, `${createHash('sha1').update(url).digest('hex').slice(0, 16)}.json`);
  fs.writeFileSync(file, CONFIG);
  const old = new Date(Date.now() - 48 * 3600_000); // 过期 12h TTL ⇒ 会先去抓，抓失败才回落
  fs.utimesSync(file, old, old);
  const fail = (async () => {
    throw new Error('ECONNRESET');
  }) as unknown as typeof fetch;
  assert.equal(await inlineRemoteExt(url, { dir, fetchImpl: fail }), CONFIG);
});

test('抓取失败且没有缓存 ⇒ undefined（保持原 ext）', async () => {
  const dir = tmp();
  const fail = (async () => {
    throw new Error('ECONNRESET');
  }) as unknown as typeof fetch;
  assert.equal(await inlineRemoteExt('https://example.test/offline.json', { dir, fetchImpl: fail }), undefined);
});

test('looksLikeSpiderConfig 只认 classes/filter/cookie/cookies', () => {
  assert.equal(looksLikeSpiderConfig({ classes: [] }), true);
  assert.equal(looksLikeSpiderConfig({ filter: {} }), true);
  assert.equal(looksLikeSpiderConfig({ cookie: 'x' }), true);
  assert.equal(looksLikeSpiderConfig({ code: 0, data: [] }), false);
});
