import http from 'node:http';
function post(path, obj) {
  return new Promise((resolve) => {
    const d = Buffer.from(JSON.stringify(obj), 'utf8');
    const r = http.request({ host: '127.0.0.1', port: 3811, path, method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': d.length } }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => { let b = {}; try { b = JSON.parse(t); } catch { b = { __raw: t.slice(0, 400) }; } resolve({ status: res.statusCode, body: b }); });
    });
    r.on('error', (e) => resolve({ status: 0, body: { __raw: String(e.message) } }));
    r.setTimeout(60000, () => r.destroy(new Error('timeout')));
    r.write(d); r.end();
  });
}
for (const sid of ['https___legado.erchuang.online_', 'http___yckceo.vip', 'https___qyyuapi.com']) {
  for (const act of ['home', 'detail']) {
    const r = await post('/api/run', { sourceId: sid, action: act, page: 1 });
    const b = r.body ?? {};
    const keys = Object.keys(b).join(',');
    console.log(`${sid} ${act} http=${r.status} keys=${keys}`);
    if (b.error) console.log('    error=' + String(b.error) + ' input=' + String(b.detail?.input ?? '').slice(0, 160));
    if (b.items) console.log('    items=' + b.items.length + ' first=' + JSON.stringify(b.items[0] ?? {}).slice(0, 200));
    if (b.filters) console.log('    filters=' + JSON.stringify(b.filters).slice(0, 200));
    if (b.chapters) console.log('    chapters=' + b.chapters.length);
    if (b.hint) console.log('    hint=' + String(b.hint).slice(0, 120));
  }
}
