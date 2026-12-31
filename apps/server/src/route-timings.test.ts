/**
 * R61（B4）**慢路由环**的纯逻辑锁。
 *
 * 三条口径各一条用例（见 `route-timings.ts` 头注）：
 *  ① 路由归一：query 丢掉、数字/uuid/长 id 段变 `:id`，固定名一个字节不动；
 *  ② top-10：按 p95 降序，但**只出现过 1 次**的路由排在多次之后（冷启动的 3s 不该压过稳定 800ms）；
 *  ③ 上限与复位：最多 200 条、`reset` 清空。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ROUTE_KEY_LIMIT,
  normalizeRoute,
  recordRoute,
  resetRouteTimings,
  routeTimingKeys,
  topSlowRoutes,
} from './route-timings';

test('① 路由归一：query / 数字 / uuid / 长 id 段都收敛，固定段不动', () => {
  assert.equal(normalizeRoute('get', '/api/books/123/chapters?x=1'), 'GET /api/books/:id/chapters');
  assert.equal(normalizeRoute('GET', '/api/proxy?url=https%3A%2F%2Fa.test%2Fx.jpg'), 'GET /api/proxy');
  assert.equal(
    normalizeRoute('GET', '/api/blobs/9f8e7d6c5b4a39281706f5e4d3c2b1a0'),
    'GET /api/blobs/:id',
  );
  assert.equal(
    normalizeRoute('GET', '/api/x/3f2504e0-4f89-11d3-9a0c-0305e82c3301'),
    'GET /api/x/:id',
  );
  // 短字母段不许被误伤（否则 `/api/proxy` 会变成 `/api/:id`）
  assert.equal(normalizeRoute('GET', '/api/proxy'), 'GET /api/proxy');
});

test('② top-N：p95 降序；单次样本排最后', () => {
  resetRouteTimings();
  // 稳定的慢：p95 ≈ 900
  for (let i = 0; i < 10; i += 1) recordRoute('GET', '/api/slow', 900);
  // 更慢但只出现过一次（冷启动）
  recordRoute('GET', '/api/cold', 5_000);
  // 快接口
  for (let i = 0; i < 10; i += 1) recordRoute('POST', '/api/fast', 10);

  const top = topSlowRoutes(10);
  assert.equal(top[0]?.route, 'GET /api/slow', '稳定慢的接口必须排第一（单次 5s 的冷启动不该压过它）');
  assert.equal(top[0]?.p95Ms, 900);
  assert.equal(top[0]?.count, 10);
  assert.equal(top[1]?.route, 'POST /api/fast', '多次的无脑快接口排在单次样本之前');
  assert.equal(top.at(-1)?.route, 'GET /api/cold', '只出现过 1 次的路由恒在最后');
  assert.equal(topSlowRoutes(2).length, 2, 'N 要生效');
  resetRouteTimings();
});

test('③ 上限：超过 200 条路由只保留最近的，条数不无限涨', () => {
  resetRouteTimings();
  for (let i = 0; i < ROUTE_KEY_LIMIT + 40; i += 1) recordRoute('GET', `/api/k/${i}`, 5);
  assert.ok(routeTimingKeys() <= ROUTE_KEY_LIMIT, `路由条数要有上限（当前 ${routeTimingKeys()}）`);
  resetRouteTimings();
  assert.equal(routeTimingKeys(), 0, 'reset 要清空');
});
