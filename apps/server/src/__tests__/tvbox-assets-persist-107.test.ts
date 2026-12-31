/**
 * `#1101`（R107）回归锁：**TVBox 本地蜘蛛导入必须落盘**。
 *
 * 用户 2026-12-25 实测：`源管理 → 导入源 → 📺 TVBox 站点源 → 导入本地蜘蛛(.py/.js)` 选三个 `.py`，
 * 当轮可用、能播；**重启服务后影院里找不到这三个源**。两次都复现。
 *
 * 根因：`POST /api/tvbox/assets` 只调了 `hub.importSource`（写 `SourceStore` 内存 Map），
 * 没有 `persistSource` ⇒ 源从来没进 `sources` 表；`.py` 文件本身在 `<DATA_DIR>/tvbox-assets/<sha>/`
 * （内容寻址、重启不丢），但没有源行引用它们。同簇其它入口（订阅激活 / 手动导入配置）都落了盘。
 *
 * 本文件用「**起 → 导入 → 关 → 再起 → 还在不在**」这一条最朴素的用户路径锁住它：
 * 修之前第二次 `GET /api/sources` 里没有那个 id，修之后有。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AppHandle } from '../app';

/** 同一份 env 起一个 app（不监听端口，只用 inject） */
async function boot(dataDir: string): Promise<AppHandle> {
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0'; // 不 fork 子进程（`persistSource` 的 markSourcesChanged 会因此早退，不影响落盘）
  process.env.YUEDU_DOCTOR_PATROL = '0';
  const { createApp } = await import('../app');
  const handle = createApp();
  await handle.app.ready();
  return handle;
}

async function sourceIds(handle: AppHandle): Promise<string[]> {
  const res = await handle.app.inject({ method: 'GET', url: '/api/sources' });
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body) as { sources: Array<{ id: string }> };
  return body.sources.map((s) => s.id);
}

test('#1101 本地 .py 蜘蛛导入后重启仍在（导入必须落盘）', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-assets-persist-'));
  let first: AppHandle | undefined;
  let second: AppHandle | undefined;
  try {
    first = await boot(dataDir);
    const res = await first.app.inject({
      method: 'POST',
      url: '/api/tvbox/assets',
      payload: { files: [{ name: 'demo-spider.py', text: 'class Spider:\n    pass\n' }] },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body) as {
      imported: Array<{ id: string; api: string }>;
      failed: Array<{ name: string; error: string }>;
    };
    assert.equal(body.failed.length, 0, `不该有失败：${JSON.stringify(body.failed)}`);
    assert.equal(body.imported.length, 1, '示例 .py 必须被导入成一个源');
    const id = body.imported[0]?.id ?? '';
    assert.ok(id, 'imported[0].id 不能为空');
    assert.match(body.imported[0]?.api ?? '', /^localpy:\/\//, '派生源的 api 应是 localpy://（不含本机绝对路径）');

    // 当轮可见（这正是用户看到的「当时可用」）
    assert.ok((await sourceIds(first)).includes(id), '导入后当轮必须能在源列表里看到');

    // 模拟「重启服务」：关掉再起，同一份数据目录
    await first.app.close();
    first.dispose();
    first = undefined;

    second = await boot(dataDir);
    assert.ok(
      (await sourceIds(second)).includes(id),
      '重启后源必须还在 —— 不在就说明导入只写了内存（#1101：缺 persistSource）',
    );
  } finally {
    try {
      await first?.app.close();
    } catch {
      /* 已关 */
    }
    first?.dispose();
    try {
      await second?.app.close();
    } catch {
      /* 已关 */
    }
    second?.dispose();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {
      /* Windows 句柄未释放 ⇒ 交给系统临时目录清理 */
    }
  }
});
