import fs from 'node:fs';
import path from 'node:path';
const dir = 'data/sources/book-482';
const kws = process.argv.slice(2);
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
const rows = [];
for (const f of files) {
  let o;
  try { o = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
  const name = String(o.bookSourceName ?? '');
  const url = String(o.bookSourceUrl ?? '');
  for (const k of kws) {
    if (name.includes(k) || url.includes(k)) { rows.push({ f, name, url, type: o.bookSourceType }); break; }
  }
}
for (const r of rows) console.log(`${r.f}\n    name=${r.name}\n    url=${r.url}\n    type=${r.type}`);
console.log(`--- 命中 ${rows.length} / ${files.length}`);
