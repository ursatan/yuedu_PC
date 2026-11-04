/**
 * #770 单次 detail 打点（打已起好的实例；用于负载对照）。
 * 用法：node tmp/probe770-one.mjs <base> <sourceId> <bookUrl> [n]
 */
const BASE = process.argv[2] ?? 'http://127.0.0.1:3756';
const SID = process.argv[3] ?? 'https___api-bc.wtzw.com_____API';
const BOOK = process.argv[4] ?? '';
const N = Number(process.argv[5] ?? '1');
if (!BOOK) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync('F:/yuedu_PC/tmp/probe770-w0/yuedu.db', { readOnly: true });
  const row = db.prepare('select bookUrl from books where origin=? and name like ? limit 1').get(SID, '%造化炉%');
  if (!row) throw new Error('book not found');
  process.argv[4] = row.bookUrl.includes('%00') ? row.bookUrl.split('%00')[1] : row.bookUrl;
}
const BOOK_URL = process.argv[4];

async function one(i) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/run/stream`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: SID, action: 'detail', id: BOOK_URL }),
    signal: AbortSignal.timeout(300_000),
  });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let n = 0;
  let ev = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const parts = buf.split('\n\n');
    buf = parts.pop() ?? '';
    for (const p of parts) {
      const e = /^event: (\w+)/m.exec(p)?.[1] ?? '';
      const dataLine = /^data: (.*)$/m.exec(p)?.[1];
      try { const j = JSON.parse(dataLine ?? '{}'); if (e === 'done') { n = (j.chapters ?? []).length; ev = String(j.tocError ?? ''); } } catch { /* ignore */ }
    }
  }
  console.log(`[detail ${i}] ${Date.now() - t0}ms chapters=${n} tocError=${JSON.stringify(ev)}`);
}
for (let i = 1; i <= N; i += 1) await one(i);
