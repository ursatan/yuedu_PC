import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';

let renderCalls = 0;
const pool = createWorkerSandboxPool({ size: 1 });
const ev = createHybridJsEvaluator({
  variables: createVariableStore(),
  pool,
  renderer: async (url: string) => { renderCalls++; console.log('  [renderer] called', url); return '<html><body><p id="x">甲</p></body></html>'; },
  http: async () => ({ status: 200, headers: {}, body: '' }),
} as never) as (c: string, b: Record<string, unknown>) => unknown;

const code = "var r = java.startBrowserAwait('https://b.test/await','标题'); JSON.stringify({ t: typeof r, keys: r && Object.keys(r), bodyLen: r && r.body && String(r.body).length, head: String(r && r.body).slice(0,60) })";
console.log('结果 =', String(await Promise.resolve(ev(code, {}))));
console.log('renderCalls =', renderCalls);
