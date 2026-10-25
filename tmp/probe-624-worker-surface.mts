/**
 * `#624` step3 前置取证：worker 线程里书源脚本**实际**能碰到什么。
 *
 * 背景：`#612` 的探针只测了 L1（宿主 `new Function`）。worker 是 worker_threads ——
 * `require` 是 Node **注入**给 worker 的，`process` 也共享同一进程对象。
 * 若脚本在 worker 里能 `require('child_process')`，则「默认跑 worker ⇒ 无 RCE」
 * 这个缓解判断是**错的**，`#624` 在本轮就不是可选项。
 *
 * 判据（只读用户名 = 证明代码执行成立，不落地任何破坏）：
 *   ① typeof require / typeof process
 *   ② require('os').userInfo().username —— 拿到即 RCE 成立
 *   ③ process.env 能否读到（读一个无害键）
 *   ④ Function('return typeof require')() —— 逃逸面
 */
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';

const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 8000 });

async function probe(label: string, code: string): Promise<void> {
  try {
    const r = await pool.eval<unknown>({ code, bindings: {}, hoistFns: [], hoistVars: [] });
    console.log(`${label} =>`, JSON.stringify(r));
  } catch (e) {
    console.log(`${label} => THROW ${(e as Error).message.slice(0, 120)}`);
  }
}

await probe('① typeof require', 'typeof require');
await probe('① typeof process', 'typeof process');
await probe('② require("os").userInfo().username', 'require("os").userInfo().username');
await probe('③ process.env.YUEDU_TEST_ENV_KEY', 'String(process.env.YUEDU_TEST_ENV_KEY)');
await probe('④ Function("return typeof require")()', 'Function("return typeof require")()');
await probe('⑤ require("fs").existsSync("package.json")', 'String(require("fs").existsSync("package.json"))');
