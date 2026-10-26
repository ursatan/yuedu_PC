const ids = process.argv.slice(2);
for (const id of ids) {
  const t0 = Date.now();
  const r = await fetch('http://127.0.0.1:3818/api/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: id, action: 'search', keyword: '我的' }),
  });
  const j = await r.json().catch(() => ({}));
  const err = String(j.error ?? '');
  console.log(
    id.replace('https___', '').padEnd(24),
    'HTTP' + r.status,
    (Date.now() - t0 + 'ms').padEnd(8),
    'items=' + (j.items || []).length,
    err ? '| ' + err.slice(0, 150) : '',
  );
}
