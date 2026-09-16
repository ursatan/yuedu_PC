/**
 * 全量在线校验 + 失败打标（配合 markOnError 落盘）。
 * 用法：node tools/verify-all.mjs [并发数=6]
 * 产出：data/verify-summary.json（逐源结果 + 统计）
 */
const BASE = 'http://127.0.0.1:3000';
const CONC = Number(process.argv[2] ?? 6);

const list = await (await fetch(`${BASE}/api/sources?enabled=true`)).json();
const ids = list.sources.filter((s) => s.kind === 'legado').map((s) => s.id);
console.log(`待校验 legado 源: ${ids.length}，并发 ${CONC}`);

const results = [];
let idx = 0;
let done = 0;
async function worker() {
  while (idx < ids.length) {
    const id = ids[idx++];
    try {
      const r = await fetch(`${BASE}/api/sources/${encodeURIComponent(id)}/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ keyword: '我的', markOnError: true }),
      });
      const j = await r.json();
      results.push({ id, ...j });
    } catch (e) {
      results.push({ id, ok: false, message: String(e), respondTime: 0, stages: {} });
    }
    done++;
    if (done % 25 === 0) {
      const ok = results.filter((x) => x.ok).length;
      console.log(`进度 ${done}/${ids.length} · 通过 ${ok}`);
    }
  }
}
await Promise.all(Array.from({ length: CONC }, worker));

const ok = results.filter((x) => x.ok);
const fail = results.filter((x) => !x.ok);
const failByStage = {};
for (const f of fail) {
  for (const [k, v] of Object.entries(f.stages ?? {})) {
    if (v && !v.ok) failByStage[k] = (failByStage[k] ?? 0) + 1;
  }
}
const summary = {
  total: results.length,
  okCount: ok.length,
  failCount: fail.length,
  okRate: ((ok.length / results.length) * 100).toFixed(1) + '%',
  failByStage,
  avgRespondMs: Math.round(results.reduce((a, b) => a + (b.respondTime ?? 0), 0) / results.length),
  failures: fail.map((f) => ({ id: f.id, message: f.message, respondTime: f.respondTime })),
};
const fs = await import('node:fs');
fs.writeFileSync('data/verify-summary.json', JSON.stringify(summary, null, 1));
console.log(`\n完成：${summary.okCount}/${summary.total} 通过（${summary.okRate}），平均 ${summary.avgRespondMs}ms`);
console.log('失败分段统计:', JSON.stringify(summary.failByStage));
console.log('明细: data/verify-summary.json');
