/**
 * `#594` **`source` 绑定的兜底**：调用方显式传 `source: undefined` 时，脚本里的
 * `source.getLoginInfoMap()` 不能 TypeError。
 *
 * ## 为什么单独钉这一条
 * 2026-10-24 全量基线（737 源）里 **65 个源**挂在
 * `Cannot read properties of undefined (reading 'getLoginInfoMap')` —— 是当轮**引擎侧第一类问题**。
 * 取证（`tmp/nullderef-evidence.json`）显示连「规则里根本没写 getLoginInfoMap」的源也中招
 * ⇒ 不是源规则的问题，是**求值环境里 `source` 这个 binding 不存在**。
 *
 * 根因：求值器先写默认值 `source: defaultSourceStub`，再 `...bindings` 展开；
 * 而对象展开是**后胜**的 —— 调用方只要带了 `source: undefined` 这个**键**
 * （如 `engine-rss` 的 `source: env.sourceData` 而 sourceData 缺失），
 * 默认值就被 undefined 顶掉。上游 Rhino 里 `source` 是**恒存在**的 binding，缺失即我方缺陷。
 *
 * ⇒ 修复：展开后统一兜底 —— **可以读不到登录信息，但不能没有 `source` 这个对象**。
 * L1（`selector/js.ts`）与 worker（`sandbox/worker-pool.ts`）两条路径**都要**兜，
 * 所以两个用例各测一条（同一判据写两处必然漂移 ⇒ 用同一组断言钉住）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createJsEvaluator, createHybridJsEvaluator } from '../selector/js';
import { attachJsonMapMethods } from '../selector/json-map';
import { createWorkerSandboxPool } from '../sandbox/worker-pool';
import { createVariableStore } from '../store';

/** 脚本：拿登录信息（源规则里最常见的写法，方括号与 .get() 都要能用） */
const CODE = 'JSON.stringify(source.getLoginInfoMap().get("账号") || "")';

test('L1：bindings.source 显式为 undefined ⇒ 兜底桩生效，不抛 TypeError', () => {
  const ev = createJsEvaluator({ variables: createVariableStore() });
  // 修复前：这里抛 `Cannot read properties of undefined (reading 'getLoginInfoMap')`
  const out = ev(CODE, { source: undefined });
  assert.equal(String(out), '""');
});

test('L1：给了真桩 ⇒ 仍用真桩（兜底不能遮蔽真登录信息）', () => {
  const ev = createJsEvaluator({ variables: createVariableStore() });
  const out = ev(CODE, {
    source: { getLoginInfoMap: () => ({ 账号: 'u1', get: (k: string) => ({ 账号: 'u1' })[k] ?? '' }) },
  });
  assert.equal(String(out), '"u1"');
});

test('worker 路径：未下发 __yueduSourceFields ⇒ source 仍存在', async () => {
  const pool = createWorkerSandboxPool({ size: 1 });
  try {
    const ev = createHybridJsEvaluator({
      variables: createVariableStore(),
      pool,
      http: async () => ({ status: 200, headers: {}, body: '{}' }),
    }) as (code: string, bindings: Record<string, unknown>) => unknown | Promise<unknown>;
    // 不带 java.ajax ⇒ 走 worker 池；bindings 里没有 source 描述符 ⇒ 走兜底分支
    const out = String(await Promise.resolve(ev(CODE, { source: undefined })));
    assert.equal(out, '""');
  } finally {
    await (pool as unknown as { close?: () => Promise<void> }).close?.();
  }
});

/** Java List.toArray()（全量基线：`result.toArray is not a function`） */
test('JSON 列表绑定：toArray() 可用（Java List 语义）', () => {
  const arr = attachJsonMapMethods(['a', 'b']) as unknown as { toArray: () => unknown[] };
  assert.deepEqual(arr.toArray(), ['a', 'b']);
});
