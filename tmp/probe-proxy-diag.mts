import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';

const CODE1 = 'var Proxy = "1,2,3"; "set";';
const CODE2 = [
  'var d = {};',
  'd.tp = String(typeof Proxy);',
  'd.tg = String(typeof globalThis.Proxy);',
  'd.sv = String(globalThis.Proxy).slice(0, 60);',
  'd.own = String(Object.prototype.hasOwnProperty.call(globalThis, "Proxy"));',
  'd.nativeOk = (function(){ try { new globalThis.Proxy({}, {}); return "ok"; } catch (e) { return "E:" + e.message; } })();',
  'JSON.stringify(d);',
].join('\n');

const pool = createWorkerSandboxPool({ size: 1 });
const ev = createHybridJsEvaluator({
  variables: createVariableStore(),
  pool,
  http: async () => ({ status: 200, headers: {}, body: '{}' }),
}) as any;
console.log('第一次:', await Promise.resolve(ev(CODE1, {})));
console.log('第二次诊断:', await Promise.resolve(ev(CODE2, {})));
process.exit(0);
