/**
 * R64（B4 数据与日志治理）**数据管理**端点回归锁。
 *
 * 两条端点：
 *  · `GET  /api/maintenance/data`  —— 五组固定口径的只读盘点（缓存 / 音频 / 日志 / 正文块 / 数据库）；
 *  · `POST /api/maintenance/sweep` —— 手动跑一轮保留期清扫（与定时那轮同一实现，写审计行）。
 *
 * 三条：
 *  ① 形状固定：五组 key 顺序固定、保留期默认 7/90、`totalBytes` = 各组之和；
 *  ② 只读：连打两次，五组数字一致（盘点不许顺手改东西）；
 *  ③ 手动清扫：10 天前的日志被删、当天的留着、审计行落盘（删 0 条也要有痕迹这一条在 R61 已锁）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { startServerApp } from './helpers/ctx';

interface MaintGroup {
  key: string;
  label: string;
  units: string;
  items: number;
  bytes: number;
  cleanup?: string;
  retentionDays?: number;
}

interface MaintBody {
  ok: boolean;
  dataDir: string;
  retention: { enabled: boolean; logDays: number; cacheDays: number };
  groups: MaintGroup[];
  totalBytes: number;
}

async function readData(srv: Awaited<ReturnType<typeof startServerApp>>): Promise<MaintBody> {
  const r = await srv.app.inject({ method: 'GET', url: '/api/maintenance/data' });
  assert.equal(r.statusCode, 200, `盘点应 200，实际 ${r.statusCode}：${r.body.slice(0, 200)}`);
  return JSON.parse(r.body) as MaintBody;
}

test('R64 数据盘点：五组固定口径 + 保留期默认 7/90 + 合计对得上', async () => {
  const srv = await startServerApp();
  try {
    const body = await readData(srv);
    assert.equal(body.ok, true);
    assert.deepEqual(
      body.groups.map((g) => g.key),
      ['cache', 'audio', 'logs', 'blobs', 'db'],
      '五组顺序固定（前端按固定行渲染，不随机器增减）',
    );
    for (const g of body.groups) {
      assert.equal(typeof g.items, 'number', `${g.key}.items 必须是数字`);
      assert.equal(typeof g.bytes, 'number', `${g.key}.bytes 必须是数字`);
    }
    assert.equal(body.retention.logDays, 7, '日志保留期默认 7 天');
    assert.equal(body.retention.cacheDays, 90, '缓存保留期默认 90 天');
    assert.equal(body.retention.enabled, true, '默认开启');
    assert.equal(
      body.totalBytes,
      body.groups.reduce((n, g) => n + g.bytes, 0),
      'totalBytes 必须等于五组之和（不许另算一套）',
    );
    assert.equal(body.dataDir, srv.dataDir, '盘点的目录必须是本次临时目录');
  } finally {
    await srv.stop();
  }
});

test('R64 数据盘点是只读的：连打两次五组数字一致', async () => {
  const srv = await startServerApp();
  try {
    const a = await readData(srv);
    const b = await readData(srv);
    assert.deepEqual(
      b.groups.map((g) => [g.key, g.items, g.bytes]),
      a.groups.map((g) => [g.key, g.items, g.bytes]),
      '盘点端点不许顺手改数据（两次必须一致）',
    );
  } finally {
    await srv.stop();
  }
});

test('R64 手动清扫：10 天前的日志被删、当天的留着、审计行落盘', async () => {
  const srv = await startServerApp();
  try {
    const logs = path.join(srv.dataDir, 'logs');
    fs.mkdirSync(logs, { recursive: true });
    const oldFile = path.join(logs, 'crash-old.log');
    const newFile = path.join(logs, 'crash-new.log');
    fs.writeFileSync(oldFile, 'old', 'utf8');
    fs.writeFileSync(newFile, 'new', 'utf8');
    // 把旧文件 mtime 拨到 10 天前（保留期判据就是 mtime，不按文件名猜）
    const tenDaysAgo = Date.now() / 1000 - 10 * 86400;
    fs.utimesSync(oldFile, tenDaysAgo, tenDaysAgo);

    const before = await readData(srv);
    const logsBefore = before.groups.find((g) => g.key === 'logs');
    assert.ok((logsBefore?.items ?? 0) >= 2, '清扫前应能看到两份日志');

    const r = await srv.app.inject({ method: 'POST', url: '/api/maintenance/sweep' });
    assert.equal(r.statusCode, 200, `清扫应 200：${r.body.slice(0, 200)}`);
    const res = JSON.parse(r.body) as { ok: boolean; deleted: number; auditFile: string; logDays: number };
    assert.equal(res.ok, true);
    assert.equal(res.logDays, 7);
    assert.ok(res.deleted >= 1, `应至少删掉那份过期日志，实际 deleted=${res.deleted}`);
    assert.equal(fs.existsSync(oldFile), false, '过期日志必须被删');
    assert.equal(fs.existsSync(newFile), true, '未过期的日志不许动');

    const audit = path.join(srv.dataDir, res.auditFile);
    assert.equal(fs.existsSync(audit), true, '清扫必须留审计行');
    const rows = fs.readFileSync(audit, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { action?: string });
    assert.ok(rows.some((x) => x.action === 'retention'), '审计行 action 必须是 retention');
  } finally {
    await srv.stop();
  }
});
