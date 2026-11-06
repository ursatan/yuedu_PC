/**
 * L1 vs worker 求值成本实测（回答「L1→worker 迁移到底快还是慢」）。
 * 两组脚本：
 *  A. 七猫 chapterUrl 形态（小脚本 + 56KB jsLib 前置）—— CPU 密集小求值
 *  B. 纯表达式（无 lib）—— 最理想情况
 * 每组都跑 N 次，报 total / per-eval。
 *
 * ⚠️ 脚本一律包 IIFE：L1 求值外层是 `with(scope)`，**顶层**循环每次变量读写都走 Proxy
 * （实测 100k 次 2,150ms vs 函数内 10.7ms，差 ~200 倍）。顶层写法计时测到的是代理开销，
 * 不是脚本本身的成本；真实源规则都是「定义函数再调用」。
 */
import { performance } from 'node:perf_hooks';
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';

const LIBSRC = Array.from({ length: 1400 }, (_, i) =>
  `function lib${i}(a){ return a == null ? ${i} : String(a).split('').reverse().join('') + '${i}'; }`,
).join('\n');
const jsLib = `${LIBSRC}\nvar __pad='${'x'.repeat(4000)}';`;
console.log('jsLib 长度:', jsLib.length, 'bytes');

const scriptA = [
  '(function () {',
  'var cid = "100001"; var cmd5 = "abcdef0123456789";',
  'var out = "";',
  'for (var i = 0; i < 20; i++) { out += cid + i; }',
  'return out.length;',
  '})()',
].join('\n');
const scriptB = '(function () { var a = 0; for (var i = 0; i < 50; i++) a += i; return a; })()';

async function bench(label: string, make: () => (code: string, b: Record<string, unknown>) => unknown, code: string, n: number, lib: boolean) {
  const ev = make();
  // 预热
  for (let i = 0; i < 5; i++) await Promise.resolve(ev(code, { __yueduLib: lib ? jsLib : '', jsLib: lib ? jsLib : '' }));
  const t0 = performance.now();
  for (let i = 0; i < n; i++) await Promise.resolve(ev(code, {}));
  const ms = performance.now() - t0;
  console.log(`${label}: n=${n} total=${ms.toFixed(0)}ms per=${(ms / n).toFixed(2)}ms`);
}

const l1 = () => createHybridJsEvaluator({ variables: createVariableStore(), jsLib: undefined }) as never;
const pool = createWorkerSandboxPool({ size: 4 });
const wk = () => createHybridJsEvaluator({ variables: createVariableStore(), pool }) as never;

console.log('\n— 组 A：小脚本（无 lib，基准）—');
await bench('L1    ', l1, scriptB, 300, false);
await bench('worker', wk, scriptB, 300, false);
console.log('\n— 组 B：小脚本（CPU 稍重，50 次循环）—');
await bench('L1    ', l1, scriptA, 300, false);
await bench('worker', wk, scriptA, 300, false);
