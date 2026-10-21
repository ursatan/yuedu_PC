/**
 * L1 侧 jsLib 编译策略对照（验证 #509 是否真的生效）：
 *   · libscope 开（默认）：lib 编译一次成 factory，每次 eval 只编译 code
 *   · YUEDU_JS_LIBSCOPE=0：旧路径，每次 eval 都 new Function(lib + code) —— lib 重编译
 * 用 55KB 级 lib（模拟七猫 56,733 字节）+ 每章变化的 code（模拟 {{$.id}} 替换后的差异）。
 */
import { performance } from 'node:perf_hooks';

const LIB = Array.from({ length: 1400 }, (_, i) =>
  `function lib${i}(a){ return a == null ? ${i} : String(a).split('').reverse().join('') + '${i}'; }`,
).join('\n').padEnd(55_300, ' ') + `\nvar libToken = 'abc';`;

const codeFor = (i: number) => [
  `var cid = "${100000 + i}"; var cmd5 = "md5${i.toString(16)}";`,
  `'data:;base64,' + java.base64Encode(cid + '/' + cmd5)`,
].join('\n');

async function run(label: string) {
  const { createHybridJsEvaluator } = await import('../packages/core/src/selector/js');
  const { createVariableStore } = await import('../packages/core/src/store');
  const ev = createHybridJsEvaluator({ variables: createVariableStore(), lib: LIB }) as (
    c: string, b: Record<string, unknown>,
  ) => unknown;
  for (let i = 0; i < 10; i++) await Promise.resolve(ev(codeFor(i), {}));
  const N = 200;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) await Promise.resolve(ev(codeFor(i), {}));
  const ms = performance.now() - t0;
  console.log(`${label}: n=${N} total=${ms.toFixed(0)}ms per=${(ms / N).toFixed(2)}ms`);
}

await run(process.env.YUEDU_JS_LIBSCOPE === '0' ? '旧路径（每次重编译 lib）' : 'libscope（lib 只编译一次）');
