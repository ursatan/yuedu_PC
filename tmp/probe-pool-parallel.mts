import { createWorkerSandboxPool } from '../packages/core/src/index';

const BUSY = 'var t=Date.now(); while(Date.now()-t<100){}; "ok"';

for (const size of [1, 4]) {
  const pool = createWorkerSandboxPool({ size, defaultTimeoutMs: 20_000 });
  // 预热：确保池已 spawn 满
  await Promise.all(Array.from({ length: size }, () => pool.eval({ code: '1+1' })));
  const t0 = performance.now();
  await Promise.all(Array.from({ length: 4 }, () => pool.eval({ code: BUSY })));
  const ms = performance.now() - t0;
  await pool.dispose?.();
  console.log(`pool size=${size} · 4 个 100ms 脚本并发 ⇒ ${ms.toFixed(0)}ms  ${ms < 200 ? '(并行)' : '(串行!)'}`);
}
process.exit(0);
