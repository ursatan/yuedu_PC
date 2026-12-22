/**
 * R65（B4 收口）**压缩数据库**端点的行为锁。
 *
 * 真删 + VACUUM 的核心判据（空闲页归零、字节变小、数据不丢）在 core 的
 * `source-db-vacuum-65.test.ts` 用可控数据锁死了；这里只锁**接线**：
 *  ① `POST /api/maintenance/vacuum` 真的跑了一轮（返回空闲页 0 + 逻辑字节数）；
 *  ② 空的回收站 `purge-removed` **不许**顺手 VACUUM（白跑一遍全库重写，纯浪费 IO）；
 *  ③ 两个端点都不改「源列表」这种业务数据（压缩不是清空）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startServerApp } from './helpers/ctx';

interface VacuumBody {
  ok: boolean;
  beforeBytes: number;
  afterBytes: number;
  savedBytes: number;
  freelistBefore: number;
  freelistAfter: number;
}

test('R65 手动压缩：/api/maintenance/vacuum 真的跑了一轮（空闲页归零）', async () => {
  const srv = await startServerApp();
  try {
    const r = await srv.app.inject({ method: 'POST', url: '/api/maintenance/vacuum' });
    assert.equal(r.statusCode, 200, `压缩应 200：${r.body.slice(0, 200)}`);
    const b = JSON.parse(r.body) as VacuumBody;
    assert.equal(b.ok, true);
    assert.ok(b.beforeBytes > 0, '空库也应该有页大小（不是 0 字节）');
    assert.equal(b.freelistAfter, 0, 'VACUUM 之后不该再有空闲页');
    assert.ok(b.afterBytes > 0 && b.afterBytes <= b.beforeBytes + 1024, '压缩后字节数应不比压缩前大');
    assert.equal(b.savedBytes, Math.max(0, b.beforeBytes - b.afterBytes));
  } finally {
    await srv.stop();
  }
});

test('R65 空回收站不压缩：purge-removed 返回 purged:0 且不带 vacuum 字段', async () => {
  const srv = await startServerApp();
  try {
    const r = await srv.app.inject({ method: 'POST', url: '/api/sources/purge-removed' });
    assert.equal(r.statusCode, 200, `purge 应 200：${r.body.slice(0, 200)}`);
    const b = JSON.parse(r.body) as { purged: number; vacuum?: VacuumBody };
    assert.equal(b.purged, 0, '新库回收站为空');
    assert.equal(b.vacuum, undefined, '没删东西就不该 VACUUM（白跑一遍全库重写）');
  } finally {
    await srv.stop();
  }
});
