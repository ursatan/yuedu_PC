/**
 * `#1009` 回归锁：封面专用调度器。
 *
 * 锁四件事：
 *  ① 全局并发有上限；
 *  ② 单主机并发有上限，且**慢主机不阻塞其它主机**（队首阻塞回归）；
 *  ③ 拿不到槽位最多等 queueMs ⇒ 快速失败，不再让请求在队列里挂到 10s；
 *  ④ release 后等待者按 FIFO 拿到槽位；abort 立即失败。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CoverLane, CoverLaneBusyError, defaultCoverLaneConfig } from '../cover-lane';

test('默认 8 / 3 / 250ms（env 可覆盖）', () => {
  const c = defaultCoverLaneConfig();
  assert.equal(c.maxGlobal, 8);
  assert.equal(c.maxPerHost, 3);
  assert.equal(c.queueMs, 250);
});

test('① 全局并发上限：超过即排队，queueMs 内拿不到则快速失败', async () => {
  const lane = new CoverLane({ maxGlobal: 2, maxPerHost: 10, queueMs: 30 });
  const a = await lane.acquire('h1');
  const b = await lane.acquire('h2');
  const t0 = Date.now();
  await assert.rejects(() => lane.acquire('h3'), (e: unknown) => {
    assert.ok(e instanceof CoverLaneBusyError);
    assert.equal((e as CoverLaneBusyError).code, 'COVER_LANE_BUSY');
    return true;
  });
  assert.ok(Date.now() - t0 >= 20, '应至少等待 queueMs');
  a.release();
  b.release();
  assert.equal(lane.stats().inFlight, 0);
});

test('② 单主机上限 + 队首阻塞：h1 满时 h2 仍能拿到槽位', async () => {
  const lane = new CoverLane({ maxGlobal: 8, maxPerHost: 2, queueMs: 20 });
  const h1a = await lane.acquire('h1');
  const h1b = await lane.acquire('h1');
  // h1 第 3 个排队（后面会超时）；但 h2 不应被它挡住
  const pendingH1 = lane.acquire('h1');
  const h2 = await lane.acquire('h2');
  await assert.rejects(pendingH1, CoverLaneBusyError);
  h2.release();
  h1a.release();
  h1b.release();
  assert.equal(lane.stats().inFlight, 0);
});

test('③ release 唤醒等待者；abort 立即失败', async () => {
  const lane = new CoverLane({ maxGlobal: 1, maxPerHost: 1, queueMs: 2000 });
  const first = await lane.acquire('h');
  const waiting = lane.acquire('h');
  const ac = new AbortController();
  const aborted = lane.acquire('h', { signal: ac.signal });
  ac.abort();
  await assert.rejects(aborted, CoverLaneBusyError);
  first.release();
  const second = await waiting;
  assert.equal(lane.stats().inFlight, 1);
  second.release();
  assert.equal(lane.stats().inFlight, 0);
});

test('④ 统计口径：fastFails / queued / peak / per-host 现场可见', async () => {
  const lane = new CoverLane({ maxGlobal: 1, maxPerHost: 1, queueMs: 10 });
  const a = await lane.acquire('h');
  await assert.rejects(lane.acquire('h'), CoverLaneBusyError);
  const s = lane.stats();
  assert.equal(s.limit, 1);
  assert.equal(s.perHostLimit, 1);
  assert.equal(s.inFlight, 1);
  assert.equal(s.peak, 1);
  assert.equal(s.fastFails, 1);
  assert.deepEqual(s.hosts, [{ host: 'h', inFlight: 1 }]);
  a.release();
  assert.equal(lane.stats().inFlight, 0);
});
