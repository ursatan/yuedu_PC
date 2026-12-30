/**
 * 回归锁：**构建期 `.gz` 副本的下发**（R93 / 优化项 O1）。
 *
 * 为什么需要：R92 在完整链路实测弱网 LCP **25,924 ms**，而 400 kbps 对 1,280 kB 的
 * 传输下限就是 25.6 s ⇒ 首屏贴着带宽下限、瓶颈是字节。取证时 `apps/server/src` 里
 * `content-encoding` **0 处** —— 静态资源一直未压缩下发。
 *
 * 本文件锁两层：
 *   ① `acceptsGzip` 的协商语义（含 `gzip;q=0` 明确拒绝、`*` 兜底、大小写、数组头）；
 *   ② 真 app（`createApp()` + `inject`）上，`.gz` 副本存在时按 `Accept-Encoding`
 *      在 identity / gzip 两种**表示**之间切换，且 ETag 分区、`Vary` 声明、`content-length`
 *      跟随实际字节。第二条是关键：只测函数不测下发，等于没锁住「真发的是哪份字节」。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { acceptsGzip, COMPRESSIBLE_EXT } from '../static-serve';
import { startServerApp, type ServerAppHandle } from './helpers/ctx';

test('R93 ① acceptsGzip：gzip / q=0 / 通配 / 数组头 / 缺省', () => {
  assert.equal(acceptsGzip(undefined), false, '没有 Accept-Encoding ⇒ 只能给 identity');
  assert.equal(acceptsGzip('gzip'), true);
  assert.equal(acceptsGzip('gzip, deflate, br'), true);
  assert.equal(acceptsGzip('GZIP'), true, 'token 大小写不敏感');
  assert.equal(acceptsGzip('x-gzip'), true, '`x-gzip` 是同一编码的历史别名');
  assert.equal(acceptsGzip('gzip;q=0'), false, 'q=0 是**明确拒绝**，不能压');
  assert.equal(acceptsGzip('gzip; q=0.000'), false);
  assert.equal(acceptsGzip('gzip;q=0, *'), false, '显式声明优先于 `*` 兜底');
  assert.equal(acceptsGzip('deflate, br'), false);
  assert.equal(acceptsGzip('identity'), false);
  assert.equal(acceptsGzip('*'), true);
  assert.equal(acceptsGzip('*;q=0'), false);
  assert.equal(acceptsGzip(['br', 'gzip']), true, '重复头合并成数组的形态');
});

interface RawRes {
  statusCode: number;
  headers: Record<string, unknown>;
  body: string;
  rawPayload: Buffer;
}

const JS_REL = 'assets/app-A1b2C3d4.js';
/** 4.6 kB 可压文本（Vite 产物同形态：大量短行、重复标识） */
const CODE = `${'console.log("R93 gzip body line");\n'.repeat(160)}`;

function makeDist(): { dir: string; gz: Buffer } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r93-dist-'));
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body>r93</body></html>', 'utf8');
  fs.writeFileSync(path.join(dir, JS_REL), CODE, 'utf8');
  const gz = gzipSync(Buffer.from(CODE, 'utf8'), { level: 9 });
  fs.writeFileSync(path.join(dir, `${JS_REL}.gz`), gz);
  return { dir, gz };
}

async function get(h: ServerAppHandle, headers: Record<string, string>): Promise<RawRes> {
  const r = await h.app.inject({ method: 'GET', url: `/${JS_REL}`, headers });
  return r as unknown as RawRes;
}

