import http from 'node:http';
function get(path) {
  return new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port: 3811, path, method: 'GET' }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => { try { resolve(JSON.parse(t)); } catch { resolve({ __raw: t.slice(0, 300) }); } });
    });
    r.on('error', (e) => resolve({ __err: String(e.message) }));
    r.end();
  });
}
const r = await get('/api/sources?page=1&pageSize=1000');
const srcs = r?.sources ?? r?.items ?? [];
const want = ['全版本汇总', '源仓库', 'XH发布页', 'XH发布'];
for (const s of srcs) {
  const n = String(s.name ?? '');
  if (want.some((w) => n.includes(w))) {
    console.log('=== id=' + s.id, '| name=' + n, '| kind=' + s.kind);
    console.log(JSON.stringify(s).slice(0, 1200));
    console.log('');
  }
}
