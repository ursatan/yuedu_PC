/**
 * `#630` 生产通道复核（跑的是 `apps/desktop/server-bundle.mjs`，不是 tsx）。
 *
 * 步骤：① 导入七猫源 ⇒ ② `/api/run/stream` 跑 detail ⇒ ③ 报耗时/章数 + 首帧/末帧事件。
 * 用法：`APP=http://127.0.0.1:3818 node tmp/probe-prod-630.mjs`
 */
import fs from 'node:fs';

const APP = process.env['APP'] ?? 'http://127.0.0.1:3818';
const SRC_PATH = 'data/sources/book-482/https___api-bc.wtzw.com_____API.json';
const BOOK_URL = fs.readFileSync('tmp/_bookurl2.txt', 'utf8').trim();

const raw = JSON.parse(fs.readFileSync(SRC_PATH, 'utf8'));

const imp = await fetch(`${APP}/api/sources`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(raw),
});
console.log('import', imp.status, JSON.stringify(await imp.json()).slice(0, 200));
const imported = await (async () => {
  const r2 = await fetch(`${APP}/api/sources`);
  const list = await r2.json();
  const arr = Array.isArray(list) ? list : (list.sources ?? []);
  return arr.find((s) => String(s.bookSourceName ?? '').includes('七猫') || String(s.id).includes('wtzw'))?.id;
})();
console.log('sourceId =', imported);

const t0 = performance.now();
const res = await fetch(`${APP}/api/run/stream`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sourceId: imported, action: 'detail', id: BOOK_URL }),
});
let chapters = 0;
let doneMs = 0;
const text = await res.text();
for (const frame of text.split('\n\n')) {
  const ev = /^event: (\w+)/m.exec(frame)?.[1];
  const data = /^data: (.+)$/m.exec(frame)?.[1];
  if (!ev) continue;
  if (ev === 'done' && data) {
    doneMs = Date.now() - t0;
    const d = JSON.parse(data);
    chapters = (d.chapters ?? d.result?.chapters ?? []).length;
  }
}
console.log(`HTTP ${res.status} wall=${Math.round(performance.now() - t0)}ms done=${doneMs}ms chapters=${chapters}`);
