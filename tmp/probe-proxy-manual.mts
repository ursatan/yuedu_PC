import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';

const CODE1 = [
  'var Proxy = "1,2,3";',
  'JSON.stringify({',
  '  gP: String(typeof globalThis.Proxy),',
  '  ngP: String(typeof (globalThis.__yueduNativeGlobals || {}).Proxy),',
  '  own: String(Object.prototype.hasOwnProperty.call(globalThis, "Proxy")),',
  '  manual: (function(){ try { globalThis["Proxy"] = (globalThis.__yueduNativeGlobals || {}).Proxy; return String(typeof globalThis["Proxy"]); } catch (e) { return "E:" + e.message; } })(),',
  '  desc: String(JSON.stringify(Object.getOwnPropertyDescriptor(globalThis, "Proxy") && { w: Object.getOwnPropertyDescriptor(globalThis, "Proxy").writable, c: Object.getOwnPropertyDescriptor(globalThis, "Proxy").configurable })),',
  '});',
].join('\n');

const pool = createWorkerSandboxPool({ size: 1 });
const ev = createHybridJsEvaluator({
  variables: createVariableStore(),
  pool,
  http: async () => ({ status: 200, headers: {}, body: '{}' }),
}) as any;
console.log('CODE1 结果:', await Promise.resolve(ev(CODE1, {})));
process.exit(0);
