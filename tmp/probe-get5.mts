/** 深度：eval 套 1 层 vs 2 层，lib 里的 Get 是否还能看到 */
import fs from 'node:fs';
import { createVariableStore, createWorkerSandboxPool } from '../packages/core/src/index';
import { createHybridJsEvaluator, createJsEvaluator } from '../packages/core/src/selector/js';

const lib = fs.readFileSync('tmp/jslib636/jsLib.js', 'utf8') + '\n' + fs.readFileSync('tmp/jslib636/common.js', 'utf8');
const variables = createVariableStore();
const b = { source: { getVariable: () => '{}', getKey: () => '', loginUrl: '' }, key: 'x', baseUrl: 'https://a.b' };
const CASES: Array<[string, string]> = [
  ['depth1', `eval("typeof Get")`],
  ['depth2', `eval("eval('typeof Get')")`],
  ['depth2+String', `eval("eval(String('typeof Get'))")`],
];
const l1 = createJsEvaluator({ lib, variables } as never);
const pool = createWorkerSandboxPool({ size: 2, defaultTimeoutMs: 30_000 });
const hy = createHybridJsEvaluator({ lib, pool, variables } as never) as unknown as (c: string, x: Record<string, unknown>) => unknown;
for (const [n, code] of CASES) {
  let a = '';
  let w = '';
  try { a = String(l1(code, b as never)); } catch (e) { a = 'ERR:' + String((e as Error).message).slice(0, 30); }
  try { w = String(await hy(code, b as Record<string, unknown>)); } catch (e) { w = 'ERR:' + String((e as Error).message).slice(0, 30); }
  console.log(n.padEnd(14), '| L1:', a.padEnd(10), '| WRK:', w);
}
await pool.dispose?.();
