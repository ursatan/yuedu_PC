/** 最小判定：lib 里的 Get/Reload 在「直接求值」与「嵌套 eval」两种形态下是否可见 */
import fs from 'node:fs';
import { createVariableStore, createWorkerSandboxPool } from '../packages/core/src/index';
import { createHybridJsEvaluator, createJsEvaluator } from '../packages/core/src/selector/js';

const lib = fs.readFileSync('tmp/jslib636/jsLib.js', 'utf8') + '\n' + fs.readFileSync('tmp/jslib636/common.js', 'utf8');
const variables = createVariableStore();
const src = { getVariable: () => '{}', getKey: () => '', loginUrl: '' };
const b = { source: src, key: 'x', baseUrl: 'https://a.b' };
const CASES: Array<[string, string]> = [
  ['直接 typeof', `typeof Get + '/' + typeof Reload;`],
  ['嵌套 eval', `eval("typeof Get + '/' + typeof Reload")`],
  ['嵌套 eval(字符串拼接)', `eval(String('typeof ' + 'Get'))`],
];
const l1 = createJsEvaluator({ lib, variables } as never);
const pool = createWorkerSandboxPool({ size: 2, defaultTimeoutMs: 30_000 });
const hy = createHybridJsEvaluator({ lib, pool, variables } as never) as unknown as (c: string, x: Record<string, unknown>) => unknown;
for (const [name, code] of CASES) {
  let a = '';
  let w = '';
  try { a = String(l1(code, b as never)); } catch (e) { a = 'ERR:' + String((e as Error).message).slice(0, 40); }
  try { w = String(await hy(code, b as Record<string, unknown>)); } catch (e) { w = 'ERR:' + String((e as Error).message).slice(0, 40); }
  console.log(name.padEnd(18), '| L1:', a.padEnd(18), '| WRK:', w);
}
await pool.dispose?.();
