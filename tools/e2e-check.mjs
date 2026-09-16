/**
 * 端到端阅读链验证：对指定源跑 search→detail→toc→content 四段（走服务端 API）。
 * 用法：node tools/e2e-check.mjs
 * 产出：data/e2e-report.json
 */
const BASE = 'http://127.0.0.1:3000';

async function run(sourceId, action, extra = {}) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId, action, ...extra }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? String(r.status));
  return j;
}

const fs = await import('node:fs');
const files = fs.readdirSync('data/sources/book-482').filter((f) => f.endsWith('.json') && !f.startsWith('_'));
const ids = [];
for (const f of files) {
  const raw = JSON.parse(fs.readFileSync('data/sources/book-482/' + f, 'utf-8'));
  const id = f.replace(/\.json$/, '');
  if (!(raw.bookSourceComment || '').includes('//error')) ids.push(id);
}
console.log('候选源:', ids.length);

const report = [];
for (const id of ids) {
  const row = { id, search: 0, chapters: 0, paragraphs: 0, title: '', sample: '' };
  try {
    const s = await run(id, 'search', { keyword: '我的', page: 1 });
    row.search = (s.items ?? []).length;
    if (!row.search) throw new Error('搜索 0 条');
    row.title = String(s.items[0].title ?? '').slice(0, 30);
    const d = await run(id, 'detail', { id: JSON.stringify(s.items[0].payload ?? {}) });
    row.chapters = (d.chapters ?? []).length;
    if (!row.chapters) throw new Error('目录 0 章');
    const c = await run(id, 'content', { id: JSON.stringify(d.chapters[0].payload ?? {}) });
    row.paragraphs = (c.paragraphs ?? []).length;
    row.sample = String(c.paragraphs?.[0] ?? '').slice(0, 40);
    if (!row.paragraphs) throw new Error('正文 0 段');
    console.log(`✅ ${id.slice(0, 44)} | 搜${row.search} 章${row.chapters} 段${row.paragraphs} | ${row.sample}`);
  } catch (e) {
    console.log(`❌ ${id.slice(0, 44)} | 搜${row.search} 章${row.chapters} 段${row.paragraphs} | ${String(e.message).slice(0, 40)}`);
  }
  report.push(row);
}
fs.writeFileSync('data/e2e-report.json', JSON.stringify(report, null, 1));
const full = report.filter((r) => r.paragraphs > 0);
console.log(`\n全链可读: ${full.length}/${ids.length}`);
