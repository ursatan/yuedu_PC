const BASE = (process.env.BASE ?? 'http://127.0.0.1:3411') + '/api';
const [, , id, chapterUrl] = process.argv;
const r = await fetch(`${BASE}/run`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sourceId: id, action: 'content', id: chapterUrl }),
  signal: AbortSignal.timeout(180_000),
});
const j = await r.json().catch(() => ({}));
console.log(JSON.stringify({ status: r.status, ...j }, null, 1).slice(0, 2200));
