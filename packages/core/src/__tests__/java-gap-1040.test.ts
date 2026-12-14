/**
 * `#1040` L131 缺口收敛：把「取数路径」里**语义确定**的两个方法补进桥，
 * 并给「刻意不实现」的方法留一份带理由的名单（否则每轮汇总都重新排一遍）。
 *
 * 锁四件事：
 *  ① `java.toURL` / `java.sleep` 两个面（L1 + worker）都在，且语义一致；
 *  ② L131 不再把它们当缺口（误报比漏报更糟，已实现的方法必须退出名单）；
 *  ③ `DECLINED_JAVA_METHODS` 能在汇总里标出「已评估不实现」；
 *  ④ worker 侧真跑一遍（不只看 key 存在）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { sleepSync, toUrlStrict } from '../selector/js';
import { lintSource } from '../diag/rule-lint';
import { DECLINED_JAVA_METHODS, declinedReasonOf, summarizeJavaGaps } from '../diag/java-gaps';
import { createWorkerSandboxPool } from '../sandbox/worker-pool';

const BASE = { bookSourceUrl: 'https://demo.test', bookSourceName: '演示源' };

test('#1040 toUrlStrict：取 origin 拼同源地址；空/非法地址抛错（不给空串）', () => {
  assert.equal(toUrlStrict('https://a.test/x/y?z=1').origin, 'https://a.test');
  assert.equal(toUrlStrict('//a.test/x').origin, 'https://a.test');
  assert.throws(() => toUrlStrict(''), /空地址/);
  assert.throws(() => toUrlStrict('/relative/only'));
});

test('#1040 sleepSync：真睡（语料是轮询重试，立刻返回会让下一轮早跑）', () => {
  const t0 = Date.now();
  sleepSync(60);
  assert.ok(Date.now() - t0 >= 45, '睡得不够，等于没睡');
  // 0 / 负数 / 非数字都不该卡住
  const t1 = Date.now();
  sleepSync(0);
  sleepSync(-5 as unknown as number);
  sleepSync('abc' as unknown as number);
  assert.ok(Date.now() - t1 < 50);
});

test('#1040 L131：java.toURL / java.sleep 已实现 ⇒ 不再误报', () => {
  const raw = {
    ...BASE,
    ruleToc: { chapterUrl: "@js: java.toURL(baseUrl).origin + result" },
    searchUrl: '@js: java.sleep(200); return baseUrl',
  };
  assert.deepEqual(lintSource(raw, 'legado').filter((x) => x.ruleId === 'L131').map((x) => x.message), []);
});

test('#1040 刻意不实现的方法在汇总里带理由（不是待办）', () => {
  const s = summarizeJavaGaps([
    {
      id: 'a',
      name: '源A',
      raw: { ...BASE, jsLib: 'function f(){ return java.deviceID(); }' },
    },
  ]);
  const m = s.methods.find((x) => x.method === 'deviceID');
  assert.ok(m, 'deviceID 应出现在缺口里');
  assert.match(String(m!.declined), /设备指纹/);
  assert.equal(declinedReasonOf('toURL'), '', '已实现的方法不该进「不实现」名单');
  assert.ok(declinedReasonOf('toString').includes('Nashorn'));
  assert.ok(Object.keys(DECLINED_JAVA_METHODS).length >= 10, '名单太短，可能被误删');
});

test('#1040 worker 面：toURL 取 origin、sleep 真睡、两个 key 都在', async () => {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 8000 });
  const keys = String(await pool.eval<string>({ code: 'Object.keys(java).join(",")', bindings: {} })).split(',');
  assert.ok(keys.includes('toURL'), 'worker 缺 toURL');
  assert.ok(keys.includes('sleep'), 'worker 缺 sleep');
  const origin = String(await pool.eval<string>({ code: "java.toURL('https://a.test/x/y').origin", bindings: {} }));
  assert.equal(origin, 'https://a.test');
  const waited = Number(await pool.eval<string>({ code: 'var t=Date.now(); java.sleep(80); Date.now()-t', bindings: {} }));
  assert.ok(waited >= 60, `worker 里 sleep 没生效（${waited}ms）`);
});
