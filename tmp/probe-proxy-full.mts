import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';

const CODE1 = 'var Proxy = "1,2,3"; "set";';
const CODE2 = 'var d = String(typeof globalThis.Proxy); d;';

const pool = createWorkerSandboxPool({ size: 1 });
const ev = createHybridJsEvaluator({
  variables: createVariableStore(),
  pool,
  http: async () => ({ status: 200, headers: {}, body: '{}' }),
}) as any;
console.log('第一次:', await Promise.resolve(ev(CODE1, {})));
try {
  console.log('第二次:', await Promise.resolve(ev(CODE2, {})));
} catch (e) {
  console.log('第二次完整错误:', (e as Error).message);
console.log('STACK:', (e as Error).stack);
}
process.exit(0);