test('R93 ② 有 `.gz` 副本：Accept-Encoding 决定下发哪份字节（ETag 分区 + Vary + content-length）', async () => {
  const { dir, gz } = makeDist();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r93-data-'));
  const h = await startServerApp({ YUEDU_WEB_DIST: dir, YUEDU_DATA_DIR: dataDir });
  try {
    const zipped = await get(h, { 'accept-encoding': 'gzip, deflate' });
    assert.equal(zipped.statusCode, 200);
    assert.equal(zipped.headers['content-encoding'], 'gzip', '声明了 gzip 就必须真给 gzip 字节');
    assert.equal(zipped.headers['content-length'], String(gz.length), 'content-length 跟随**实际下发**的表示');
    assert.equal(String(zipped.headers['vary']).toLowerCase(), 'accept-encoding', '两种表示必须声明 Vary');
    assert.ok(String(zipped.headers.etag).endsWith('-gz"'), `gzip 变体 ETag 必须带 -gz 后缀：${String(zipped.headers.etag)}`);
    assert.equal(zipped.headers['content-type'], 'text/javascript; charset=utf-8', '压缩不改 MIME');
    assert.deepEqual(zipped.rawPayload, gz, '下发的就是 .gz 那份字节');

    const plain = await get(h, { 'accept-encoding': 'identity' });
    assert.equal(plain.statusCode, 200);
    assert.equal(plain.headers['content-encoding'], undefined, '不接受 gzip ⇒ 不加 content-encoding');
    assert.equal(plain.headers['content-length'], String(Buffer.byteLength(CODE)));
    assert.ok(!String(plain.headers.etag).includes('-gz'), 'identity 表示不能复用 gzip 的 ETag');
    assert.equal(plain.rawPayload.toString('utf8'), CODE);
    assert.ok(gz.length < plain.rawPayload.length, '前提：这份文本确实压得小');

    const refused = await get(h, { 'accept-encoding': 'gzip;q=0' });
    assert.equal(refused.headers['content-encoding'], undefined, 'q=0 是明确拒绝');

    // 协商缓存按表示分区：拿 gzip 的 ETag 再要 gzip ⇒ 304；拿它去要 identity ⇒ 200（不能串）
    const revalidated = await get(h, { 'accept-encoding': 'gzip', 'if-none-match': String(zipped.headers.etag) });
    assert.equal(revalidated.statusCode, 304);
    const crossed = await get(h, { 'accept-encoding': 'identity', 'if-none-match': String(zipped.headers.etag) });
    assert.equal(crossed.statusCode, 200, 'gzip 的 ETag 不得让 identity 命中 304');
  } finally {
    await h.stop();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('R93 ③ 没有 `.gz` 副本 / 副本比原文件旧 ⇒ 一律走原文件（未跑压缩脚本的 dist 不会坏）', async () => {
  const { dir } = makeDist();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r93-data2-'));
  // 把 `.gz` 的 mtime 调到原文件之前 ⇒ 视为陈旧副本，必须忽略
  const gzPath = path.join(dir, `${JS_REL}.gz`);
  const past = new Date(Date.now() - 60_000);
  fs.utimesSync(gzPath, past, past);
  const future = new Date(Date.now() + 60_000);
  fs.utimesSync(path.join(dir, JS_REL), future, future);

  const h = await startServerApp({ YUEDU_WEB_DIST: dir, YUEDU_DATA_DIR: dataDir });
  try {
    const stale = await get(h, { 'accept-encoding': 'gzip' });
    assert.equal(stale.statusCode, 200);
    assert.equal(stale.headers['content-encoding'], undefined, '陈旧副本不能下发（用户会拿到旧代码）');
    assert.equal(stale.rawPayload.toString('utf8'), CODE);
    // 陈旧副本不参与协商 ⇒ 该 URL 实际只有一种表示，不该发 Vary（发了只会把缓存拆碎）
    assert.equal(stale.headers['vary'], undefined, '不可切换时不声明 Vary');

    fs.rmSync(gzPath, { force: true });
    const absent = await get(h, { 'accept-encoding': 'gzip' });
    assert.equal(absent.headers['content-encoding'], undefined);
    assert.equal(absent.headers['vary'], undefined, '没有第二种表示时不必声明 Vary');
  } finally {
    await h.stop();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('R93 ④ 构建脚本与服务端的「可压缩扩展名」必须同集合（各写一份必然漂移）', () => {
  const src = fs.readFileSync(new URL('../../../web/scripts/gzip-dist.mjs', import.meta.url), 'utf8');
  const m = /export const COMPRESSIBLE_EXT = new Set\(\[([\s\S]*?)\]\)/.exec(src);
  assert.ok(m, 'apps/web/scripts/gzip-dist.mjs 里找不到 `export const COMPRESSIBLE_EXT = new Set([...])`');
  const fromScript = [...(m?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1] ?? '').sort();
  assert.ok(fromScript.length > 0, '脚本里的扩展名列表解析为空（正则失配）');
  assert.deepEqual([...COMPRESSIBLE_EXT].sort(), fromScript, '两侧集合不一致：脚本压了服务端不认 / 服务端认了脚本不压');
});
