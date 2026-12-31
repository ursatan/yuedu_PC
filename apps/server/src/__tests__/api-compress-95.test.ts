/**
 * 回归锁：**`/api/*` 文本响应的按需 gzip**（R95 / 优化项 O2b）。
 *
 * 为什么需要：R94 首屏实测 `11,248 ms / 562 kB`（400 kbps），其中最大一笔是 `/api/user`
 * 的 **321.5 kB 未压缩 JSON**；县城取证时 API 响应上 `content-encoding` **0 处**。
 * R93 只补了静态产物，JSON 一个字节都没省。
 *
 * 本文件锁两层：
 *   ① `shouldCompressReply` 的**判据**（阈值 / MIME / 协商 / 已编码 / 206·304·HEAD）；
 *   ② 真 app（`createApp()` + `inject`）上**真发出的字节**：gzip 请求拿到的是压缩体且
 *      `content-length` 跟随实际字节、`Vary` 追加而不覆盖 `Origin`、流式响应一个字节不动。
 *      只测函数不测下发 = 没锁住「用户实际收到什么」。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { MIN_COMPRESS_BYTES, compressibleType, shouldCompressReply } from '../reply-compress';
import { startServerApp, type ServerAppHandle } from './helpers/ctx';

test('R95 ① 判据：阈值 / MIME / 协商 / 已编码 / 206·304·HEAD 一律不压', () => {
  const base = { contentType: 'application/json; charset=utf-8', acceptEncoding: 'gzip, deflate, br', bytes: 4096 };
  assert.equal(shouldCompressReply(base), true, '正常情况（大 JSON + 客户端要 gzip）必须压');

  // 阈值：1024 是「压了才划算」的分界（gzip 头尾 ~18 B）
  assert.equal(shouldCompressReply({ ...base, bytes: MIN_COMPRESS_BYTES - 1 }), false);
  assert.equal(shouldCompressReply({ ...base, bytes: MIN_COMPRESS_BYTES }), true);

  // 协商：复用 static-serve 的 acceptsGzip（q=0 明确拒绝 / 缺省 / br-only）
  assert.equal(shouldCompressReply({ ...base, acceptEncoding: undefined }), false, '没写 Accept-Encoding 只能给 identity');
  assert.equal(shouldCompressReply({ ...base, acceptEncoding: 'gzip;q=0' }), false, 'q=0 是明确拒绝');
  assert.equal(shouldCompressReply({ ...base, acceptEncoding: 'br' }), false, '只认 br 时不能塞 gzip');

  // MIME：文本才压；`text/event-stream` 是逐帧协议，压了会挂住
  assert.equal(compressibleType('application/json; charset=utf-8'), true);
  assert.equal(compressibleType('application/manifest+json; charset=utf-8'), true, '`+json` 后缀同属结构化文本');
  assert.equal(compressibleType('text/html; charset=utf-8'), true);
  assert.equal(compressibleType('text/event-stream; charset=utf-8'), false, 'SSE 绝不压');
  assert.equal(compressibleType('application/zip'), false);
  assert.equal(compressibleType('image/jpeg'), false);
  assert.equal(compressibleType(''), false);

  // 已编码 / 无体 / 部分表示：都不能二次编码
  assert.equal(shouldCompressReply({ ...base, alreadyEncoded: true }), false, '已有 content-encoding（静态 .gz / 上游透传）不压');
  assert.equal(shouldCompressReply({ ...base, statusCode: 204 }), false);
  assert.equal(shouldCompressReply({ ...base, statusCode: 304 }), false);
  assert.equal(shouldCompressReply({ ...base, statusCode: 206 }), false, 'Content-Range 与 body 强绑定');
  assert.equal(shouldCompressReply({ ...base, method: 'HEAD' }), false);
});

interface RawRes {
  statusCode: number;
  headers: Record<string, unknown>;
  body: string;
  rawPayload: Buffer;
}

/** 56 kB 可压 CSS（远大于阈值、又小于 64 kB 限额；真实形态就是用户给某站配的长样式） */
const BIG_CSS = 'a{color:#123}\n'.repeat(4000);

async function putSite(h: ServerAppHandle, headers: Record<string, string>): Promise<RawRes> {
  const r = await h.app.inject({
    method: 'PUT',
    url: '/api/site-customize',
    headers: { 'content-type': 'application/json', ...headers },
    payload: JSON.stringify({ host: 'r95.test', css: BIG_CSS }),
  });
  return r as unknown as RawRes;
}

