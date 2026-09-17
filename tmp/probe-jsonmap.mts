/**
 * 调试：worker 路径下 JSON 绑定是否挂上了 Java Map 方法（#76）。
 */
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';
import { blockSamples, resetBlocks } from '../packages/core/src/diag/block-stats';

const pool = createWorkerSandboxPool({ size: 1 });
const ev = createHybridJsEvaluator({
  variables: createVariableStore(),
  pool,
  http: async () => ({ status: 200, headers: {}, body: '' }),
}) as (code: string, bindings: Record<string, unknown>) => unknown;

const code = 'JSON.stringify({ hasGet: typeof result.get, size: (typeof result.size === "function" ? result.size() : -1), keys: Object.keys(result) })';
resetBlocks();
const out = await Promise.resolve(ev(code, { $: { a: 1, b: 2 }, result: { a: 1, b: 2 } }));
console.log('worker 内结果 =', String(out));
console.log('l1-eval 次数 =', blockSamples().filter((s) => s.kind === 'l1-eval').length);
await (pool as unknown as { destroy?: () => Promise<void> }).destroy?.();
