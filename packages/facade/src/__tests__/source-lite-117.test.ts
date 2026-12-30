/**
 * R117（F-25 方案 A）：lite 源在**引擎真正要跑规则**时补水（`ensureFull`）。
 *
 * 锁两件事：
 *  ① `importSource(liteRaw, { lite, hydrate })` 之后，hub 里的 raw 是轻量版；
 *  ② 调 `fullSource(id)` / 走引擎动作前，raw 换成完整版且 **rule 也重新编译**（`ruleContent` 回来了）；
 *  ③ 幂等：同一 id 只补水一次（`hydrate` 只被调用一次）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RuleEngine } from '@yuedu/core';
import { EngineHub } from '../index';

/** mock 引擎（与 `importer.test.ts` 同口径）：认领带 `bookSourceUrl` 且 `ruleSearch` 为对象的源 */
function mockLegado(): RuleEngine<unknown, unknown> {
  return {
    kind: 'legado',
    version: 't',
    capabilities: ['search'],
    detect: (raw: unknown) => typeof (raw as Record<string, unknown>)?.['bookSourceUrl'] === 'string',
    compile: (raw: unknown) => {
      const ok = typeof (raw as Record<string, unknown>)?.['ruleSearch'] === 'object';
      return ok
        ? { ok: true, rule: raw, issues: [] }
        : { ok: false, rule: undefined, issues: [{ level: 'error', message: '不是 Legado 书源' }] };
    },
    async search() {
      return { items: [], page: { page: 1, pageCount: 1, total: 0, hasMore: false } };
    },
  } as unknown as RuleEngine<unknown, unknown>;
}

/** facade 不带具体引擎包 ⇒ 每个用例先注册 mock（否则 `registry.detect` 抛 SOURCE_INVALID） */
function makeHub(): EngineHub {
  const hub = new EngineHub();
  hub.registerEngine(mockLegado());
  return hub;
}

const FULL = {
  bookSourceUrl: 'https://lite-facade.test/',
  bookSourceName: '补水测试源',
  searchUrl: 'https://lite-facade.test/s?q={{key}}',
  ruleSearch: { bookList: '.x', name: '.y', bookUrl: 'a@href' },
  jsLib: 'var LIB = 1;',
  ruleContent: { content: '.c@text' },
};
const LITE = JSON.parse(JSON.stringify({ ...FULL, jsLib: undefined, ruleContent: undefined })) as Record<string, unknown>;

test('R117 ③lite 源按需补水：raw 与 rule 一起换成完整版，且只补一次', () => {
  const hub = makeHub();
  let calls = 0;
  const { id } = hub.importSource(LITE, {
    lite: true,
    hydrate: () => {
      calls += 1;
      return FULL;
    },
  });
  const s0 = hub.sources.get(id)!;
  assert.equal((s0.raw as Record<string, unknown>)['jsLib'], undefined, '入库时是轻量版');
  assert.equal(calls, 0, '没人用规则时不该读库');

  const s1 = hub.fullSource(id)!;
  assert.equal(calls, 1, '第一次取完整源才读库');
  const full = s1.raw as Record<string, unknown>;
  assert.equal(full['jsLib'], FULL.jsLib, 'raw 应换成完整版');
  assert.deepEqual(full['ruleContent'], FULL.ruleContent);
  assert.deepEqual((s1.rule as Record<string, unknown>)['ruleContent'], FULL.ruleContent, 'rule 必须重新编译过（否则正文抓不到）');

  hub.fullSource(id);
  assert.equal(calls, 1, '幂等：已补水的不再读库');
});

test('R117 ③补水失败不破坏可用状态：hydrate 返回 undefined ⇒ 保持 lite，不抛', () => {
  const hub = makeHub();
  const { id } = hub.importSource(LITE, { lite: true, hydrate: () => undefined });
  const s = hub.fullSource(id);
  assert.ok(s, '仍要返回条目');
  assert.equal((s!.raw as Record<string, unknown>)['jsLib'], undefined, '补水失败就维持轻量版');
});
