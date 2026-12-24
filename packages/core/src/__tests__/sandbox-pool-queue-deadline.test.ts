/**
 * R26 §2：队列级 deadline（入队即计时）。
 *
 * 锁四条（改前 ① 红：`timeoutMs=200` 的排队作业在池被占满时永不 settle）：
 *  ① 池占满 + 排队作业 `timeoutMs=200` ⇒ 秒级内 reject，错误码 `JS_TIMEOUT`；
 *  ② 排队未超时的作业最终正常返回（不受影响）；
 *  ③ 派发后的超时仍走老路径（`terminate`，`JS_TIMEOUT`）——回归；
 *  ④ 同一作业只 settle 一次（计数断言）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorkerSandboxPool } from '../sandbox/worker-pool';

/** 占住唯一个 worker（`java.sleep` 在 worker 线程里 Atomics.wait，不烧 CPU） */
const BLOCK_3S = 'java.sleep(3000); 1';

test('R26 §2① 池占满时排队作业 200ms 级 settle（JS_TIMEOUT）', async () => {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 10_000 });
  const blocker = pool.eval({ code: BLOCK_3S, timeoutMs: 8000 });
  await new Promise((r) => setTimeout(r, 60)); // 让 blocker 先派发 ⇒ 后面的确定在排队
  const t0 = Date.now();
  await assert.rejects(
    () => pool.eval({ code: '2+2', timeoutMs: 200 }),
    (e: Error & { code?: string; detail?: { input?: { note?: string } } }) => {
      assert.equal(e.code, 'JS_TIMEOUT');
      assert.match(String(e.detail?.input?.note ?? ''), /排队/);
      return true;
    },
  );
  const ms = Date.now() - t0;
  assert.ok(ms < 1500, `排队作业必须在秒级内 settle（实得 ${ms}ms，改前是 3s+ 仍挂着）`);
  await blocker;
});

test('R26 §2② 排队未超时的作业正常返回', async () => {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 10_000 });
  const blocker = pool.eval({ code: 'java.sleep(600); 1', timeoutMs: 8000 });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(await pool.eval<number>({ code: '3+4', timeoutMs: 5000 }), 7);
  await blocker;
});

test('R26 §2③ 派发后的超时仍走 terminate 老路径（回归）', async () => {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 300 });
  await assert.rejects(
    () => pool.eval({ code: 'while(true){}', timeoutMs: 300 }),
    (e: Error & { code?: string; name?: string }) => {
      assert.equal(e.code, 'JS_TIMEOUT');
      assert.equal(e.name, 'EngineError');
      return true;
    },
  );
  assert.equal(await pool.eval<number>({ code: '6*7', timeoutMs: 5000 }), 42, 'terminate 后池须补位可用');
});

test('R26 §2④ 同一作业只 settle 一次（排队过期路径）', async () => {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 10_000 });
  const blocker = pool.eval({ code: BLOCK_3S, timeoutMs: 8000 });
  await new Promise((r) => setTimeout(r, 60));
  let resolved = 0;
  let rejected = 0;
  const p = pool.eval({ code: '4+4', timeoutMs: 150 });
  p.then(() => { resolved += 1; }, () => { rejected += 1; });
  await assert.rejects(() => p, (e: { code?: string }) => e.code === 'JS_TIMEOUT');
  await new Promise((r) => setTimeout(r, 300)); // 跨过派发窗口，确认不会有第二次 settle
  assert.deepEqual({ resolved, rejected }, { resolved: 0, rejected: 1 });
  await blocker;
});
