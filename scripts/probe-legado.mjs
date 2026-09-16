/**
 * Legado 源批量探测：search('我的') → 取首个结果 → detail(JSON payload)
 * 输出错误码分布 + 失败样本（供逐批修规则）。只读不改任何源。
 */
const CONCURRENCY = 8;
const KEYWORD = '我的';

async function run(sourceId, action, body = {}) {
  const r = await fetch('http://127.0.0.1:3000/api/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId, action, ...body }),
    signal: AbortSignal.timeout(25000),
  });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(String(j.error ?? r.status));
  return j;
}

function errCode(msg) {
  // "SELECTOR_MISS@parse: ..." → SELECTOR_MISS@parse
  const m = String(msg).match(/^([A-Z_]+@[a-z]+)/);
  return m ? m[1] : String(msg).slice(0, 40);
}

async function main() {
  const j = await (await fetch('http://127.0.0.1:3000/api/sources')).json();
  const sources = j.sources.filter((s) => s.kind === 'legado' && s.state.enabled && s.state.searchEnabled);
  console.log(`探测 ${sources.length} 个启用书源（并发 ${CONCURRENCY}，关键词「${KEYWORD}」）...`);

  const stats = { total: sources.length, searchOk: 0, searchFail: 0, detailOk: 0, detailFail: 0, noItem: 0 };
  const failByCode = new Map(); // code -> {n, samples: []}
  const failures = []; // 全量失败明细（供模式分析）
  const queue = sources.slice();

  async function worker(id) {
    while (queue.length) {
      const s = queue.shift();
      try {
        const r = await run(s.id, 'search', { keyword: KEYWORD });
        stats.searchOk++;
        const it = r.items?.[0];
        if (!it) { stats.noItem++; continue; }
        try {
          await run(s.id, 'detail', { id: JSON.stringify(it.payload ?? {}) });
          stats.detailOk++;
        } catch (e) {
          stats.detailFail++;
          const code = errCode(e.message);
          const rec = failByCode.get(code) ?? { n: 0, samples: [] };
          rec.n++;
          if (rec.samples.length < 6) rec.samples.push(`${s.name || s.id} → ${String(e.message).slice(0, 90)}`);
          failByCode.set(code, rec);
          failures.push({ id: s.id, name: s.name || s.id, action: 'detail', error: String(e.message) });
        }
      } catch (e) {
        stats.searchFail++;
        const code = errCode(e.message);
        const rec = failByCode.get('search:' + code) ?? { n: 0, samples: [] };
        rec.n++;
        if (rec.samples.length < 4) rec.samples.push(`${s.name || s.id} → ${String(e.message).slice(0, 90)}`);
        failByCode.set('search:' + code, rec);
        failures.push({ id: s.id, name: s.name || s.id, action: 'search', error: String(e.message) });
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, (_, i) => worker(i)));

  console.log('\n===== 汇总 =====');
  console.log(`搜索: 成功 ${stats.searchOk} / 失败 ${stats.searchFail} / 无结果 ${stats.noItem}`);
  console.log(`详情: 成功 ${stats.detailOk} / 失败 ${stats.detailFail}`);
  console.log('\n===== 错误分布 =====');
  for (const [code, rec] of [...failByCode.entries()].sort((a, b) => b[1].n - a[1].n)) {
    console.log(`\n[${code}] × ${rec.n}`);
    for (const s of rec.samples) console.log('  · ' + s);
  }
  const { writeFileSync } = await import('node:fs');
  writeFileSync('probe-failures.json', JSON.stringify(failures, null, 2));
  console.log(`\n失败明细已写入 probe-failures.json（${failures.length} 条）`);
}
main().catch((e) => { console.error('probe error:', e); process.exit(1); });
