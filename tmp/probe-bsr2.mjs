const APP = 'http://127.0.0.1:3818';
const SRC = 'https___www.banshanren.com';
const post = async (p, body) => (await fetch(APP + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const sr = await post('/api/run', { sourceId: SRC, action: 'search', keyword: '剑' });
for (const b of (sr.items || []).slice(0, 3)) {
  const bookUrl = b.payload?.bookUrl ?? b.bookUrl;
  const dt = await post('/api/run', { sourceId: SRC, action: 'detail', id: bookUrl });
  const chs = dt.chapters || dt.result?.chapters || [];
  console.log(String(b.title).padEnd(10), 'chapters=', chs.length, '|', dt.error ?? '', '|', String(dt.detail?.input ?? '').slice(0, 80));
  if (chs.length) {
    const ch = chs[Math.min(3, chs.length - 1)];
    const chUrl = ch.payload?.chapterUrl ?? ch.url;
    const t0 = Date.now();
    const ct = await post('/api/run', { sourceId: SRC, action: 'content', id: chUrl });
    const paras = ct.paragraphs || [];
    console.log('   → 正文:', ct.error ?? 'ok', (Date.now() - t0) + 'ms', 'paras=', paras.length, 'chars=', paras.join('').length);
    paras.slice(0, 2).forEach((p, i) => console.log('     p' + i + ':', String(p).slice(0, 100)));
    break;
  }
}
