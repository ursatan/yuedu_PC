/**
 * R61（B4）**`/api/diag.slowRoutes` 的接线锁**（行为断言，不读源码）。
 *
 * 为什么要有：慢路由是「用户说卡」时唯一能自证的数据。若字段名/排序/复位语义悄悄变了，
 * 下次排查就会拿着一个空数组当「不慢」。
 *
 * 判据：
 *  ① `/api/diag` 必带 `slowRoutes` 数组（形状：route/count/avgMs/maxMs/p95Ms）；
 *  ② 连打两次 ⇒ `GET /api/diag` 自己以 count ≥ 2 出现（说明 onResponse 在记账）；
 *  ③ `?reset=1` 清空累计（复位后该条 count 回到个位数，而不是继续累加）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startServerApp } from './helpers/ctx';

interface SlowRow {
  route: string;
  count: number;
  totalMs: number;
  maxMs: number;
  avgMs: number;
  p95Ms: number;
}

async function getDiag(app: Awaited<ReturnType<typeof startServerApp>>['app'], url = '/api/diag'): Promise<{ slowRoutes: SlowRow[] }> {
  const res = await app.inject({ method: 'GET', url });
  assert.equal(res.statusCode, 200, `diag 应可读：${res.body.slice(0, 200)}`);
  return JSON.parse(res.body) as { slowRoutes: SlowRow[] };
}

test('① slowRoutes 字段在册，形状稳定（route 归一 + 四个数）', async () => {
  const srv = await startServerApp();
  try {
    // 第一次请求的记账发生在**响应之后**（onResponse）⇒ 先打一发热身，第二条才看得到自己的行
    const first = await getDiag(srv.app);
    assert.ok(Array.isArray(first.slowRoutes), '/api/diag 必须暴露 slowRoutes 数组');
    const body = await getDiag(srv.app);
    const row = body.slowRoutes.find((r) => r.route === 'GET /api/diag');
    assert.ok(row, '自己这条请求应被记账（onResponse）');
    for (const k of ['count', 'totalMs', 'maxMs', 'avgMs', 'p95Ms'] as const) {
      assert.equal(typeof row![k], 'number', `${k} 必须是数字`);
    }
  } finally {
    await srv.stop();
  }
});

test('② 连打两次 ⇒ count ≥ 2；?reset=1 清累计（不再无限涨）', async () => {
  const srv = await startServerApp();
  try {
    await getDiag(srv.app);
    const second = await getDiag(srv.app);
    const before = second.slowRoutes.find((r) => r.route === 'GET /api/diag');
    assert.ok((before?.count ?? 0) >= 2, `count 应 ≥2，实际 ${before?.count}`);

    await srv.app.inject({ method: 'GET', url: '/api/diag?reset=1' });
    const after = await getDiag(srv.app);
    const row = after.slowRoutes.find((r) => r.route === 'GET /api/diag');
    assert.ok((row?.count ?? 0) <= 2, `复位后只应剩复位与本请求两次，实际 ${row?.count}`);
  } finally {
    await srv.stop();
  }
});

test('③ 归一：不同 id 的同一路由只占一行（不会一页一本涨上去）', async () => {
  const srv = await startServerApp();
  try {
    // 任意两个不同 id 的 GET（404 也会被记账；这里只要路由归一效果）
    await srv.app.inject({ method: 'GET', url: '/api/books/111/whatever' });
    await srv.app.inject({ method: 'GET', url: '/api/books/222/whatever' });
    const body = await getDiag(srv.app);
    const rows = body.slowRoutes.filter((r) => r.route.startsWith('GET /api/books/'));
    assert.equal(rows.length, 1, `两个不同 id 应归一成一条，实际 ${JSON.stringify(rows.map((r) => r.route))}`);
    assert.equal(rows[0]?.route, 'GET /api/books/:id/whatever');
  } finally {
    await srv.stop();
  }
});
