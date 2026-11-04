/**
 * #768 复现：先 40 张封面洪峰（真实网络），再切速读谷 /408/ 详情（走 /api/run/stream）。
 * 记录基线 vs 洪峰下的 detail 墙钟、chapters、tocError；服务端逐行时间戳日志另行分析。
 */
import { DatabaseSync } from 'node:sqlite';

const BASE = process.env.BASE ?? 'http://127.0.0.1:3731';
const SID = 'https___www.suduguu.com_';
const PICA_SID = 'https___api-bc.wtzw.com_____API';
const BOOK = 'https://www.suduguu.com/408/';

const db = new DatabaseSync('f:/yuedu_PC/tmp/probe768-w0/yuedu.db', { readOnly: true });
const covers = [];
for (const r of db.prepare('SELECT coverUrl, customCoverUrl, persistedCoverUrl FROM books').all()) {
  const u = String(r.customCoverUrl || r.coverUrl || '');
  if (/^https?:\/\//.test(u) && !u.includes('127.0.0.1')) covers.push(u);
}
db.close();
const uniq = [...new Set(covers)];
const pica = uniq.filter((u) => /picacomic|wikawika|pica/i.test(u));
const hostStats = {};
for (const u of uniq) { const h = new URL(u).host; hostStats[h] = (hostStats[h] ?? 0) + 1; }
console.log('封面库', uniq.length, '· pica 类', pica.length, '· 域名前 8:', Object.entries(hostStats).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([h, n]) => `${h}×${n}`).join(', '));

async function diag() {
  const r = await fetch(`${BASE}/api/diag`, { signal: AbortSignal.timeout(30_000) });
  return await r.json();
}

async function detail() {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: SID, action: 'detail', id: BOOK }),
    signal: AbortSignal.timeout(300_000),
  });
  const j = await r.json().catch(() => ({}));
  return { ms: Date.now() - t0, n: (j.chapters ?? []).length, tocError: String(j.tocError ?? ''), err: String(j.error ?? '') };
}

/** /api/run/stream：记录 info 与 done 的到达时刻 */
async function detailStream(label) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/run/stream`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: SID, action: 'detail', id: BOOK }),
    signal: AbortSignal.timeout(300_000),
  });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const frames = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const parts = buf.split('\n\n');
    buf = parts.pop() ?? '';
    for (const p of parts) {
      const ev = /^event: (\w+)/m.exec(p)?.[1];
      const dataLine = /^data: (.*)$/m.exec(p)?.[1];
      let j = {};
      try { j = JSON.parse(dataLine ?? '{}'); } catch { /* ignore */ }
      frames.push({ ev, at: Date.now() - t0, n: (j.chapters ?? []).length, tocError: String(j.tocError ?? ''), error: String(j.error ?? ''), name: String(j.name ?? '') });
    }
  }
  const done = frames.find((f) => f.ev === 'done') ?? frames.at(-1) ?? {};
  console.log(`  [stream:${label}] info@${frames.find((f) => f.ev === 'info')?.at ?? '-'}ms done@${done.at ?? '?'}ms chapters=${done.n ?? '?'} tocError=${JSON.stringify(done.tocError ?? '')} name=${done.name}`);
  return { ms: Date.now() - t0, frames, done };
}

async function img(u, sid) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/api/proxy?sid=${encodeURIComponent(sid)}&u=${encodeURIComponent(u)}&cover=1`, { signal: AbortSignal.timeout(90_000) });
    const b = new Uint8Array(await r.arrayBuffer());
    return { ms: Date.now() - t0, status: r.status, bytes: b.length };
  } catch (e) { return { ms: Date.now() - t0, status: 0, bytes: 0, err: String(e).slice(0, 40) }; }
}
const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.ceil((p / 100) * a.length) - 1)] : 0;

console.log('【基线】单跑 detail…');
const d0 = await diag();
const base = await detail();
console.log(`  detail ${base.ms}ms · chapters=${base.n} · tocError=${JSON.stringify(base.tocError)} · err=${base.err}`);
await detailStream('baseline');

console.log('【洪峰】40 张封面同时开，250ms 后跑 detail(stream)…');
const t0 = Date.now();
const tasks = uniq.slice(0, 40).map((u) => img(u, /picacomic|wikawika/i.test(u) ? PICA_SID : SID));
await new Promise((r) => setTimeout(r, 250));
const floodDetail = await detailStream('flood-40');
const floodWall = Date.now() - t0;
const imgs = await Promise.all(tasks);
const ok = imgs.filter((i) => i.status === 200);
const times = ok.map((i) => i.ms).sort((a, b) => a - b);
console.log(`  detail(stream) ${floodDetail.ms}ms（从洪峰开始算 ${floodWall}ms）`);
console.log(`  图片 ${ok.length}/${imgs.length} 200 · P50=${pct(times, 50)}ms P95=${pct(times, 95)}ms max=${times.at(-1) ?? 0}ms · 完成区间 ${Math.min(...imgs.map((i) => i.ms))}..${Math.max(...imgs.map((i) => i.ms))}ms）`);
console.log('  非 200:', JSON.stringify(imgs.map((i, k) => i.status !== 200 ? { k, status: i.status, ms: i.ms, err: i.err } : null).filter(Boolean).slice(0, 5)));

const d2 = await diag();
console.log('  traffic 峰值 inFlight=', d2.traffic?.global?.peak, 'rpsUsed=', d2.traffic?.global?.rpsUsed);
console.log('  blocks 前:', JSON.stringify(d0.blocksText ?? ''));
console.log('  blocks 后:', JSON.stringify(d2.blocksText ?? ''));
