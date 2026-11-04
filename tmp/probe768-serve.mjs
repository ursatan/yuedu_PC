/**
 * #768 复现服务：373x + 数据副本，日志**逐行 ISO 时间戳**（用来量页1→页2 的间隔）。
 * 用法：node tmp/probe768-serve.mjs --port 3731 --data tmp/probe768-w0
 */
import { spawn } from 'node:child_process';
import { mkdirSync, createWriteStream, existsSync } from 'node:fs';
import { Transform } from 'node:stream';
import path from 'node:path';

const arg = (name, def = '') => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? def : def;
};
const PORT = Number(arg('port', '3731'));
const DATA = path.resolve(arg('data', 'tmp/probe768-w0'));
const ROOT = path.resolve('.');
mkdirSync(path.join(ROOT, 'tmp', 'probe768-logs'), { recursive: true });
const logFile = path.join(ROOT, 'tmp', 'probe768-logs', `${PORT}.log`);
const out = createWriteStream(logFile, { flags: 'a' });

const stamp = new Transform({
  transform(chunk, _enc, cb) {
    const ts = new Date().toISOString();
    const s = String(chunk).split(/\r?\n/).filter((l) => l.length).map((l) => `[${ts}] ${l}`).join('\n');
    cb(null, s ? `${s}\n` : '');
  },
});

const child = spawn(process.execPath, [path.join(ROOT, 'apps', 'desktop', 'server-bundle.mjs')], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    YUEDU_L1_WORKER: '0',
    YUEDU_DATA_DIR: DATA,
    YUEDU_KV_FILE: path.join(DATA, 'kv.json'),
    YUEDU_DOCTOR_PATROL: '0',
    YUEDU_DEBUG_DETAIL: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.pipe(stamp).pipe(out);
child.stderr.pipe(stamp).pipe(out);

const die = (msg) => {
  console.error(`[probe768-serve ${PORT}] ${msg}`);
  try { child.kill(); } catch { /* ignore */ }
  process.exit(1);
};
child.on('exit', (code) => {
  console.error(`[probe768-serve ${PORT}] server exited code=${code}`);
  process.exit(code ?? 0);
});

const base = `http://127.0.0.1:${PORT}`;
const t0 = Date.now();
const waitReady = async () => {
  for (let i = 0; i < 240; i += 1) {
    try {
      const r = await fetch(`${base}/api/diag`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) {
        const j = await r.json();
        console.log(`[probe768-serve ${PORT}] ready in ${Date.now() - t0}ms · data=${DATA} · sources=${j?.paths?.sourceCount}`);
        return;
      }
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  die('server not ready in 60s');
};
if (!existsSync(path.join(DATA, 'yuedu.db'))) die(`missing db: ${path.join(DATA, 'yuedu.db')}`);
await waitReady();

process.stdin.resume();
process.stdin.on('data', () => {
  console.log(`[probe768-serve ${PORT}] stopping`);
  child.kill();
  setTimeout(() => process.exit(0), 500);
});
