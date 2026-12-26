/**
 * R26 §4：`sourceLabel` 透传（C-5 的源身份在 worker 与 L1 **逐字一致**）。
 *
 * 改前：worker 只能用 `__yueduSourceFields` 拼 `源名(原始 URL)`，L1 用规范化 `sourceLabel`
 * ⇒ 显示名一致、id 形态不同（R25 探针：`探针源(https://probe.local)` vs `探针源(https___probe.local)`）。
 * 本轮：宿主把 `sourceLabel` 原样下发，worker 优先用它；缺失时才回退字段快照（不许报空）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorkerSandboxPool } from '../sandbox/worker-pool';
import { createHybridJsEvaluator, createJsEvaluator } from '../selector/js';
import { createVariableStore } from '../store';
import { javaMemberDiagLog } from '../selector/java-member-diag';

const LABEL = '探针源(https___probe.local)';
const FIELDS = { bookSourceName: '探针源', bookSourceUrl: 'https://probe.local' };

async function captureWarn<T>(fn: () => Promise<T>): Promise<{ out: T; warns: string[] }> {
  const warns: string[] = [];
  const orig = console.warn;
  console.warn = (...a: unknown[]) => { warns.push(a.map((x) => String(x)).join(' ')); };
  try {
    return { out: await fn(), warns };
  } finally {
    console.warn = orig;
  }
}

const sourceOf = (line: string): string => /source=(.*?) member=/.exec(line)?.[1] ?? '';

test('R26 §4① worker 的 C-5 source 与 L1 逐字一致', async () => {
  // L1 参照
  javaMemberDiagLog.reset();
  const l1 = createJsEvaluator({ variables: createVariableStore(), sourceLabel: LABEL });
  const l1run = await captureWarn(async () => {
    l1(`java.utf8ToGbk('中文')`, {});
    return '';
  });
  const l1src = sourceOf(l1run.warns.find((w) => w.includes('[java-member]')) ?? '');
  assert.equal(l1src, LABEL, 'L1 的 source 必须是规范化 sourceLabel（参照系）');

  // worker 路径：同一 label + 同一份字段快照
  javaMemberDiagLog.reset();
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 5000 });
  const ev = createHybridJsEvaluator({ variables: createVariableStore(), pool, sourceLabel: LABEL });
  const stats = ev as unknown as { __yueduRouteStats: { worker: number } };
  const wrun = await captureWarn(async () => {
    await Promise.resolve(ev(`java.utf8ToGbk('中文')`, { __yueduSourceFields: FIELDS }));
    await new Promise((r) => setTimeout(r, 80)); // diag 走 fire-and-forget RPC
    return '';
  });
  assert.equal(stats.__yueduRouteStats.worker, 1, '必须走 worker（否则测的是 L1）');
  const wsrc = sourceOf(wrun.warns.find((w) => w.includes('[java-member]')) ?? '');
  assert.equal(wsrc, l1src, `worker 与 L1 的 source 必须逐字相同（worker=${wsrc} / L1=${l1src}）`);
  assert.equal(wsrc, LABEL);
});

test('R26 §4② 缺失 sourceLabel 时仍回退字段快照（不许报空）', async () => {
  javaMemberDiagLog.reset();
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 5000 });
  const ev = createHybridJsEvaluator({ variables: createVariableStore(), pool });
  const run = await captureWarn(async () => {
    await Promise.resolve(ev(`java.utf8ToGbk('中文')`, { __yueduSourceFields: FIELDS }));
    await new Promise((r) => setTimeout(r, 80));
    return '';
  });
  const src = sourceOf(run.warns.find((w) => w.includes('[java-member]')) ?? '');
  assert.equal(src, '探针源(https://probe.local)', '回退形态与改前逐字一致');
});
