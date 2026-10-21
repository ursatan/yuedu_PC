import http from 'node:http';
function get(path) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: 3811, path, method: 'GET' }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => { try { resolve(JSON.parse(t)); } catch { resolve({ __raw: t.slice(0, 300) }); } });
    });
    req.on('error', (e) => resolve({ __err: String(e.message) }));
    req.end();
  });
}
const want = ['dimtown', 'tingyou', '听友', '次元'];
const r = await get('/api/sources?page=1&pageSize=1000');
const srcs = r?.sources ?? r?.items ?? [];
console.log('total', r?.total, 'got', srcs.length);
for (const s of srcs) {
  const blob = JSON.stringify(s);
  if (want.some((w) => blob.includes(w))) {
    console.log('---', s.id, '|', s.name, '| kind=', s.kind, '| enabled=', s.enabled);
    const raw = typeof s.raw === 'string' ? s.raw : JSON.stringify(s.raw ?? {});
    for (const k of ['sourceUrl', 'ruleArticles', 'ruleContent', 'sortUrl', 'singleUrl', 'ruleTitle', 'ruleLink']) {
      const m = raw.match(new RegExp(`"${k}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`));
      if (m) console.log('   ', k, '=', JSON.parse('"' + m[1] + '"').slice(0, 300));
    }
  }
}
