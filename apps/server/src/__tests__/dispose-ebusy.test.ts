/**
 * **Windows 专属回归**：`dispose()` 之后，本次运行的数据目录必须**立刻**可删（不再 EBUSY）。
 *
 * ## 背景（修复前实测）
 * `dispose()` 里原来是 `if (userStoreRef) void userStoreRef.close()` —— fire-and-forget。
 * `node:sqlite` 的 `DatabaseSync#close()` 是同步 API，但它被包在 async 函数里 ⇒ 关闭动作落在
 * **微任务**里；`process.on('exit')` 之后的进程收尾不会等微任务，于是句柄跟着进程一起「悬着」，
 * Windows 上这就是「测试跑完了，临时库目录删不掉：EBUSY」（实测等 10s 仍失败，
 * 见附件 `evidence/probe-ebusy.mts`）。修复后退出路径走 `closeSync()`（见 `app-dispose.ts` /
 * `user-store-slot.ts`）。
 *
 * ## 为什么 Linux 上 skip
 * POSIX 允许删除**已打开**的文件：同样这段代码在 Linux 上「删除立刻 OK」，**证明不了句柄释放**。
 * 所以在 Linux 上这条用例恒真、没有诊断力 —— 明确 skip 并标注「Windows 接收方必跑」，
 * 而不是拿 Linux 的绿灯去声称 Windows 的 EBUSY 已修。
 *
 * 接收方验证步骤（Windows）：
 *  1. `pnpm --filter @yuedu/server test`（本文件会真跑，不再 skip）；
 *  2. 或直接 `pnpm exec tsx tmp/probe-ebusy.mts`：修复前 `立刻删除：失败 EBUSY`，
 *     修复后应为 `立刻删除：OK`（不再走 300ms / 3s / 10s 的重试分支）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const isWindows = process.platform === 'win32';

test(
  'Windows：dispose() 之后临时数据目录立刻可删（EBUSY 回归）',
  {
    skip: isWindows
      ? false
      : 'Windows 专属：POSIX 允许删已打开的文件，Linux 上此用例恒真、无诊断力（Windows 接收方必跑）',
  },
  async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-ebusy-'));
    // ★ 必须在 import('../app') **之前**就位：路径常量是装配时读 env 算出来的
    process.env.YUEDU_DATA_DIR = dataDir;
    process.env.YUEDU_STALL_WATCH = '0';
    process.env.YUEDU_LOG_SINK = '0';
    process.env.YUEDU_BATCH_PROCESS = '0';
    process.env.YUEDU_DOCTOR_PATROL = '0';
    try {
      const { createApp } = await import('../app');
      const handle = createApp();
      await handle.app.ready();
      // 打一条真正读用户数据存储的端点：保证 sqlite 句柄已经打开（而不是「压根没打开过」）
      const health = await handle.app.inject({ method: 'GET', url: '/api/user/_health' });
      assert.equal(health.statusCode, 200);
      // 给异步 open 一点时间落位（真机上这段是 11 条 inject 的耗时，见 probe-ebusy.mts）
      await new Promise((r) => setTimeout(r, 200));

      await handle.app.close();
      handle.dispose();

      assert.doesNotThrow(
        () => fs.rmSync(dataDir, { recursive: true, force: true }),
        'dispose() 必须同步关掉 sqlite 句柄：临时目录应立刻可删（EBUSY = 修复失效）',
      );
    } finally {
      try {
        fs.rmSync(dataDir, { recursive: true, force: true });
      } catch {
        /* 已删 / 删不掉都不再影响断言结果 */
      }
    }
  },
);
