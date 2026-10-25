import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
const pool = createWorkerSandboxPool({ size: 1 });
const NATIVES = { __yueduNativeNames: ['Map', 'Set', 'Proxy', 'Array', 'Object', 'JSON', 'Promise', 'Symbol'] };
async function p(label: string, opts: Record<string, unknown>) {
  try { console.log(label, '=>', JSON.stringify(await pool.eval(opts as never))); }
  catch (e) { console.log(label, '=> THROW', (e as Error).message.slice(0, 130)); }
}
const LIB = 'function libFn(x){ return "L:" + x; }\nfunction Map(e){ return { tag: "LIBMAP", e: e }; }';
const CHAIN = { lib: LIB, libFns: ['libFn', 'Map'], chain: true, vm: true, bindings: { ...NATIVES }, hoistFns: [], hoistVars: [] };
// chain + vm 全开
await p('① this.libFn()', { ...CHAIN, code: 'this.libFn("x")' });
await p('② Map("S").tag 源库版', { ...CHAIN, code: 'Map("S").tag' });
await p('③ new Map 原生', { ...CHAIN, code: '(new Map([["a",1]])).get("a")' });
await p('④ libFn 裸调用', { ...CHAIN, code: 'libFn("y")' });
// legacy（lib 拼在 code 前，与宿主旧行为一致）
await p('⑤ legacy this.libFn()', { code: LIB + '\nthis.libFn("z")', bindings: { ...NATIVES }, hoistFns: ['libFn', 'Map'], hoistVars: [] });
// 隔离面
await p('⑥ typeof require', { code: 'typeof require', vm: true, bindings: { ...NATIVES }, hoistFns: [], hoistVars: [] });
await p('⑦ typeof Buffer', { code: 'typeof Buffer', vm: true, bindings: { ...NATIVES }, hoistFns: [], hoistVars: [] });
// vm 关（回退）：require 应重新可达（证明开关真的在切换 realm）
await p('⑧ vm=0 typeof require', { code: 'typeof require', bindings: { ...NATIVES }, hoistFns: [], hoistVars: [] });
