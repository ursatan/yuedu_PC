import fs from 'node:fs';
const j = JSON.parse(fs.readFileSync('data/imported-sources.json', 'utf8'));
const arr = Array.isArray(j) ? j : (j.sources ?? Object.values(j));
const kws = process.argv.slice(2);
let hit = 0;
for (const r of arr) {
  const raw = r.raw ?? {};
  const name = String(raw.bookSourceName ?? r.name ?? '');
  const url = String(raw.bookSourceUrl ?? '');
  if (!kws.some((k) => name.includes(k) || url.includes(k))) continue;
  hit++;
  console.log(`id=${r.id}\n    name=${name}\n    url=${url}\n    type=${raw.bookSourceType}  group=${raw.bookSourceGroup ?? ''}`);
}
console.log(`--- 命中 ${hit} / ${arr.length}`);
