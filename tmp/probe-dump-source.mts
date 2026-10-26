import fs from 'node:fs';
const id = process.argv[2]!;
const fields = process.argv.slice(3);
const files = fs.readdirSync('data').filter((f) => /^imported-sources/.test(f) && !f.endsWith('.bak'));
let found: any = null;
for (const f of files) {
  const j = JSON.parse(fs.readFileSync('data/' + f, 'utf8'));
  const list = Array.isArray(j.sources) ? j.sources : Object.values(j.sources ?? {});
  for (const s of list as any[]) if (s && s.id === id) found = s;
}
if (!found) { console.log('未找到', id); process.exit(1); }
console.log('id =', found.id, '| name =', found.name);
const raw = found.raw ?? found;
for (const k of fields.length ? fields : Object.keys(raw)) {
  const v = raw[k];
  if (v === undefined) continue;
  console.log(`=== ${k} ===`);
  console.log(typeof v === 'string' ? v.slice(0, 1600) : JSON.stringify(v, null, 1).slice(0, 1600));
}
