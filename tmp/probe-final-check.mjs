/**
 * 收尾验证：
 *  ① **失败源不再产生 unhandledRejection**（修的是 `hub.run` 里 `void out.finally(...)` 派生的拒绝）；
 *  ② **聚合搜索（SSE）一定能收尾**（`scan`/`end` 必发 —— 修前若 `onEvent` 抛错，`ch.end()` 永不执行 ⇒ 流挂死）。
 */
const B = process.env.BASE ?? 'http://127.0.0.1:3399';

const post = async (path, b, ms = 120000) => {
  const r = await fetch(B + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(ms),
  });
  return { s: r.status, t: await r.text() };
};

const up = await fetch(B + '/api/engines').then((r) => r.status).catch(() => 0);
console.log('实例', up === 200 ? 'UP ✓' : 'DOWN');
if (up !== 200) process.exit(1);

// ① 多条单源调用（含已知会失败的源）
const ids = ['https___alhs.xyz_', 'https___dadiapi.com_feifei2_', 'https___higequ.com'];
for (const id of ids) {
  try {
    const r = await post('/api/run', { sourceId: id, action: 'search', keyword: '测试', page: 1 }, 60000);
    let note = '';
    try {
      const j = JSON.parse(r.t);
      note = j.error ? 'err=' + String(j.error).slice(0, 46) : 'items=' + (j.items || []).length;
    } catch {
      note = '(非 JSON)';
    }
    console.log(`  ${id.slice(0, 28).padEnd(30)} → HTTP ${r.s} ${note}`);
  } catch (e) {
    console.log(`  ${id.slice(0, 28).padEnd(30)} → 异常 ${String(e?.message ?? e).slice(0, 46)}`);
  }
}

// ② 聚合搜索 SSE：事件类型统计 + 是否收尾
const res = await fetch(B + '/api/aggregate/search', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ keyword: '斗罗', limit: 6, concurrency: 3 }),
  signal: AbortSignal.timeout(120000),
});
const txt = await res.text();
const events = txt.split('\n\n').filter(Boolean).map((l) => l.replace(/^data: /, ''));
const types = {};
for (const e of events) {
  try {
    const j = JSON.parse(e);
    types[j.type] = (types[j.type] || 0) + 1;
  } catch {
    /* 忽略非 JSON 行 */
  }
}
console.log('  SSE 事件统计:', JSON.stringify(types));
console.log('  含 scan 收尾事件:', txt.includes('"type":"scan"') ? '✅' : '❌（流未收尾）');
