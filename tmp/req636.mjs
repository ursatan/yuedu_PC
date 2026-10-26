const id = process.argv[2] ?? 'https___www.baozimh.com';
const kw = process.argv[3] ?? '我的';
const t0 = Date.now();
const r = await fetch('http://127.0.0.1:3818/api/run', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sourceId: id, action: 'search', keyword: kw }),
});
const j = await r.json();
console.log(JSON.stringify({ http: r.status, ms: Date.now() - t0, items: (j.items || []).length, error: j.error, input: String(j.detail?.input ?? '').slice(0, 90) }));
