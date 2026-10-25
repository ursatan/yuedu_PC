import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';

function mk(lib = '') {
  const vars = createVariableStore();
  const pool = createWorkerSandboxPool({ size: 1 });
  return createHybridJsEvaluator({ variables: vars, pool, lib }) as (c: string, b: Record<string, unknown>) => unknown | Promise<unknown>;
}
async function probe(label: string, fn: () => Promise<unknown> | unknown) {
  try { console.log(label, '=>', JSON.stringify(await fn())); }
  catch (e) { console.log(label, '=> THROW', (e as Error).message.slice(0, 140)); }
}

// ① 冒烟：worker 能起来（模板没被反引号截断的最直接证据）
await probe('① 1+1', () => mk()('1+1', {}));
// ② vm 隔离面
const ev = mk();
await probe('② typeof require', () => ev('typeof require', {}));
await probe('② typeof process', () => ev('typeof process', {}));
await probe('② typeof Buffer', () => ev('typeof Buffer', {}));
await probe('② require("os").userInfo().username', () => ev('require("os").userInfo().username', {}));
await probe('② Function("return typeof require")()', () => ev('Function("return typeof require")()', {}));
// ③ chain：lib 声明不进全局 + this.* + Map 双语义
const ev2 = mk('function libFn(x){ return "L:" + x; }\nfunction Map(e){ return { tag: "LIBMAP" }; }');
await probe('③ lib 声明后 typeof MapIsLib', () => ev2('typeof MapIsLib', {})); // 未定义（不在全局）
await probe('③ this.libFn()', () => ev2('this.libFn("x")', {}));
await probe('③ new Map 原生', () => ev2('(new Map([["a",1]])).get("a")', {}));
await probe('③ Map(x) 源库版', () => ev2('Map("S").tag', {}));
await probe('④ java 桩活着', () => ev2('java.md5Encode("abc")', {}));
await probe('⑤ fetch/URL 注入了', () => ev2('[typeof fetch, typeof URL, URL("http://a/b").host].join(",")', {}));
