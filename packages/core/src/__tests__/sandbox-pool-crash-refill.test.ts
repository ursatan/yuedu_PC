/**
 * R26 §1：崩溃补位。
 *
 * 锁四条（改前全部红）：
 *  ① 炸弹（小 `memoryLimitMb`）后池恢复到配置容量 ⇒ 新作业在预算内 settle（改前 `no-settle`）；
 *  ② 崩溃后新作业能在预算内 settle（不再吃掉调用方的超时预算）；
 *  ③ 崩溃槽上的作业收到**固定错误码** `WORKER_CRASH`（不许静默丢弃 / 不许挂住）；
 *  ④ 补位后并发 3 个任务全成功（池没被撑大也没缩水）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorkerSandboxPool, WORKER_CRASH_CODE } from '../sandbox/worker-pool';

type PoolState = { size: number; alive: number; refillFailures: number };
const state = (pool: unknown): PoolState =>
  (pool as { __yueduPoolState: () => PoolState }).__yueduPoolState();

/** 非 vm 模式里 `process.exit(1)` ⇒ worker 线程直接退出，是最廉价的确定性崩法（不耗内存）。 */
const CRASH_CODE = 'process.exit(1)';

test('R26 §1① 内存炸弹后池恢复：新作业在预算内 settle', async () => {
  // memoryLimitMb=48：炸弹只能在 worker 老生代内炸，CI 安全（宿主不受影响）
  const pool = createWorkerSandboxPool({ size: 2, defaultTimeoutMs: 5000, memoryLimitMb: 48 });
  await assert.rejects(
    () =>
      pool.eval({
        code: 'var a=[]; for (var i=0;i<1e6;i++){ a.push(new Array(10000).fill(i)); } a.length',
        timeoutMs: 5000,
      }),
    (e: Error) => /memory|heap/i.test(e.message),
  );
  // 恢复：改前这里会 no-settle（死槽 busy=true 占位，refill 认不出缺口）
  const t0 = Date.now();
  const v = await pool.eval<number>({ code: '6*7', timeoutMs: 2000 });
  assert.equal(v, 42);
  assert.ok(Date.now() - t0 < 2000, `恢复后求值必须在预算内：${Date.now() - t0}ms`);
  assert.deepEqual(state(pool), { size: 2, alive: 2, refillFailures: 0 }, '池容量必须回到配置值');
});

test('R26 §1② 崩溃后新作业 settle（不再 no-settle）', async () => {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 5000 });
  await assert.rejects(
    () => pool.eval({ code: CRASH_CODE, timeoutMs: 5000 }),
    (e: { code?: string }) => e.code === WORKER_CRASH_CODE,
  );
  const v = await pool.eval<number>({ code: '7*6', timeoutMs: 2000 });
  assert.equal(v, 42);
  assert.equal(state(pool).alive, 1);
});

test('R26 §1③ 崩溃槽上的作业收到明确错误（错误码写死）', async () => {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 5000 });
  await assert.rejects(
    () => pool.eval({ code: CRASH_CODE, timeoutMs: 5000 }),
    (e: Error & { code?: string; __yueduWorkerInfra?: boolean }) => {
      assert.equal(e.code, WORKER_CRASH_CODE, `错误码必须是 ${WORKER_CRASH_CODE}，实得 ${String(e.code)}`);
      assert.equal(e.__yueduWorkerInfra, true, '仍须带 infra 标记（图片解密等消费方靠它回落 L1）');
      assert.match(e.message, /意外退出|exit/i);
      return true;
    },
  );
});

test('R26 §1④ 补位后并发 3 个任务全成功（size 语义不变）', async () => {
  const pool = createWorkerSandboxPool({ size: 2, defaultTimeoutMs: 5000 });
  await assert.rejects(() => pool.eval({ code: CRASH_CODE, timeoutMs: 5000 }));
  assert.deepEqual(state(pool), { size: 2, alive: 2, refillFailures: 0 });
  const out = await Promise.all([
    pool.eval<number>({ code: '1+1', timeoutMs: 5000 }),
    pool.eval<number>({ code: '2+2', timeoutMs: 5000 }),
    pool.eval<number>({ code: '3+3', timeoutMs: 5000 }),
  ]);
  assert.deepEqual(out, [2, 4, 6]);
  assert.equal(state(pool).alive, 2, '并发跑完不得把池撑大');
});
