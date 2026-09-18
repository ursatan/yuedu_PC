/**
 * 回归锁：`java.put` / `java.get` 必须落在**跨阶段可读**的作用域（Legado `AnalyzeRule.put/get`）。
 *
 * Legado（`AnalyzeRule.kt:853-888`）的变量链是
 *   `chapter.variable → book.variable → ruleData.variable → source.variable`
 * 全部**随对象存活**，所以 `ruleBookInfo` 里 put 的键，`ruleToc` / `ruleContent` 阶段照样 get 得到。
 *
 * 我们无状态：hub 每个 HTTP 动作 new 一个 `variables`（`hub.ts:427`），只写本地那份 = 跨阶段必丢。
 * 实测语料：七猫官方/聚合类源在 search/detail/toc 阶段
 *   `java.put('headers', JSON.stringify({headers: {…, sign: …}}))`
 * 而正文阶段 `java.ajax(url + "," + java.get("headers"))` ——
 * 取不到就是「请求不带签名字段」→ 站点 `验签失败` → 表现为正文空。
 *
 * 修法：`put` 除写本地外，经引擎注入的 `javaExtra.putVariable`（= 按源持久化，
 * 与 `@put:{k:v}` 同一落点）落盘；`get` 本地未命中时回落到 `sourceVariable`。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createJsEvaluator } from '../selector/js';
import { createVariableStore } from '../store';

test('java.put 必须回流到引擎的持久落点（javaExtra.putVariable）', () => {
  const variables = createVariableStore();
  const persisted: Array<[string, string]> = [];
  const ev = createJsEvaluator({
    variables,
    javaExtra: { putVariable: (k: string, v: string) => persisted.push([k, v]) },
  });
  const out = ev('java.put("headers", JSON.stringify({sign:"abc"})); "done"', {});
  assert.equal(String(out), 'done');
  assert.deepEqual(persisted, [['headers', '{"sign":"abc"}']], `必须回流持久层：${JSON.stringify(persisted)}`);
  assert.equal(variables.get('headers'), '{"sign":"abc"}', '本请求内也必须立即可读');
});

test('java.get 本地未命中 → 回落「按源持久变量」（跨阶段读取）', () => {
  // 模拟「上一个动作」留下的源变量（hub 每请求新建 variables，只有 sourceVariable 被预置）
  const variables = createVariableStore({ sourceVariable: JSON.stringify({ headers: '{"sign":"abc"}', bid: '203436' }) });
  const ev = createJsEvaluator({ variables });
  assert.equal(String(ev('java.get("headers")', {})), '{"sign":"abc"}', '必须能从源变量读回');
  assert.equal(String(ev('java.get("bid")', {})), '203436', 'bid 同理（@put:{bid:id} 的落点）');
  assert.equal(String(ev('java.get("不存在")', {})), '', '未命中仍是空串（Legado 语义）');
});

test('java.get 本地值优先于源变量（本请求内的 put 不被旧值覆盖）', () => {
  const variables = createVariableStore({ sourceVariable: JSON.stringify({ headers: 'old' }) });
  const ev = createJsEvaluator({ variables });
  ev('java.put("headers", "new")', {});
  assert.equal(String(ev('java.get("headers")', {})), 'new', '本请求内的值优先');
});

test('java.get(url, headers) 的 HTTP 语义不受变量回落影响', () => {
  const calls: string[] = [];
  const variables = createVariableStore({ sourceVariable: JSON.stringify({ 'https://x.test': 'should-not-be-used' }) });
  const ev = createJsEvaluator({
    variables,
    syncFetch: (req) => {
      calls.push(req.url);
      return { status: 200, headers: {}, setCookie: [], body: 'OK' };
    },
  });
  const out = ev('java.get("https://x.test/a", {"X-A":"1"})', {});
  assert.equal(String(out), 'OK', '两参形态必须走 HTTP');
  assert.deepEqual(calls, ['https://x.test/a'], `URL 必须原样发出：${JSON.stringify(calls)}`);
});
