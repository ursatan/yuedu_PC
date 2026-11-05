/**
 * `#780` 回归锁：`/api/proxy` 的**上游响应头预算**分档。
 *
 * 用户口径（2026-11-05 拍板）：
 *   · `cover=1` ⇒ **6s**（封面失败只是占位图，别把一屏 40 张拖到 20s×N）；
 *   · `retry=1` ⇒ **10s**（正文图失败后用户点「↻ 重新加载」，重试那一发多给 4s）；
 *   · 普通 ⇒ **20s**（既有行为）；`range` ⇒ **60s**（区段/媒体，既有行为）；
 *   · `cover=1&retry=1` ⇒ **6s**（封面优先，重试不许把预算抬回 10s）；
 *   · **响应体预算不受影响**（`imageDeadline` 仍是 10s，见下面的接线锁）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PROXY_HEADER_TIMEOUT_MS, proxyHeaderTimeoutMs } from '../proxy-timeout';

test('#780 ①：cover=1 ⇒ 6s', () => {
  assert.equal(proxyHeaderTimeoutMs({ cover: '1' }, false), 6_000);
});

test('#780 ②：retry=1（正文图重试）⇒ 10s', () => {
  assert.equal(proxyHeaderTimeoutMs({ retry: '1' }, false), 10_000);
});

test('#780 ③：普通请求 ⇒ 20s（既有行为不变）', () => {
  assert.equal(proxyHeaderTimeoutMs({}, false), 20_000);
  // 空串/其它值都不算命中档位
  assert.equal(proxyHeaderTimeoutMs({ cover: '', retry: '' }, false), 20_000);
  assert.equal(proxyHeaderTimeoutMs({ cover: '0', retry: '0' }, false), 20_000);
  assert.equal(proxyHeaderTimeoutMs({ retry: '2' }, false), 20_000);
});

test('#780 ④：range ⇒ 60s（区段/媒体优先于 cover/retry）', () => {
  assert.equal(proxyHeaderTimeoutMs({}, true), 60_000);
  assert.equal(proxyHeaderTimeoutMs({ cover: '1' }, true), 60_000);
  assert.equal(proxyHeaderTimeoutMs({ retry: '1' }, true), 60_000);
});

test('#780 ⑤：cover=1&retry=1 ⇒ 6s（封面优先）', () => {
  assert.equal(proxyHeaderTimeoutMs({ cover: '1', retry: '1' }, false), 6_000);
});

test('#780 ⑥：三档常量与函数返回值一致', () => {
  assert.equal(PROXY_HEADER_TIMEOUT_MS.cover, 6_000);
  assert.equal(PROXY_HEADER_TIMEOUT_MS.retry, 10_000);
  assert.equal(PROXY_HEADER_TIMEOUT_MS.normal, 20_000);
  assert.equal(PROXY_HEADER_TIMEOUT_MS.range, 60_000);
});

test('#780 ⑦ 接线锁：主请求与桌面 UA 补发都用同一档；体预算仍 10s 不动', () => {
  const src = readFileSync(join(process.cwd(), 'src/index.ts'), 'utf8');
  // 两处 `proxyHttp.request` 都必须用 headerTimeoutMs（补发不许写死 20s，否则封面又被拖回 20s）
  assert.match(src, /const headerTimeoutMs = proxyHeaderTimeoutMs\(req\.query, !!range\)/);
  const uses = [...src.matchAll(/timeout: headerTimeoutMs,/g)].length;
  assert.equal(uses, 2, `主请求与桌面 UA 补发都应使用 headerTimeoutMs，实际出现 ${uses} 次`);
  // 响应体预算（#747）必须原样保留：cover/图片 10s，文本/清单不设限
  const deadline = src.split(/\r?\n/).find((l) => l.includes('const imageDeadline'));
  assert.ok(deadline, '未找到 imageDeadline（响应体预算）');
  assert.ok(deadline.includes('10_000 : 0'), `响应体预算不得随响应头预算一起改动：${deadline}`);
  assert.ok(!deadline.includes('headerTimeoutMs'), '响应头预算不得混进响应体预算');
});
