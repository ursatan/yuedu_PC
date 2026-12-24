/**
 * 「关库」的**跨平台**证据（`dispose-ebusy.test.ts` 的 Linux 补充，不是替代）。
 *
 * ## 为什么还要这一条
 * `dispose-ebusy.test.ts` 只能靠「删目录是否 EBUSY」判句柄有没有释放 —— POSIX 允许删除已打开
 * 的文件，所以它在 Linux 上恒真、只能 skip；于是 Linux 侧对「源库到底关没关」**没有任何回归保护**，
 * 红只会在 Windows 接收方出现（上一轮 Task A 就是这么漏的）。
 *
 * 这里换一条与平台无关的判据：`node:sqlite` 的 `DatabaseSync` 关掉之后再执行任何语句都会抛
 * `database is not open`。于是
 *  1. `SourceDbLayer.close()` 是否真的委派给底层 `SourceDb.close()`；
 *  2. 连调两次是否幂等（退出路径可能重复调）；
 *  3. 真装配层 `createApp().dispose()` 是否**同步**调到了它；
 * 都可以在 Linux 上直接断言，不依赖文件锁语义。Windows 的文件锁断言仍保留在
 * `dispose-ebusy.test.ts`（它是端到端结果，这一份是调用链证据）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { SourceDb } from '@yuedu/core';
import type { EngineHub } from '@yuedu/facade';

import { SourceDbLayer } from '../source-db';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-close-'));
}

test('SourceDbLayer.close()：委派到底层 SourceDb.close，连调两次不抛，关后连接不可用', () => {
  const dir = tempDir();
  try {
    const { db } = SourceDb.open({ file: path.join(dir, 'yuedu.db') });
    // close() 不碰 hub：只需一个占位实现
    const layer = new SourceDbLayer(db, {} as unknown as EngineHub);
    assert.equal(db.count(), 0, '关库前连接可用');

    layer.close();
    // 跨平台判据：连接已关 ⇒ 任何语句都抛（与文件锁/删除权限无关）
    assert.throws(() => db.count(), /database is not open/, 'SourceDbLayer.close() 必须真的关掉底层连接');

    // 退出路径可能重复 dispose ⇒ close 必须幂等（底层 SourceDb.close 已吞「已关」异常）
    assert.doesNotThrow(() => layer.close(), 'SourceDbLayer.close() 连调两次不能抛');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('真装配：dispose() 同步调用 SourceDbLayer.close()，底层 SourceDb 句柄随之关闭', async () => {
  const dataDir = tempDir();
  // ★ 必须在 import('../app') 之前就位：路径常量与源库连接都是装配时建立的
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';

  const closed: SourceDb[] = [];
  const origDbClose = SourceDb.prototype.close;
  const origLayerClose = SourceDbLayer.prototype.close;
  const origLayerFlush = SourceDbLayer.prototype.flushSync;
  const order: string[] = [];

  SourceDb.prototype.close = function (this: SourceDb): void {
    closed.push(this);
    origDbClose.call(this);
  };
  SourceDbLayer.prototype.close = function (this: SourceDbLayer): void {
    order.push('close');
    origLayerClose.call(this);
  };
  SourceDbLayer.prototype.flushSync = function (this: SourceDbLayer): void {
    order.push('flush');
    origLayerFlush.call(this);
  };

  let handle: Awaited<ReturnType<typeof import('../app').createApp>> | undefined;
  try {
    const { createApp } = await import('../app');
    handle = createApp();
    await handle.app.ready();
    // 打一条真正读用户数据存储的端点：保证异步 open 已落位（与 ebusy 用例同一手法）
    const health = await handle.app.inject({ method: 'GET', url: '/api/user/_health' });
    assert.equal(health.statusCode, 200);
    await new Promise((r) => setTimeout(r, 200));

    await handle.app.close();
    // 只看 dispose() 自己触发的调用
    order.length = 0;
    closed.length = 0;
    handle.dispose();

    assert.deepEqual(order, ['flush', 'close'], 'dispose() 必须先 flush 源库、再同步 close 源库');
    assert.equal(closed.length, 1, 'dispose() 必须让底层 SourceDb.close() 恰好跑一次');
    const db = closed[0]!;
    assert.throws(() => db.count(), /database is not open/, 'dispose() 之后源库连接必须真的关闭');
  } finally {
    SourceDb.prototype.close = origDbClose;
    SourceDbLayer.prototype.close = origLayerClose;
    SourceDbLayer.prototype.flushSync = origLayerFlush;
    try {
      await handle?.app.close();
    } catch {
      /* 已关 / 未就绪都不影响断言结果 */
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
