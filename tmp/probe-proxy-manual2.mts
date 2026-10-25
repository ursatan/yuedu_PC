import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';

const CODE1 = [
  'var Proxy = "1,2,3";',
  'var r = {};',
  'r.before = String(typeof globalThis.Proxy);',
  'try {',
  '  if (typeof Proxy !== "undefined") {',
  '    globalThis["Proxy"] = (function () {',
  '      var __f = Proxy;',
  '      var __N = (globalThis.__yueduNativeGlobals || {})["Proxy"];',
  '      if (!__N) { r.nN = "falsy"; return __f; }',
  '      var __w = function () { return new.target ? new __N(...arguments) : __f.apply(this, arguments); };',
  '      try { __w.prototype = __N.prototype; } catch (e) {}',
  '      return __w;',
  '    })();',
  '    Proxy = globalThis["Proxy"];',
  '  } else { r.cond = "false"; }',
  '} catch (e) { r.err = e.message; }',
  'r.after = String(typeof globalThis.Proxy);',
  'r.isShim = String(globalThis.Proxy).indexOf("new.target") >= 0;',
  'JSON.stringify(r);',
].join('\n');

const pool = createWorkerSandboxPool({ size: 1 });
const ev = createHybridJsEvaluator({
  variables: createVariableStore(),
  pool,
  http: async () => ({ status: 200, headers: {}, body: '{}' }),
}) as any;
console.log('CODE1 结果:', await Promise.resolve(ev(CODE1, {})));
process.exit(0);
