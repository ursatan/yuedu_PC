/**
 * #770 复现：七猫官方源 900+ 章 detail，记录 [toc] 墙钟 + A/B(/api/run vs /stream) + 可选 CPU profile。
 * 用法：node tmp/probe770-repro.mjs --port 3751 --data tmp/probe770-w0 --prof 1 --book <bookUrl>
 */
import { spawn } from 'node:child_process';
import { mkdirSync, createWriteStream, existsSync, copyFileSync, rmSync } from 'node:fs';
import { Transform } from 'node:stream';
import path from 'node:path';

const arg = (name, def = '') => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? def : def;
};
const PORT = Number(arg('port', '3751'));
const DATA = path.resolve(arg('data', 'tmp/probe770-w0'));
const ROOT = path.resolve('.');
const SID = arg('sid', 'https___api-bc.wtzw.com_____API');
const BOOKNAME = arg('bookname', '造化炉');
const PROF = arg('prof', '0') === '1';
const LOGDIR = path.join(ROOT, 'tmp', 'probe770-logs');
mkdirSync(LOGDIR, { recursive: true });
const logFile = path.join(LOGDIR, `${PORT}.log`);
const out = createWriteStream(logFile, { flags: 'a' });

// 数据副本（只复制，不动真实库）
mkdirSync(DATA, { recursive: true });
for (const f of ['yuedu.db', 'yuedu.db-wal', 'yuedu.db-shm', 'kv.json']) {
  const src = path.join(ROOT, 'data', f);
  const dst = path.join(DATA, f);
  if (!existsSync(src)) continue;
  try { copyFileSync(src, dst); } catch (e) {
    // shm/wal 可能被真实 3000 实例打开 ⇒ 尽力复制，缺 shm 时 SQLite 会自行重建
    console.log(`[copy] skip ${f}: ${String(e?.code ?? e)}`);
  }
}

const stamp = new Transform({
  transform(chunk, _enc, cb) {
    const ts = new Date().toISOString();
    const s = String(chunk).split(/\r?\n/).filter((l) => l.length).map((l) => `[${ts}] ${l}`).join('\n');
    cb(null, s ? `${s}\n` : '');
  },
});

const profDir = path.join(ROOT, 'tmp', 'prof770');
if (PROF) { rmSync(profDir, { recursive: true, force: true }); mkdirSync(profDir, { recursive: true }); }
const nodeArgs = [PROF ? path.join(ROOT, 'tmp', 'probe770-profwrap.mjs') : path.join(ROOT, 'apps', 'desktop', 'server-bundle.mjs')];
const child = spawn(process.execPath, nodeArgs, {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    YUEDU_L1_WORKER: '0',
    YUEDU_DATA_DIR: DATA,
    YUEDU_KV_FILE: path.join(DATA, 'kv.json'),
    YUEDU_DOCTOR_PATROL: '0',
    YUEDU_DEBUG_DETAIL: '1',
    ...(PROF ? { PROF_OUT: profDir, PROF_STOP_AFTER_MS: arg('proftime', '20000') } : {}),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.pipe(stamp).pipe(out);
child.stderr.pipe(stamp).pipe(out);

const base = `http://127.0.0.1:${PORT}`;
const waitReady = async () => {
  for (let i = 0; i < 240; i += 1) {
    try {
      const r = await fetch(`${base}/api/diag`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) {
        const j = await r.json();
        console.log(`[ready] ${PORT} data=${DATA} sources=${j?.paths?.sourceCount}`);
        return;
      }
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server not ready');
};
await waitReady();
// 从副本库取书的 detail URL（去掉 `%00` 前缀）
const { DatabaseSync } = await import('node:sqlite');
const db = new DatabaseSync(path.join(DATA, 'yuedu.db'), { readOnly: true });
const row = db.prepare("select name,bookUrl,totalChapterNum from books where origin=? and name like ? limit 1").get(SID, `%${BOOKNAME}%`);
if (!row) throw new Error(`book not found: ${BOOKNAME}`);
const BOOK = row.bookUrl.includes('%00') ? row.bookUrl.split('%00')[1] : row.bookUrl;
console.log(`[book] ${row.name} 记录章数=${row.totalChapterNum} url=${BOOK.slice(0, 160)}`);

async function detailStream(label) {
  const t0 = Date.now();
  const res = await fetch(`${base}/api/run/stream`, {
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
      frames.push({ ev, at: Date.now() - t0, bytes: p.length, n: (j.chapters ?? []).length, tocError: String(j.tocError ?? ''), error: String(j.error ?? ''), name: String(j.name ?? '') });
    }
  }
  const total = Date.now() - t0;
  const info = frames.find((f) => f.ev === 'info');
  const done = frames.find((f) => f.ev === 'done') ?? frames.at(-1) ?? {};
  console.log(`[${label}] ${total}ms info@${info?.at ?? '-'}(${info?.n ?? '?'}章) done@${done.at ?? '?'}(${done.n ?? '?'}章) tocError=${JSON.stringify(done.tocError ?? '')} error=${JSON.stringify(done.error ?? '')} name=${done.name ?? ''}`);
  return { total, frames };
}

async function detailPlain(label) {
  const t0 = Date.now();
  const res = await fetch(`${base}/api/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: SID, action: 'detail', id: BOOK }),
    signal: AbortSignal.timeout(300_000),
  });
  const txt = await res.text();
  const total = Date.now() - t0;
  let j = {};
  try { j = JSON.parse(txt); } catch { /* ignore */ }
  const n = (Array.isArray(j?.chapters) ? j.chapters : []).length;
  console.log(`[${label}] ${total}ms status=${res.status} bytes=${txt.length} chapters=${n} tocError=${JSON.stringify(String(j?.tocError ?? ''))} error=${JSON.stringify(String(j?.error ?? ''))}`);
  return { total, bytes: txt.length, n };
}

async function diag(label) {
  try {
    const r = await fetch(`${base}/api/diag`);
    const j = await r.json();
    const h = j?.heap ?? j?.mem ?? {};
    console.log(`[heap:${label}] ${JSON.stringify(h)}`);
  } catch (e) { console.log(`[heap:${label}] fail ${String(e).slice(0, 60)}`); }
}

const RUNS = Number(arg('runs', '1'));
await diag('before');
for (let i = 0; i < RUNS; i += 1) {
  await detailStream(`stream-${i + 1}`);
  await diag(`after-${i + 1}`);
}
if (arg('ab', '0') === '1') await detailPlain('run-2');

if (PROF) {
  // 等 wrapper 定时自停并写盘（Windows 信号不可靠）
  await new Promise((resolve) => {
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(null); }, Number(arg('proftime', '20000')) + 8000);
    child.on('exit', () => { clearTimeout(timer); resolve(null); });
  });
} else {
  child.kill('SIGINT');
  await new Promise((r) => setTimeout(r, 4000));
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  await new Promise((r) => setTimeout(r, 1000));
}
console.log(`[done] log=${logFile} prof=${PROF ? profDir : '(off)'}`);
process.exit(0);
