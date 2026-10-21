// `#405`~`#407` 取证：只读调 /api/run，打印摘要（不落盘、不改数据）
// 用法1: node tmp/probe-run.mjs <sourceId> <action> [keyword|filtersJson] [page]
// 用法2: node tmp/probe-run.mjs @<bodyFile.json>   ← 绕开 PowerShell 引号吞噬（推荐）
import fs from 'node:fs';

async function run(body) {
  const url = 'http://127.0.0.1:3000/api/run';
  const t0 = Date.now();
  let res, txt;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    txt = await res.text();
  } catch (e) {
    console.log('FETCH FAIL', e.message);
    return;
  }
  console.log(`POST ${body.action} ${JSON.stringify(body)}  →  HTTP ${res.status}  (${Date.now() - t0}ms)`);
  let j;
  try { j = JSON.parse(txt); } catch { console.log('非 JSON 响应:', txt.slice(0, 500)); return; }
  if (!res.ok || j.error) { console.log('ERROR:', JSON.stringify(j).slice(0, 800)); return; }
  if (Array.isArray(j.items)) {
    console.log('items =', j.items.length);
    for (const it of j.items.slice(0, 5)) {
      console.log('  -', JSON.stringify({ title: it.title, cover: it.cover, kind: it.kind, layout: it.layout, payload: it.payload }).slice(0, 340));
    }
    const noCover = j.items.filter((x) => !String(x.cover ?? '').trim()).length;
    console.log(`  无 cover 的条数 = ${noCover}/${j.items.length}`);
  }
  if (Array.isArray(j.filters)) {
    for (const f of j.filters) console.log(`filter ${f.key}: ${(f.options || []).length} 项`);
  }
  if (j.page) console.log('page =', JSON.stringify(j.page));
  if (Array.isArray(j.chapters)) console.log('chapters =', j.chapters.length, JSON.stringify(j.chapters.slice(0, 4).map((c) => ({ t: c.title, u: c.url ?? c.payload }))).slice(0, 400));
  if (j.html != null) console.log('html len =', String(j.html).length, '| head=', JSON.stringify(String(j.html).slice(0, 200)));
  if (j.title) console.log('title =', j.title);
  if (j.paragraphs) console.log('paragraphs =', j.paragraphs.length, JSON.stringify(j.paragraphs.slice(0, 3)));
  for (const k of Object.keys(j)) if (!['items', 'filters', 'page', 'chapters', 'html', 'title', 'paragraphs'].includes(k)) {
    console.log(`  ${k} =`, JSON.stringify(j[k]).slice(0, 200));
  }
}

if (process.argv[2]?.startsWith('@')) {
  await run(JSON.parse(fs.readFileSync(process.argv[2].slice(1), 'utf8')));
} else {
  const [, , sourceId, action, arg3, arg4] = process.argv;
  const body = { sourceId, action };
  if (action === 'search') body.keyword = arg3 ?? '';
  if (arg4) body.page = Number(arg4);
  if (arg3 && action !== 'search') {
    try { body.filters = JSON.parse(arg3); } catch { body.filters = { explore: arg3 }; }
  }
  await run(body);
}
