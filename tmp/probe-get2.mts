/** `#636` 第二层：直接执行 ruleSearch.js 的内容（跳过 Reload 取文本这一环），看 lib 里的 Get 是否可见 */
import fs from 'node:fs';
import { createVariableStore, createWorkerSandboxPool } from '../packages/core/src/index';
import { createHybridJsEvaluator, createJsEvaluator } from '../packages/core/src/selector/js';

const lib = fs.readFileSync('tmp/jslib636/jsLib.js', 'utf8') + '\n' + fs.readFileSync('tmp/jslib636/common.js', 'utf8');
const CODE = fs.readFileSync('tmp/jslib636/ruleSearch.js', 'utf8');
const source = { bookSourceUrl: 'https://www.baozimh.com', getVariable: () => '{}', getKey: () => '', loginUrl: '' };
const variables = createVariableStore();
const bindings = { source, key: '我的', page: 1, baseUrl: 'https://www.baozimh.com', cache_api: 'https://qyyuapi.com/sy/js/包子漫画/' };

const l1 = createJsEvaluator({ lib, variables } as never);
try {
  const v = l1(CODE, bindings as never);
  console.log('L1  ⇒ OK', typeof v, String(v).slice(0, 60));
} catch (e) {
  console.log('L1  ⇒ ERR', String((e as Error).message).slice(0, 110));
}

const pool = createWorkerSandboxPool({ size: 2, defaultTimeoutMs: 60_000 });
const hy = createHybridJsEvaluator({ lib, pool, variables } as never) as unknown as (c: string, b: Record<string, unknown>) => unknown;
try {
  const v = await hy(CODE, bindings as Record<string, unknown>);
  console.log('WRK ⇒ OK', typeof v, String(v).slice(0, 60));
} catch (e) {
  console.log('WRK ⇒ ERR', String((e as Error).message).slice(0, 110));
}
await pool.dispose?.();
