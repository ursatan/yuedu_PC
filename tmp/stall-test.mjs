/**
 * 事件循环阻塞测试（Phase 0.1 的真实验收指标）。
 *
 * 做法：并发发起 N 个「exploreUrl 里含 java.ajax」的源的 home 请求，
 * 同时用廉价端点 /api/engines 每 150ms 探一次，记录**最大延迟**。
 *  · 若事件循环被 execFileSync 阻塞 → 探测延迟会出现秒级尖峰；
 *  · 若 HTTP 脚本已进 worker（Atomics.wait 只阻塞 worker 线程）→ 探测延迟应保持在毫秒级。
 *
 * 用法：node tmp/stall-test.mjs [并发数] [持续秒数]
 */
const BASE = 'http://127.0.0.1:3000';
const CONC = Number(process.argv[2] ?? 8);
const DURATION = Number(process.argv[3] ?? 25);

/** exploreUrl 里含 java.ajax 的候选源（取自语料扫描） */
const CANDIDATES = [
  'https___51acgs.com', 'https___api-bc.zonghengxiaoshuo.com', 'https___api.asmr-200.com',
  'https___app.cddaoyue.cn', 'https___jmcomicui.net', 'https___www.xheiyan.org',
];

async function probeOnce() {
  const t = Date.now();
  try {
    await fetch(`${BASE}/api/engines`, { signal: AbortSignal.timeout(5000) });
  } catch { /* 超时也算延迟 */ }
  return Date.now() - t;
}

const sources = (await (await fetch(`${BASE}/api/sources?kind=legado`)).json()).sources
  .filter((s) => s.state.enabled && s.state.enableExplore !== false);

// 对照模式：plain = 只用 exploreUrl 里**不含 java.ajax** 的源（判断阻塞是否来自 java.ajax）
const MODE = process.env.STALL_MODE ?? 'ajax';
let targets;
if (MODE === 'plain') {
  const { readFileSync, readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const safeId = (s) => String(s).replace(/[^A-Za-z0-9_.-]/g, '_');
  const noAjax = new Set();
  for (const f of readdirSync('apps/desktop/book-482')) {
    if (!f.endsWith('.json')) continue;
    try {
      const d = JSON.parse(readFileSync(join('apps/desktop/book-482', f), 'utf-8'));
      if (!d.bookSourceUrl) continue;
      const blob = String(d.exploreUrl ?? '');
      if (blob && !/java\.(ajax|ajaxAll|post|get|connect|head|getStrResponse)\s*\(/.test(blob)) {
        noAjax.add(safeId(d.bookSourceUrl));
      }
    } catch { /* skip */ }
  }
  targets = sources.filter((s) => noAjax.has(s.id)).slice(0, CONC).map((s) => s.id);
  console.log(`[对照模式 plain] 目标 ${targets.length} 个「exploreUrl 不含 java.ajax」的源`);
} else {
  const pool = [
    ...CANDIDATES.filter((id) => sources.some((s) => s.id === id)),
    ...sources.map((s) => s.id),
  ];
  targets = pool.slice(0, CONC);
}

console.log(`并发 ${CONC} 个 java.ajax 类源的 home 请求，同时探测事件循环延迟（${DURATION}s）…`);

const latencies = [];
let stop = false;
const ticker = (async () => {
  const end = Date.now() + DURATION * 1000;
  while (!stop && Date.now() < end) {
    latencies.push(await probeOnce());
    await new Promise((r) => setTimeout(r, 150));
  }
})();

const started = Date.now();
const runs = targets.map((id) =>
  fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: id, action: 'home' }),
    signal: AbortSignal.timeout(60_000),
  }).then(() => 'ok').catch((e) => String(e?.name ?? e)),
);
const results = await Promise.all(runs);
stop = true;
await ticker;

latencies.sort((a, b) => a - b);
const p = (q) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))] ?? 0;
console.log(`\n请求耗时 ${((Date.now() - started) / 1000).toFixed(1)}s，结果：${results.join(', ')}`);
console.log(`事件循环探测 ${latencies.length} 次：`);
console.log(`  中位 ${p(0.5)}ms   p90 ${p(0.9)}ms   p99 ${p(0.99)}ms   最大 ${latencies[latencies.length - 1]}ms`);
console.log(latencies[latencies.length - 1] > 1500
  ? '  ⚠️ 出现秒级尖峰 → 事件循环仍被阻塞（HTTP 脚本还在 L1）'
  : '  ✅ 无秒级尖峰 → 事件循环未被阻塞（HTTP 脚本已进 worker）');
