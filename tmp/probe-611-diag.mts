import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
const pool = createWorkerSandboxPool({ size: 1 });
const NATIVES = { __yueduNativeNames: ['Map', 'Set', 'Proxy', 'Array', 'Object', 'JSON'] };
async function p(label: string, opts: Record<string, unknown>) {
  try { console.log(label, '=>', JSON.stringify(await pool.eval(opts as never))); }
  catch (e) { console.log(label, '=> THROW', (e as Error).message.slice(0, 160)); }
}
const LIB = 'function libFn(x){ return "L:" + x; }';
// legacy 诊断：分步看每一步
await p('L1 typeof libFn', { code: LIB + '\n(typeof libFn)', bindings: { ...NATIVES }, hoistFns: ['libFn'], hoistVars: [] });
await p('L2 globalThis.libFn', { code: LIB + '\n(typeof globalThis.libFn)', bindings: { ...NATIVES }, hoistFns: ['libFn'], hoistVars: [] });
await p('L3 this===globalThis', { code: LIB + '\n(this === globalThis)', bindings: { ...NATIVES }, hoistFns: ['libFn'], hoistVars: [] });
await p('L4 this.libFn 直接调', { code: LIB + '\nthis.libFn("z")', bindings: { ...NATIVES }, hoistFns: ['libFn'], hoistVars: [] });
await p('L5 typeof this.libFn', { code: LIB + '\n(typeof this.libFn)', bindings: { ...NATIVES }, hoistFns: ['libFn'], hoistVars: [] });
// 不带 lib，纯 this 诊断
await p('L6 this 上有什么', { code: 'Object.keys(this).slice(0,12).join(",")', bindings: { ...NATIVES }, hoistFns: [], hoistVars: [] });
// vm+chain 诊断 new Map
const CHAIN = { lib: LIB + '\nfunction Map(e){ return { tag: "LIBMAP" }; }', libFns: ['libFn', 'Map'], chain: true, vm: true, bindings: { ...NATIVES }, hoistFns: [], hoistVars: [] };
await p('C1 new Map instanceof', { ...CHAIN, code: '(new Map([["a",1]])) instanceof Map' });
await p('C2 typeof (new Map()).get', { ...CHAIN, code: 'typeof (new Map()).get' });
await p('C3 natives 里的 Map', { ...CHAIN, code: 'typeof globalThis.__yueduNativeGlobals.Map' });
await p('C4 Map 是 shim 吗', { ...CHAIN, code: 'typeof Map' });
