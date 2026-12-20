/**
 * `#780` + `#1009` 回归锁：`/api/proxy` 的**上游响应头预算**分档。
 *
 * `#1009` 用户实测「慢封面把服务端拖到离线」后拍板：
 *   · **封面（`cover=1`）4s** —— 慢图床不再挂满 9~10s，响应体另有 3s 预算；
 *   · 正文图 / `retry=1` 仍 10s（既有行为不动）；
 *   · 普通非图片 20s、`range` 60s（既有行为不动）。
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { startServerApp } from './helpers/ctx';
import { PROXY_HEADER_TIMEOUT_MS, isImageProxyRequest, proxyHeaderTimeoutMs } from '../proxy-timeout';

test('#1009 ①：cover=1 ⇒ 4s（严格超时）', () => {
  assert.equal(proxyHeaderTimeoutMs({ cover: '1' }, false), 4_000);
});

test('#1009 ②：cover=1&retry=1 ⇒ 4s（封面优先）', () => {
  assert.equal(proxyHeaderTimeoutMs({ cover: '1', retry: '1' }, false), 4_000);
});

test('#780 ③：正文图（无 cover，Accept: image/*）⇒ 10s', () => {
  assert.equal(proxyHeaderTimeoutMs({ image: true }, false), 10_000);
  assert.equal(isImageProxyRequest({}, 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'), true);
});

test('#780 ④：retry=1（正文图重试）⇒ 10s', () => {
  assert.equal(proxyHeaderTimeoutMs({ retry: '1' }, false), 10_000);
});

test('#780 ⑤：普通非图片代理 ⇒ 20s（既有行为不变）', () => {
  assert.equal(proxyHeaderTimeoutMs({}, false), 20_000);
  assert.equal(proxyHeaderTimeoutMs({ cover: '', retry: '' }, false), 20_000);
  assert.equal(proxyHeaderTimeoutMs({ cover: '0', retry: '0' }, false), 20_000);
  assert.equal(proxyHeaderTimeoutMs({ retry: '2' }, false), 20_000);
  assert.equal(isImageProxyRequest({}, '*/*'), false);
  assert.equal(isImageProxyRequest({}, 'application/json'), false);
  assert.equal(isImageProxyRequest({ cover: '1' }, '*/*'), true);
  assert.equal(isImageProxyRequest({ retry: '1' }, '*/*'), true);
});

test('#780 ⑥：range ⇒ 60s（区段/媒体优先于图片档）', () => {
  assert.equal(proxyHeaderTimeoutMs({}, true), 60_000);
  assert.equal(proxyHeaderTimeoutMs({ cover: '1' }, true), 60_000);
  assert.equal(proxyHeaderTimeoutMs({ retry: '1' }, true), 60_000);
  assert.equal(proxyHeaderTimeoutMs({ image: true }, true), 60_000);
});

test('#1009 ⑦：四档常量与函数返回值一致', () => {
  assert.equal(PROXY_HEADER_TIMEOUT_MS.cover, 4_000);
  assert.equal(PROXY_HEADER_TIMEOUT_MS.image, 10_000);
  assert.equal(PROXY_HEADER_TIMEOUT_MS.normal, 20_000);
  assert.equal(PROXY_HEADER_TIMEOUT_MS.range, 60_000);
});

test('#1009 接线（行为）：封面 lane 的上游预算真的是 4s（上游 6s 才回头，我们 4s 就放弃）', async () => {
  // R40：原静态锁是「get.ts 里 `timeout: headerTimeoutMs,` 出现 3 次」这类源码计数，
  // 改了写法就假红。改成真请求：上游故意慢 6s，封面请求必须在 ~4s 判超时（普通档 20s 不受影响）。
  const slow = createServer((_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end('PNG');
    }, 6000);
  });
  await new Promise<void>((r) => slow.listen(0, '127.0.0.1', () => r()));
  const port = (slow.address() as { port: number }).port;
  const srv = await startServerApp();
  try {
    const t0 = Date.now();
    const res = await srv.app.inject({
      method: 'GET',
      url: `/api/proxy?u=${encodeURIComponent(`http://127.0.0.1:${port}/slow-cover.png`)}&cover=1`,
    });
    const ms = Date.now() - t0;
    assert.equal(res.statusCode, 502, `慢封面应判上游失败，实际 ${res.statusCode}：${res.body.slice(0, 160)}`);
    assert.match(res.body, />4000ms/, `失败原因里要带上实际预算 4000ms：${res.body.slice(0, 200)}`);
    assert.ok(ms >= 3_800 && ms < 5_900, `应在 4s 档放弃（上游 6s 才回），实测 ${ms}ms`);
  } finally {
    await srv.stop();
    slow.closeAllConnections?.();
    slow.close();
  }
});
