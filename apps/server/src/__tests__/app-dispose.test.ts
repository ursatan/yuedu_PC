/**
 * 退出收尾（`app-dispose.ts`）的**顺序契约**。
 *
 * ## 为什么值得单独一条用例
 * `dispose()` 跑在 `process.on('exit')` 里，**没有**第二次机会：一步顺序错了就是「数据丢了」
 * 或「文件锁没释放」，而这类问题只在用户真实退出时出现（Windows 上表现为临时目录 EBUSY、
 * 300ms 防抖窗口内的写入丢失）。拆分前它埋在 3,700 行的 `app.ts` 里，没有任何用例能钉住。
 *
 * 本文件锁住四件事：
 *  1. 八步的**先后顺序**（KV flush → 源库 flush → 关会话 → 释放沙箱 → 关用户库 → 关源库 → blob → 清 PID）；
 *  2. `flushSync` 的顺序**不变**（KV 在前、源库在后，`#757`/`#507` 的落盘纪律）；
 *  3. `clearPidFile` **在关库之后**（PID 先消失 ⇒ 另一个实例会抢同一个 `yuedu.db`）；
 *  4. 前 4 步的异常各自吞掉并打日志、不拦后面的步；后 4 步不包 `try`（与拆分前逐行一致）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DISPOSE_STEPS, runDispose, type DisposeSteps } from '../app-dispose';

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
      disposeSandbox: make('disposeSandbox'),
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

test('顺序契约：KV flush → 源库 flush → 关会话 → 释放沙箱 → **关用户库(closeSync)** → 关源库 → blob → 清 PID', () => {
  const { steps, order } = recorder();
  runDispose(steps);
  assert.deepEqual(order, [
    'flushKv',
    'flushSources',
    'closeSessions',
    'disposeSandbox',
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

test('前 4 步任意一步抛错：照打日志，且不拦后面的步（退出路径不能半途而废）', () => {
  const { steps, order } = recorder(['flushKv', 'flushSources', 'closeSessions', 'disposeSandbox']);
  const logs = captureConsoleError(() => runDispose(steps));
  assert.deepEqual(order, [
    'flushKv',
    'flushSources',
    'closeSessions',
    'disposeSandbox',
    'closeUserStore',
    'closeSourceStore',
    'closeBlobs',
    'clearPidFile',
  ]);
  assert.equal(logs.length, 4, '前 4 步各留一条日志');
  assert.match(logs[0]!, /KV flushSync 失败/);
  assert.match(logs[1]!, /源库 flushSync 失败/);
  assert.match(logs[2]!, /远程浏览器清理失败/);
  assert.match(logs[3]!, /沙箱 worker 池释放失败/);
});

test('后 4 步不吞异常（与拆分前逐行一致）：关库抛错 ⇒ blob / 清 PID 不会再跑', () => {
  const { steps, order } = recorder(['closeUserStore']);
  assert.throws(() => runDispose(steps), /closeUserStore 炸了/);
  assert.deepEqual(order, ['flushKv', 'flushSources', 'closeSessions', 'disposeSandbox', 'closeUserStore']);
});

/* ===========================================================================================
 * R5 Task 2：**顺序表**（`DISPOSE_STEPS`）的契约
 *
 * 抽成表的目的就是「以后加/删步骤不靠人肉排序」，所以表本身必须被钉住：
 *  ① 表的 name **恰好覆盖** `DisposeSteps` 的全部键（多一个 = 调不存在的步骤；少一个 = 该步静默不跑）；
 *  ② 表里的顺序 = 退出收尾的顺序契约（关库必须在清 PID 之前那一条）；
 *  ③ 吞并策略与拆分前一致：前 3 步吞错留日志，后 4 步不吞。
 * 这三条一起，才能在「改表」时第一时间红 —— 而不是等用户退出时丢数据。
 * =========================================================================================== */

test('顺序表 · 表项恰好覆盖 DisposeSteps 的全部 8 个键，不重不漏', () => {
  const { steps } = recorder();
  const expected = (Object.keys(steps) as Array<keyof DisposeSteps>).sort();
  const actual = DISPOSE_STEPS.map((s) => s.name).slice().sort();
  assert.deepEqual(actual, expected, '表里的 name 必须与 DisposeSteps 的键一一对应');
  assert.equal(DISPOSE_STEPS.length, 8, '收尾固定 8 步');
  assert.equal(new Set(actual).size, actual.length, '表里不许出现重复步骤');
});

test('顺序表 · 顺序 = 契约顺序，清 PID 恒为最后一步', () => {
  assert.deepEqual(DISPOSE_STEPS.map((s) => s.name), [
    'flushKv',
    'flushSources',
    'closeSessions',
    'disposeSandbox',
    'closeUserStore',
    'closeSourceStore',
    'closeBlobs',
    'clearPidFile',
  ]);
  assert.equal(DISPOSE_STEPS.at(-1)?.name, 'clearPidFile', '清 PID 永远是最后一步（关库之后）');
});

test('顺序表 · 吞并策略：前 4 步 swallow+有日志文案，后 4 步不吞', () => {
  const forgiving = DISPOSE_STEPS.filter((s) => s.swallow);
  assert.deepEqual(
    forgiving.map((s) => s.name),
    ['flushKv', 'flushSources', 'closeSessions', 'disposeSandbox'],
    '只有前 4 步吞错',
  );
  for (const s of forgiving) assert.ok(s.logLabel && s.logLabel.length > 0, `${s.name} 吞错时必须留日志文案`);
  for (const s of DISPOSE_STEPS.filter((x) => !x.swallow)) {
    assert.equal(s.logLabel, undefined, `${s.name} 不吞错 ⇒ 不该有日志文案（免得以后误以为它会 log）`);
  }
});

test('顺序表 · runDispose 严格按表遍历（顺序由表决定，不写在函数体里）', () => {
  const { steps, order } = recorder();
  runDispose(steps);
  assert.deepEqual(order, DISPOSE_STEPS.map((s) => s.name), '执行顺序必须逐项等于表顺序');
});
