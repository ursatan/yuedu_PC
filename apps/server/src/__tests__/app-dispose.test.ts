/**
 * 退出收尾（`app-dispose.ts`）的**顺序契约**。
 *
 * ## 为什么值得单独一条用例
 * `dispose()` 跑在 `process.on('exit')` 里，**没有**第二次机会：一步顺序错了就是「数据丢了」
 * 或「文件锁没释放」，而这类问题只在用户真实退出时出现（Windows 上表现为临时目录 EBUSY、
 * 300ms 防抖窗口内的写入丢失）。拆分前它埋在 3,700 行的 `app.ts` 里，没有任何用例能钉住。
 *
 * 本文件锁住四件事：
 *  1. 七步的**先后顺序**（KV flush → 源库 flush → 关会话 → 关用户库 → 关源库 → blob → 清 PID）；
 *  2. `flushSync` 的顺序**不变**（KV 在前、源库在后，`#757`/`#507` 的落盘纪律）；
 *  3. `clearPidFile` **在关库之后**（PID 先消失 ⇒ 另一个实例会抢同一个 `yuedu.db`）；
 *  4. 前 3 步的异常各自吞掉并打日志、不拦后面的步；后 4 步不包 `try`（与拆分前逐行一致）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runDispose, type DisposeSteps } from '../app-dispose';

/** 记录调用顺序的假实现（`fail` 里列出的步骤会抛错） */
function recorder(fail: ReadonlyArray<keyof DisposeSteps> = []): {
  steps: DisposeSteps;
  order: Array<keyof DisposeSteps>;
} {
  const order: Array<keyof DisposeSteps> = [];
  const make = (name: keyof DisposeSteps) => () => {
    order.push(name);
    if (fail.includes(name)) throw new Error(`${name} 炸了`);
  };
  return {
    order,
    steps: {
      flushKv: make('flushKv'),
      flushSources: make('flushSources'),
      closeSessions: make('closeSessions'),
      closeUserStore: make('closeUserStore'),
      closeSourceStore: make('closeSourceStore'),
      closeBlobs: make('closeBlobs'),
      clearPidFile: make('clearPidFile'),
    },
  };
}

/** 吞掉被 `runDispose` 打到 stderr 的日志，同时返回它（便于断言「确实留痕了」） */
function captureConsoleError(fn: () => void): string[] {
  const orig = console.error;
  const lines: string[] = [];
  console.error = (...args: unknown[]) => {
    lines.push(args.map((a) => String(a)).join(' '));
  };
  try {
    fn();
  } finally {
    console.error = orig;
  }
  return lines;
}

test('顺序契约：KV flush → 源库 flush → 关会话 → **关用户库(closeSync)** → 关源库 → blob → 清 PID', () => {
  const { steps, order } = recorder();
  runDispose(steps);
  assert.deepEqual(order, [
    'flushKv',
    'flushSources',
    'closeSessions',
    'closeUserStore',
    'closeSourceStore',
    'closeBlobs',
    'clearPidFile',
  ]);
});

test('clearPidFile 排在关库之后（PID 先消失 ⇒ 另一个实例会抢同一个 yuedu.db）', () => {
  const { steps, order } = recorder();
  runDispose(steps);
  assert.ok(
    order.indexOf('closeUserStore') < order.indexOf('clearPidFile'),
    `关用户库必须在清 PID 之前，实际顺序：${order.join(' → ')}`,
  );
  assert.ok(
    order.indexOf('closeSourceStore') < order.indexOf('clearPidFile'),
    `关源库必须在清 PID 之前（源库与用户库是同一个 yuedu.db 的两个句柄），实际顺序：${order.join(' → ')}`,
  );
  assert.equal(order.at(-1), 'clearPidFile', '清 PID 永远是最后一步');
});

test('flushSync 顺序不变：KV 先、源库后（两步都在关库之前）', () => {
  const { steps, order } = recorder();
  runDispose(steps);
  assert.ok(order.indexOf('flushKv') < order.indexOf('flushSources'), 'KV 必须比源库先 flush');
  assert.ok(order.indexOf('flushSources') < order.indexOf('closeUserStore'), '两次 flush 都必须在关库之前');
});

test('前 3 步任意一步抛错：照打日志，且不拦后面的步（退出路径不能半途而废）', () => {
  const { steps, order } = recorder(['flushKv', 'flushSources', 'closeSessions']);
  const logs = captureConsoleError(() => runDispose(steps));
  assert.deepEqual(order, [
    'flushKv',
    'flushSources',
    'closeSessions',
    'closeUserStore',
    'closeSourceStore',
    'closeBlobs',
    'clearPidFile',
  ]);
  assert.equal(logs.length, 3, '三步各留一条日志');
  assert.match(logs[0]!, /KV flushSync 失败/);
  assert.match(logs[1]!, /源库 flushSync 失败/);
  assert.match(logs[2]!, /远程浏览器清理失败/);
});

test('后 4 步不吞异常（与拆分前逐行一致）：关库抛错 ⇒ blob / 清 PID 不会再跑', () => {
  const { steps, order } = recorder(['closeUserStore']);
  assert.throws(() => runDispose(steps), /closeUserStore 炸了/);
  assert.deepEqual(order, ['flushKv', 'flushSources', 'closeSessions', 'closeUserStore']);
});
