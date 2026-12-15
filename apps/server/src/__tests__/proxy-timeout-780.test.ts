/**
 * `#780` + `#1009` 回归锁：`/api/proxy` 的**上游响应头预算**分档。
 *
 * `#1009` 用户实测「慢封面把服务端拖到离线」后拍板：
 *   · **封面（`cover=1`）4s** —— 慢图床不再挂满 9~10s，响应体另有 3s 预算；
 *   · 正文图 / `retry=1` 仍 10s（既有行为不动）；
 *   · 普通非图片 20s、`range` 60s（既有行为不动）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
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

test('#1009 ⑧ 接线锁：主请求/桌面 UA/5xx 重试都用同一档；封面走独立 lane；体预算 4s+3s', () => {
  // 批4 C4-1：`/api/proxy` 已搬到 routes/proxy.ts —— 断言位置随之改，判据不变
  // Task5：proxy 簇二次拆分 ⇒ GET 半边落在 routes/proxy/get.ts，只改读取路径
  const src = readFileSync(fileURLToPath(new URL('../routes/proxy/get.ts', import.meta.url)), 'utf8');
  assert.match(src, /const headerTimeoutMs = proxyHeaderTimeoutMs\(\{ \.\.\.req\.query, image: imageRequest \}, !!range\)/);
  const uses = [...src.matchAll(/timeout: headerTimeoutMs,/g)].length;
  // 主请求 / 桌面 UA 补发 / 5xx 重试
  assert.equal(uses, 3, `三处上游请求都应使用 headerTimeoutMs，实际 ${uses} 次`);
  // 封面：独立 lane，不再豁免业务熔断（由 cover-gate 负责）
  const lanes = [...src.matchAll(/lane: 'cover' as const/g)].length;
  assert.equal(lanes, 3, `封面的三处上游请求都应带 lane:'cover'，实际 ${lanes} 次`);
  assert.equal([...src.matchAll(/countBreaker: false, bypassBreaker: true/g)].length, 0, '旧豁免应已移除');
  // 响应体预算：封面 3s，正文图 10s
  const at = src.indexOf('const imageDeadline');
  assert.ok(at >= 0, '未找到 imageDeadline（响应体预算）');
  const block = src.slice(at, at + 320);
  assert.ok(block.includes('3_000'), `封面响应体预算应为 3s：${block}`);
  assert.ok(block.includes('10_000'), `正文图响应体预算应保持 10s：${block}`);
  assert.ok(!block.includes('headerTimeoutMs'), '响应头预算不得混进响应体预算');
});
