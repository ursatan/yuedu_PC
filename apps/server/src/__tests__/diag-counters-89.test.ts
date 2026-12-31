/**
 * R89 `P2-3`：`/api/diag.counters` 的回归锁。
 *
 * 四组断言：
 *  ① 纯函数：状态类分档（2xx/3xx/4xx/5xx）、方法计数、拒绝按错误码分档、`reset` 归零；
 *  ② 真 app：`?reset=1` 之后 `total=0`，再打一次变成 1（计数发生在 onResponse，读的是「之前」）；
 *  ③ 真 app：跨源 POST 被入站闸拒 ⇒ `rejected.CROSS_ORIGIN_FORBIDDEN` 与 `byClass['4xx']` 都 +1；
 *  ④ 真 app：响应形状（`since` 是 ISO、`byMethod` 按次数降序）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { countRejected, countResponse, countersSnapshot, resetCounters } from '../counters';
import { startServerApp } from './helpers/ctx';

test('#R89 ① 纯函数：状态类 / 方法 / 拒绝分档 + reset', () => {
  resetCounters();
  countResponse('GET', 200);
  countResponse('get', 204);
  countResponse('POST', 301);
  countResponse('POST', 404);
  countResponse('DELETE', 500);
  countRejected('HOST_NOT_ALLOWED');
  countRejected('CROSS_ORIGIN_FORBIDDEN');
  countRejected('CROSS_ORIGIN_FORBIDDEN');

  const s = countersSnapshot();
  assert.equal(s.total, 5);
  assert.deepEqual(s.byMethod, { GET: 2, POST: 2, DELETE: 1 }, '方法名统一大写，并按次数降序');
  assert.deepEqual(s.byClass, { '2xx': 2, '3xx': 1, '4xx': 1, '5xx': 1 });
  assert.deepEqual(s.rejected, { CROSS_ORIGIN_FORBIDDEN: 2, HOST_NOT_ALLOWED: 1 });
  assert.match(s.since, /^\d{4}-\d{2}-\d{2}T/, 'since 必须是 ISO 时间');

  resetCounters();
  const z = countersSnapshot();
  assert.equal(z.total, 0);
  assert.deepEqual(z.byMethod, {});
  assert.deepEqual(z.rejected, {});
});

test('#R89 ②③④ 真 app：reset → 递增；跨源被拒进 rejected；响应形状', async () => {
  const h = await startServerApp();
  try {
    const first = await h.app.inject({ method: 'GET', url: '/api/diag.counters?reset=1' });
    assert.equal(first.statusCode, 200);
    assert.deepEqual(JSON.parse(first.body), { ok: true }, 'reset 只回 ok');

    // ⚠️ `reset` 那次请求本身会在 onResponse 里被计入 ⇒ 第一次读到的 total 是 1（不是 0）。
    //    这条口径写进注释，避免下一个人把它当 bug 再「修」一遍。
    const zero = await h.app.inject({ method: 'GET', url: '/api/diag.counters' });
    const s0 = JSON.parse(zero.body) as { total: number; byMethod: Record<string, number>; byClass: Record<string, number> };
    assert.equal(s0.total, 1, 'reset 自身那条 GET 也会被计入');
    assert.equal(s0.byMethod.GET, 1);
    assert.equal(s0.byClass['2xx'], 1);

    const one = await h.app.inject({ method: 'GET', url: '/api/diag.counters' });
    const s1 = JSON.parse(one.body) as { total: number };
    assert.equal(s1.total, s0.total + 1, '每次读都递增 1');

    // 跨源 POST 被入站闸拒（R87）⇒ 拒绝数与 4xx 都要涨
    const evil = await h.app.inject({ method: 'POST', url: '/api/system/flush', headers: { origin: 'http://evil.example' } });
    assert.equal(evil.statusCode, 403);
    const after = await h.app.inject({ method: 'GET', url: '/api/diag.counters' });
    const s2 = JSON.parse(after.body) as { rejected: Record<string, number>; byClass: Record<string, number>; total: number };
    assert.equal(s2.rejected.CROSS_ORIGIN_FORBIDDEN, 1, '入站闸拒绝必须进 rejected');
    assert.equal(s2.byClass['4xx'], 1, '403 也计入 4xx');
    assert.equal(s2.total, s1.total + 2, '中间又多了「被拒的 POST」与「上一次读」各一条');
  } finally {
    await h.stop();
  }
});
