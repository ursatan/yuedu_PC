// 从用户源覆盖层 data/imported-sources.json 提取源定义（定位 18AV / 秀人集v26）
import fs from 'node:fs';

const FILE = 'data/imported-sources.json';
const doc = JSON.parse(fs.readFileSync(FILE, 'utf8'));
console.log('顶层键:', Object.keys(doc));
const arr = doc.sources ?? [];
console.log('源总数:', arr.length);

const byKind = {};
for (const s of arr) byKind[s.kind] = (byKind[s.kind] ?? 0) + 1;
console.log('按 kind:', byKind);

const rss = arr.filter((s) => s.kind === 'rss');
console.log('\n=== RSS 源 name / id ===');
for (const s of rss) console.log(`${s.name}  |  ${s.id}`);

const want = process.argv.slice(2);
for (const w of want) {
  const hit = arr.find((s) => (s.name ?? '').includes(w) || (s.id ?? '').includes(w));
  if (!hit) { console.log(`\n未找到: ${w}`); continue; }
  console.log(`\n=== 命中 ${w}: ${hit.name} (${hit.kind}) ===`);
  console.log('raw 字段:', Object.keys(hit.raw ?? {}).join(', '));
  const out = `tmp/src-${w.replace(/[^\w]/g, '_')}.json`;
  fs.writeFileSync(out, JSON.stringify(hit.raw, null, 2));
  console.log('已写出:', out);
}
