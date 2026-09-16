/**
 * #71 复现：「字面URL + @js: + ,{options}」混合形态 —— 抓真实中间值（不猜）。
 * 用法：node tmp/repro-71.mjs [源id]
 */
const BASE = 'http://127.0.0.1:3000';
const SID = process.argv[2] ?? 'https___api-cdn.kaimanhua.com_';
const KW = process.env.KW ?? '斗破';

async function run(sid, action, extra = {}) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: sid, action, ...extra }),
    signal: AbortSignal.timeout(120_000),
  });
  return r.json();
}

console.log(`=== ${SID} search("${KW}") ===`);
const s = await run(SID, 'search', { keyword: KW });
const items = s.items ?? [];
console.log(`items=${items.length} hint=${String(s.hint ?? '').slice(0, 100)} error=${String(s.error ?? '').slice(0, 100)}`);
for (const it of items.slice(0, 2)) {
  console.log('  title  =', JSON.stringify(it.title));
  console.log('  payload=', JSON.stringify(it.payload).slice(0, 400));
}
const first = items[0];
if (!first) {
  console.log('（没有搜索结果，无法继续 detail）');
  process.exit(0);
}

console.log('\n=== detail ===');
const d = await run(SID, 'detail', { id: JSON.stringify(first.payload ?? {}) });
console.log('title  =', String(d.title ?? '').slice(0, 200));
console.log('author =', String(d.author ?? '').slice(0, 120));
console.log('cover  =', String(d.cover ?? '').slice(0, 160));
const chs = d.chapters ?? [];
console.log('chapters =', chs.length);
for (const c of chs.slice(0, 2)) {
  console.log('   ', JSON.stringify(c.title).slice(0, 60), '| payload=', JSON.stringify(c.payload).slice(0, 200));
}
console.log('hint =', String(d.hint ?? '').slice(0, 120), '| error =', String(d.error ?? '').slice(0, 120));

// 逐章取正文，看第一页是否真能拿到图片
if (chs[0]) {
  console.log('\n=== content(第 1 章) ===');
  const c = await run(SID, 'content', { id: JSON.stringify(chs[0].payload ?? {}) });
  const ps = c.paragraphs ?? [];
  console.log('paragraphs =', ps.length, '| imageStyle =', c.imageStyle, '| imageDecode =', c.imageDecode);
  for (const p of ps.slice(0, 3)) console.log('   ', String(p).slice(0, 140));
  console.log('media =', JSON.stringify(c.media ?? null).slice(0, 160));
}
