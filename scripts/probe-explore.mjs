/**
 * 阶段 C 探针：发现页批量实测——home(explore) → detail → content 全链
 * 抽样 N 个带 exploreUrl 的源，统计可用率 + 失败聚类。
 */
const API = 'http://127.0.0.1:3000';
const N = Number(process.argv[2] ?? 20);

async function run(sourceId, action, body = {}) {
  const r = await fetch(`${API}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId, action, ...body }),
    signal: AbortSignal.timeout(15_000), // L1 JS 无硬超时——挂起源直接断开
  }).then((x) => x.json());
  return r;
}

const all = await fetch(`${API}/api/sources`).then((x) => x.json());
// 带 exploreUrl 的源：从 /api/sources 元数据拿不到 exploreUrl——直接跑 home，看是否返回 items/filters
// 抽样：跳过 demo，均匀取样
const cands = all.sources.filter((s) => s.id !== 'demo' && s.state?.enabled !== false);
const step = Math.max(1, Math.floor(cands.length / N));
const sample = cands.filter((_, i) => i % step === 0).slice(0, N);

const results = [];
for (const s of sample) {
  console.error('▶', s.name);
  const rec = { name: s.name, id: s.id, stage: 'home' };
  try {
    const home = await run(s.id, 'home', { page: 1 });
    if (home.error) { rec.fail = `home: ${String(home.error).slice(0, 60)}`; results.push(rec); continue; }
    let items = home.items ?? [];
    const filters = home.filters ?? [];
    if (!items.length && filters.length) {
      // 选第一个分类进 category
      const f = filters[0];
      const opt = f.options?.[0];
      if (!opt) { rec.fail = 'home: filters 空'; results.push(rec); continue; }
      rec.stage = 'category';
      const cat = await run(s.id, 'category', { page: 1, filters: { [f.key]: opt.value } });
      if (cat.error) { rec.fail = `category: ${String(cat.error).slice(0, 60)}`; results.push(rec); continue; }
      items = cat.items ?? [];
    }
    if (!items.length) { rec.fail = 'explore: 0 items'; results.push(rec); continue; }
    rec.items = items.length;
    // detail
    rec.stage = 'detail';
    const d = await run(s.id, 'detail', { id: JSON.stringify(items[0].payload ?? items[0].id) });
    if (d.error) { rec.fail = `detail: ${String(d.error).slice(0, 60)}`; results.push(rec); continue; }
    if (!d.chapters?.length) { rec.fail = 'detail: 0 章'; results.push(rec); continue; }
    rec.chapters = d.chapters.length;
    // content
    rec.stage = 'content';
    const c = await run(s.id, 'content', { id: JSON.stringify(d.chapters[0].payload ?? d.chapters[0]) });
    if (c.error) { rec.fail = `content: ${String(c.error).slice(0, 60)}`; results.push(rec); continue; }
    rec.media = c.media?.url ? '直链' : undefined;
    rec.paragraphs = c.paragraphs?.length ?? 0;
    if (!c.paragraphs?.length && !c.media?.url) { rec.fail = 'content: 空'; results.push(rec); continue; }
    rec.ok = true;
  } catch (e) {
    rec.fail = `EXC ${String(e).slice(0, 60)}`;
  }
  results.push(rec);
}

// 汇总
const ok = results.filter((r) => r.ok);
const fail = results.filter((r) => !r.ok);
console.log(`═══ 阶段 C：发现页全链实测（${results.length} 源）`);
console.log(`全链可用: ${ok.length} / ${results.length}`);
for (const r of ok) console.log(`  ✓ ${r.name} | ${r.items}项 ${r.chapters}章 ${r.media ? '媒体直链' : r.paragraphs + '段'}`);
console.log(`失败 ${fail.length}：`);
const clusters = new Map();
for (const r of fail) {
  const key = (r.fail ?? '').replace(/: .*/, '').replace(/\d+/, '#');
  clusters.set(key, (clusters.get(key) ?? 0) + 1);
  console.log(`  ✗ ${r.name} [${r.stage}] ${r.fail}`);
}
console.log('═══ 聚类:');
for (const [k, v] of [...clusters.entries()].sort((a, b) => b[1] - a[1])) console.log(`  [${v}] ${k}`);
