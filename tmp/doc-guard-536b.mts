/**
 * `#536b` 实验：七猫 document 守卫「可达性判定」的前后对照。
 *  ① 路由：真七猫 lib + 引用真实数据函数（qmRMd5）的 code ⇒ 旧守卫 L1 / 新守卫 worker
 *  ② 主线程响应性：同一脚本里做 300ms 忙等 —— L1 期间事件循环全停；worker 不阻塞
 *     （不用 HTTP：沙箱里 L1 的 java.ajax 走 execFileSync curl，会 30s 超时，属环境假象）
 */
import { readFileSync } from 'node:fs';
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';
import { blockSamples, resetBlocks } from '../packages/core/src/diag/block-stats';

const src = JSON.parse(readFileSync('data/sources/book-482/https___api-bc.wtzw.com_____API.json', 'utf-8'));
const s = Array.isArray(src) ? src[0] : src;
const LIB = String(s.jsLib ?? '');

const code = [
  'var d = qmRMd5("abc123");', // 真实 lib 函数（数据路径）；不引用 paint
  'String(d).length + ":" + (typeof qmRMd5)',
].join('\n');

async function routeOf(mode: string): Promise<void> {
  process.env.YUEDU_DOC_REACH = mode === 'old' ? '0' : '1';
  const pool = createWorkerSandboxPool({ size: 1 });
  const ev = createHybridJsEvaluator({ variables: createVariableStore(), lib: LIB, pool }) as (
    c: string,
    b: Record<string, unknown>,
  ) => unknown;
  resetBlocks();
  let out = '';
  try {
    out = String(await Promise.resolve(ev(code, { __yueduRuleContent: '<html><body>cat</body></html>' })));
  } catch (e) {
    out = 'ERR: ' + (e as Error).message.slice(0, 70);
  }
  const l1 = blockSamples().filter((x) => x.kind === 'l1-eval').length;
  console.log(`  ${mode === 'old' ? '旧守卫(REACH=0)' : '新守卫(可达性)'}: 结果=${out.slice(0, 40)} | l1-eval 采样=${l1} ⇒ ${l1 ? 'L1' : 'worker'}`);
}

async function responsiveness(mode: string): Promise<void> {
  process.env.YUEDU_DOC_REACH = mode === 'old' ? '0' : '1';
  const pool = createWorkerSandboxPool({ size: 1 });
  const ev = createHybridJsEvaluator({ variables: createVariableStore(), lib: LIB, pool }) as (
    c: string,
    b: Record<string, unknown>,
  ) => unknown;
  const content = { __yueduRuleContent: '<html><body>cat</body></html>' };
  // 预热（把 worker 冷启动排除在测量外）
  for (let i = 0; i < 3; i++) {
    try { await Promise.resolve(ev('qmRMd5("warm")', content)); } catch { /* ignore */ }
  }
  const burn = [
    'var d = qmRMd5("abc123");',
    'var t = Date.now();',
    'while (Date.now() - t < 300) {}', // 300ms 忙等（模拟 CPU 密集求值/同步等待）
    'String(d).length',
  ].join('\n');
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; }, 20);
  const t0 = Date.now();
  let out = '';
  try {
    out = String(await Promise.resolve(ev(burn, content)));
  } catch (e) {
    out = 'ERR: ' + (e as Error).message.slice(0, 40);
  }
  const wall = Date.now() - t0;
  clearInterval(timer);
  console.log(
    `  ${mode === 'old' ? '旧守卫(REACH=0 → L1)' : '新守卫(可达性 → worker)'}: 墙钟 ${wall}ms · 期间事件循环 tick=${ticks}（20ms 一次，越少=主线程被堵越久）· 结果=${out.slice(0, 12)}`,
  );
}

console.log('① 路由对照（真七猫 lib + qmRMd5）');
await routeOf('old');
await routeOf('new');
console.log('\n② 主线程响应性（脚本内 300ms 忙等）');
await responsiveness('old');
await responsiveness('new');