test('R95 ② 真 app：大 JSON 按协商压缩，content-length 跟随实际字节', async () => {
  const h = await startServerApp();
  try {
    const zipped = await putSite(h, { 'accept-encoding': 'gzip, deflate, br' });
    assert.equal(zipped.statusCode, 200, zipped.body.slice(0, 200));
    assert.equal(zipped.headers['content-encoding'], 'gzip', '声明了 gzip 就必须真给 gzip 字节');
    const unzipped = gunzipSync(zipped.rawPayload).toString('utf8');
    const parsed = JSON.parse(unzipped) as { ok?: boolean; item?: { css?: string } };
    assert.equal(parsed.ok, true, '解压后必须还是原本那个 JSON');
    assert.equal(parsed.item?.css?.length, BIG_CSS.length, '解压后内容逐字一致');
    assert.equal(zipped.headers['content-length'], String(zipped.rawPayload.length), 'content-length = 压缩后字节数');
    assert.ok(zipped.rawPayload.length < Buffer.byteLength(unzipped), '前提：这份 JSON 确实压得小');

    // 同一请求不带 Accept-Encoding ⇒ identity（老客户端/curl 行为不变）
    const plain = await putSite(h, {});
    assert.equal(plain.statusCode, 200);
    assert.equal(plain.headers['content-encoding'], undefined, '不协商就不压');
    assert.equal(plain.headers['content-length'], String(Buffer.byteLength(plain.body)));
    assert.equal(JSON.parse(plain.body).ok, true, '明文响应体仍可直接解析');
  } finally {
    await h.stop();
  }
});

test('R95 ③ Vary 追加：CORS 的 `Origin` 不能被压缩覆盖；q=0 / 小响应不压', async () => {
  const h = await startServerApp();
  try {
    // `http://127.0.0.1:5173` 在 CORS 白名单内 ⇒ 会先写 `Vary: Origin`
    const both = await putSite(h, { origin: 'http://127.0.0.1:5173', 'accept-encoding': 'gzip' });
    const vary = String(both.headers.vary ?? '').toLowerCase();
    assert.equal(both.headers['content-encoding'], 'gzip');
    assert.match(vary, /origin/, '覆盖式写 Vary 会让共享缓存串源');
    assert.match(vary, /accept-encoding/, '两种表示必须声明 Vary');

    const refused = await putSite(h, { 'accept-encoding': 'gzip;q=0' });
    assert.equal(refused.headers['content-encoding'], undefined, 'q=0 是明确拒绝');

    // R95 踩过的坑：CORS 预检是「onRequest 阶段提前发送 204」，压缩钩子若 await 过，路由阶段
    // 会抢先跑出 404 并把状态码盖掉（实测预检 204 → 404，前端跨源请求全挂）。
    const pre = await h.app.inject({
      method: 'OPTIONS',
      url: '/api/health',
      headers: {
        origin: 'http://127.0.0.1:5173',
        'access-control-request-headers': 'content-type',
        'accept-encoding': 'gzip',
      },
    });
    assert.equal(pre.statusCode, 204, '预检必须仍是 204（压缩钩子不得抢状态码）');
    assert.equal(pre.headers['content-encoding'], undefined, '204 无体，不该有 content-encoding');

    // 小响应（< 1 kB）不压：压完更大，还白付 CPU
    const tiny = await h.app.inject({ method: 'GET', url: '/api/health', headers: { 'accept-encoding': 'gzip' } });
    assert.equal(tiny.statusCode, 200);
    assert.equal(tiny.headers['content-encoding'], undefined, `小响应不该压：${String(tiny.body).slice(0, 80)}`);
    assert.ok(Buffer.byteLength(String(tiny.body)) < MIN_COMPRESS_BYTES, '前提：这条响应确实小于阈值');
  } finally {
    await h.stop();
  }
});

test('R95 ④ 流式响应（静态资源 / SSE 走 hijack）一个字节都不动', async () => {
  // 5 kB 静态文件：若 hook 误对「流」加 content-encoding，浏览器会一直等 EOF（页面卡死）
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r95-dist-'));
  const html = `<!doctype html><html><body>${'r95 stream body '.repeat(340)}</body></html>`;
  fs.writeFileSync(path.join(dist, 'index.html'), html, 'utf8');
  const h = await startServerApp({ YUEDU_WEB_DIST: dist });
  try {
    const res = await h.app.inject({ method: 'GET', url: '/', headers: { 'accept-encoding': 'gzip' } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-encoding'], undefined, '流式响应不能被压（会挂住前端）');
    assert.equal(res.headers['content-length'], String(Buffer.byteLength(html)));
    assert.equal(res.body, html);
  } finally {
    await h.stop();
    fs.rmSync(dist, { recursive: true, force: true });
  }
});
