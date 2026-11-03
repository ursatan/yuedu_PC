/**
 * `#754` 启动预热本地探针：同一份 1322 章目录负载，三档首求值 / 稳态 / RSS。
 *
 *   npx tsx tmp/probe754-warm.mts
 *
 * 档位：
 *   ① host        —— 宿主 `JsoupDom`（YUEDU_DOM_WORKER=0）
 *   ② worker-cold —— DOM worker 未预热，首求值替冷启动买单
 *   ③ worker-warm —— `prewarmDomBackend()`（ping，仅装载 jsdom）后再首求值
 *
 * 只读、不启服务、不写 data/。
 */
import { createHybridJsEvaluator } from '../packages/core/src/selector/js.ts';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool.ts';
import { createVariableStore } from '../packages/core/src/store.ts';
import { blockCounters } from '../packages/core/src/diag/block-stats.ts';
import { domBackendStatus, disposeDomBackend, prewarmDomBackend } from '../packages/core/src/sandbox/dom-backend.ts';

const CHAPTERS = 1322;
const ITERS = 3;

const HTML =
  '<html><body><ol class="chapter-list">' +
  Array.from({ length: CHAPTERS }, (_, i) =>
    `<li><a href="/c/${i + 1}.html">第${i + 1}章 ${Math.random().toString(36).slice(2, 6)}</a><span class="cnt">0</span></li>`).join('') +
  '</ol></body></html>';

const CODE = [
  'var doc = org.jsoup.Jsoup.parse(String(result));',
  "var as = doc.select('.chapter-list li a');",
  'var list = [];',
  'for (var i = 0; i < as.size(); i++) {',
  '  var a = as.get(i);',
  "  list.push({ title: String(a.text()), url: String(a.attr('href')) });",
  '}',
  'result = list;',
].join('\n');

function counters(): Record<string, { n: number; totalMs: number; maxMs: number }> {
  const out: Record<string, { n: number; totalMs: number; maxMs: number }> = {};
  for (const b of blockCounters()) out[b.kind] = { n: b.n, totalMs: b.totalMs, maxMs: b.maxMs };
  return out;
}
function delta(a: Record<string, { n: number; totalMs: number; maxMs: number }>, b: Record<string, { n: number; totalMs: number; maxMs: number }>) {
  const out: Record<string, string> = {};
  for (const k of Object.keys(a)) {
    const d = a[k]!;
    const p = b[k] ?? { n: 0, totalMs: 0, maxMs: 0 };
    if (d.n - p.n > 0) out[k] = `${d.n - p.n}/${(d.totalMs - p.totalMs).toFixed(1)}ms/max${(d.maxMs - p.maxMs).toFixed(1)}`;
  }
  return out;
}
const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);

async function measure(label: string): Promise<void> {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 30_000 });
  const ev = createHybridJsEvaluator({
    variables: createVariableStore(),
    pool,
    http: async () => ({ status: 200, headers: {}, body: '' }),
  }) as (code: string, bindings: Record<string, unknown>) => unknown | Promise<unknown>;

  const rss0 = rssMb();
  const c0 = counters();
  const t0 = Date.now();
  await Promise.resolve(ev(CODE, { result: HTML }));
  const first = Date.now() - t0;
  const afterFirst = counters();

  const steady: number[] = [];
  for (let i = 0; i < ITERS; i += 1) {
    const s0 = Date.now();
    await Promise.resolve(ev(CODE, { result: HTML }));
    steady.push(Date.now() - s0);
  }
  const rss1 = rssMb();
  console.log(
    `${label} first=${first}ms steady=${steady.join('/')}ms rss=${rss0}→${rss1}MB ` +
      `workers=${domBackendStatus().active} ` +
      `blocks(first)=${JSON.stringify(delta(afterFirst, c0))}`,
  );
  await (pool as unknown as { dispose?: () => Promise<void> }).dispose?.();
  await disposeDomBackend();
}

process.env['YUEDU_DOM_WORKER'] = '0';
await measure('host');
await disposeDomBackend();

process.env['YUEDU_DOM_WORKER'] = '1';
delete process.env['YUEDU_DOM_WARMUP'];
await measure('worker-cold');

process.env['YUEDU_DOM_WARMUP'] = '1';
const t0 = Date.now();
const w = await prewarmDomBackend();
console.log(`prewarm=${JSON.stringify(w)} · ${Date.now() - t0}ms · rss=${rssMb()}MB`);
await measure('worker-warm');
process.exit(0);
