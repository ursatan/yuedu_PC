/**
 * `C-5` worker 路径观测（与 L1 同一份去重键 + 同一个限流单例；返回值零变化）。
 *
 * 锁四条（对齐 `java-member-diag-c5.test.ts` 的 L1 口径）：
 *  ① 连调 5 次同一未实现成员 ⇒ diag 仅 1 条；
 *  ② 两个不同成员 ⇒ 2 条；
 *  ③ 返回值与改前逐字相同（写死 `''`）；
 *  ④ 已实现成员不产生 diag（防误报）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createWorkerSandboxPool } from '../sandbox/worker-pool';
import { createHybridJsEvaluator } from '../selector/js';
import { createVariableStore } from '../store';
import { javaMemberDiagLog } from '../selector/java-member-diag';

/** worker 侧源身份来自 `__yueduSourceFields`（与引擎下发的源字段快照同一来源） */
const FIELDS = { bookSourceName: '测试源', bookSourceUrl: 'https://t.com' };

function makeEvaluator() {
  // size=1：本文件的用例串行跑，单 worker 足够，且便于断言「确实进了 worker」。
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 5000 });
  const ev = createHybridJsEvaluator({
    variables: createVariableStore(),
    pool,
    sourceLabel: '测试源(https___t.com)',
  });
  return ev as unknown as ((code: string, b: Record<string, unknown>) => unknown) & {
    __yueduRouteStats: { l1: number; worker: number; fast: number };
  };
}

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

const memberWarns = (warns: string[]): string[] => warns.filter((w) => w.includes('[java-member]'));

test('C-5 worker ① 连调 5 次同一未实现成员 ⇒ diag 仅 1 条', async () => {
  javaMemberDiagLog.reset();
  const ev = makeEvaluator();
  const { out, warns } = await captureWarn(async () => {
    const got: unknown[] = [];
    for (let i = 0; i < 5; i += 1) got.push(await Promise.resolve(ev(`java.utf8ToGbk('中文')`, { __yueduSourceFields: FIELDS })));
    await new Promise((r) => setTimeout(r, 80)); // diag 走 fire-and-forget RPC，等它落日志
    return got;
  });
  assert.equal(ev.__yueduRouteStats.worker, 5, '5 次都必须走 worker（否则测的是 L1）');
  const hits = memberWarns(warns);
  assert.equal(hits.length, 1, `诊断应恰好 1 条，实得：${JSON.stringify(warns)}`);
  assert.match(hits[0]!, /member=java\.utf8ToGbk/);
  // R26 §4：worker 的 source 改为与 L1 逐字一致（规范化 `sourceLabel`，不再是原始 URL 形态）
  assert.match(hits[0]!, /source=测试源\(https___t\.com\)/, '诊断必须带源身份（按源去重的前提）');
  assert.deepEqual(out, ['', '', '', '', ''], '返回值仍须是空串');
});

test('C-5 worker ② 两个不同成员 ⇒ 2 条 diag', async () => {
  javaMemberDiagLog.reset();
  const ev = makeEvaluator();
  const { warns } = await captureWarn(async () => {
    await Promise.resolve(ev(`java.utf8ToGbk('中文')`, { __yueduSourceFields: FIELDS }));
    await Promise.resolve(ev(`java.createSign('x')`, { __yueduSourceFields: FIELDS }));
    await new Promise((r) => setTimeout(r, 80));
  });
  assert.equal(ev.__yueduRouteStats.worker, 2, '两次都必须走 worker');
  const hits = memberWarns(warns);
  assert.equal(hits.length, 2, `两个成员各报 1 条，实得：${JSON.stringify(hits)}`);
  assert.match(hits[0]!, /member=java\.utf8ToGbk/);
  assert.match(hits[1]!, /member=java\.createSign/);
});

test('C-5 worker ③ 返回值与改前逐字相同（写死期望值）', async () => {
  javaMemberDiagLog.reset();
  const ev = makeEvaluator();
  const got: unknown[] = [];
  for (let i = 0; i < 5; i += 1) got.push(await Promise.resolve(ev(`java.utf8ToGbk('中文')`, { __yueduSourceFields: FIELDS })));
  // 改前基线（2026-12-18 实测）：5 次全是 `''`，一个字符都不能变。
  assert.deepEqual(got, ['', '', '', '', '']);
  assert.ok(got.every((v) => typeof v === 'string' && v === ''), '不得变成 undefined/null/空函数');
});

test('C-5 worker ④ 已实现成员不产生 diag（防误报）', async () => {
  javaMemberDiagLog.reset();
  const ev = makeEvaluator();
  const { out, warns } = await captureWarn(async () => {
    const v = await Promise.resolve(
      ev(`var a = java.base64Encode('a'); var b = typeof java.ajax; a + ',' + b`, { __yueduSourceFields: FIELDS }),
    );
    await new Promise((r) => setTimeout(r, 80));
    return v;
  });
  assert.equal(ev.__yueduRouteStats.worker, 1, '必须走 worker（L1 的桩不参与本用例）');
  assert.equal(out, 'YQ==,function');
  assert.equal(memberWarns(warns).length, 0, `已实现成员不得报诊断：${JSON.stringify(warns)}`);
});
