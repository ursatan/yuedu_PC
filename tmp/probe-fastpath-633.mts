/**
 * `#633` 可行性微基准：**同一条 chapterUrl 脚本**在三条路径上的单次成本。
 *  ① L1 宿主求值（现状：每次 `new Function` 编译）
 *  ② L1 + 编译缓存（候选 fastpath 实现方式）
 *  ③ worker 池求值（现状真链路）
 *
 * 用法：`npx tsx tmp/probe-fastpath-633.mts`
 */
import { createJsEvaluator, createWorkerSandboxPool } from '../packages/core/src/index';

const CODE = `var cid='1784902${''}';var cmd5='9d0c1e${''}';
'data:;base64,'+java.base64Encode(cid+'/'+cmd5)+',{"type":"qm"}';`;

/** 1322 个不同 code（模拟真链路：每章占位符不同） */
const CODES = Array.from({ length: 200 }, (_, i) => CODE.replace('1784902', `1784${900 + i}`));

function bench(name: string, fn: (code: string) => unknown, n = 2000): void {
  for (const c of CODES) fn(c); // 预热
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn(CODES[i % CODES.length]);
  const ms = performance.now() - t0;
  console.log(`${name.padEnd(22)} ${(ms / n).toFixed(3)} ms/次  （${n} 次共 ${ms.toFixed(0)}ms）`);
}

const l1 = createJsEvaluator({});
bench('① L1（每次编译）', (c) => l1(c, {}));

// ② 编译缓存：同一份 code 只 `new Function` 一次
const compileCache = new Map<string, (java: unknown) => unknown>();
const javaStub = { base64Encode: (s: string) => Buffer.from(s, 'utf8').toString('base64') };
bench('② L1+编译缓存', (c) => {
  let f = compileCache.get(c);
  if (!f) {
    f = new Function('java', `return (function(){ ${c} })()`) as (j: unknown) => unknown;
    compileCache.set(c, f);
  }
  return f(javaStub);
});

const pool = createWorkerSandboxPool({ size: 4, defaultTimeoutMs: 20_000 });
let rss = 0;
await (async () => {
  // ③ worker：conc=4 滚动（真链路形态）
  const CONS = 4;
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const i = cursor++;
      if (i >= 2000) return;
      await pool.eval(CODES[i % CODES.length], {});
    }
  };
  const t0 = performance.now();
  await Promise.all(Array.from({ length: CONS }, worker));
  const ms = performance.now() - t0;
  console.log(`${'③ worker(conc=4)'.padEnd(22)} ${(ms / 2000).toFixed(3)} ms/次  （2000 次共 ${ms.toFixed(0)}ms）`);
  void rss;
})();
await pool.dispose?.();
