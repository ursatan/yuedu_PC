import http from 'node:http';
function get(path) {
  return new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port: 3811, path, method: 'GET' }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => { try { resolve(JSON.parse(t)); } catch { resolve({ __raw: t.slice(0, 400) }); } });
    });
    r.on('error', (e) => resolve({ __err: String(e.message) }));
    r.end();
  });
}
const ids = ['https___legado.erchuang.online_', 'http___yckceo.vip', 'https___qyyuapi.com', 'https___dimtown.com_', 'https___www.tingyou.fm_'];
for (const id of ids) {
  const r = await get('/api/sources/' + encodeURIComponent(id));
  const raw = r?.raw ?? r?.source?.raw ?? null;
  console.log('=== ' + id);
  if (!raw) { console.log('   keys=' + Object.keys(r ?? {}).join(',') + '  ' + JSON.stringify(r).slice(0, 400)); continue; }
  for (const k of ['sourceUrl', 'sourceName', 'singleUrl', 'sortUrl', 'ruleArticles', 'ruleContent', 'ruleDescription', 'ruleLink', 'ruleTitle', 'sourceComment']) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    console.log('   ' + k + ' = ' + String(v).slice(0, 220).replace(/\n/g, '\\n'));
  }
}
