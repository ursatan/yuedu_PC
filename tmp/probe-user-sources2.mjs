/**
 * 红牛资源（502）与 🔊潇社音乐（目录 0）深挖。
 */
const B = process.env.BASE ?? 'http://127.0.0.1:3399';
const post = async (b, ms = 90000) => {
  const r = await fetch(`${B}/api/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b), signal: AbortSignal.timeout(ms),
  });
  return r.json();
};
const all = (await (await fetch(`${B}/api/sources`)).json()).sources;

console.log('=== ① 红牛资源：多条线路 + 前几集 ===');
{
  const s = all.find((x) => (x.name ?? '').includes('红牛资源'));
  const sr = await post({ sourceId: s.id, action: 'search', keyword: '斗罗', page: 1 });
  const it = (sr.items ?? [])[0];
  const d = await post({ sourceId: s.id, action: 'detail', id: JSON.stringify(it.payload) });
  const chs = d.chapters ?? [];
  const lines = {};
  for (const c of chs) {
    const f = String((c.payload ?? {}).from ?? '默认');
    lines[f] = (lines[f] ?? 0) + 1;
  }
  console.log('  线路分布:', JSON.stringify(lines));
  for (const i of [0, 1, 2]) {
    const ch = chs[i];
    if (!ch) continue;
    const p = ch.payload ?? {};
    const r = await post({ sourceId: s.id, action: 'play', id: JSON.stringify(ch.payload), extra: { playRaw: String(p.raw ?? ''), from: String(p.from ?? '') } });
    let upstreamNote = '';
    if (r.url) {
      try {
        const pr = await fetch(`${B}/api/proxy?u=${encodeURIComponent(r.url)}&sid=${encodeURIComponent(s.id)}`, { signal: AbortSignal.timeout(30000) });
        const body = await pr.text();
        upstreamNote = `| 经代理 HTTP ${pr.status} body=${body.slice(0, 90)}`;
      } catch (e) {
        upstreamNote = `| 经代理失败 ${String(e?.message ?? e).slice(0, 50)}`;
      }
    }
    console.log(`  [${i}] ${String(ch.title).slice(0, 16)} (${String(p.from ?? '')}) → ${String(r.url ?? '❌' + r.error).slice(0, 80)} ${upstreamNote}`);
  }
}

console.log('\n=== ② 🔊潇社音乐：目录为什么是 0 ===');
{
  const s = all.find((x) => (x.name ?? '').includes('潇社音乐'));
  const sr = await post({ sourceId: s.id, action: 'search', keyword: '', page: 1 });
  const it = (sr.items ?? [])[0];
  console.log('  搜索条目:', it ? String(it.title).slice(0, 20) : '无');
  if (it) {
    const d = await post({ sourceId: s.id, action: 'detail', id: JSON.stringify(it.payload) });
    console.log('  detail:', JSON.stringify({ kind: d.kind, title: String(d.title ?? '').slice(0, 20), chapters: (d.chapters ?? []).length, err: d.error ? String(d.error).slice(0, 90) : '' }));
    const raw = d.raw;
    const txt = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
    console.log('  raw 长度:', txt.length, '| 前 300:', txt.slice(0, 300).replace(/\s+/g, ' '));
  }
}
