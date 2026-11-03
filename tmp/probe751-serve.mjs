/**
 * #751 实验服务：按端口 + `YUEDU_L1_WORKER` 起一份 server-bundle，数据目录用**副本**。
 *
 * 用法：node tmp/probe751-serve.mjs --port 3641 --worker 0 --data tmp/probe751-w0
 *
 * 只读约束：`data/yuedu.db` 不会被这个进程打开（YUEDU_DATA_DIR 指到副本目录）；
 * 副本里的 kv / cookies / jslib 缓存写到副本，不碰真实 data。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, createWriteStream, existsSync } from 'node:fs';
import path from 'node:path';

const arg = (name, def = '') => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? def : def;
};
const PORT = Number(arg('port', '3641'));
const WORKER = String(arg('worker', '0'));
const DATA = path.resolve(arg('data', `tmp/probe751-w${WORKER}`));
const ROOT = path.resolve('.');
mkdirSync(path.join(ROOT, 'tmp', 'probe751-logs'), { recursive: true });
const logFile = path.join(ROOT, 'tmp', 'probe751-logs', `${PORT}.log`);
const out = createWriteStream(logFile, { flags: 'a' });

const child = spawn(process.execPath, [path.join(ROOT, 'apps', 'desktop', 'server-bundle.mjs')], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    YUEDU_L1_WORKER: WORKER,
    YUEDU_DATA_DIR: DATA,
    YUEDU_KV_FILE: path.join(DATA, 'kv.json'),
    // 不跑定时巡检（巡检会自己打请求，污染 l1 统计）
    YUEDU_DOCTOR_PATROL: '0',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.pipe(out);
child.stderr.pipe(out);

const die = (msg) => {
  console.error(`[probe751-serve ${PORT}] ${msg}`);
  try { child.kill(); } catch { /* ignore */ }
  process.exit(1);
};
child.on('exit', (code) => {
  console.error(`[probe751-serve ${PORT}] server exited code=${code}`);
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
        console.log(`[probe751-serve ${PORT}] ready in ${Date.now() - t0}ms · worker=${WORKER} · data=${DATA} · sources=${j?.paths?.sourceCount}`);
        console.log(`[probe751-serve ${PORT}] l1.workerEnabled=${j?.l1?.workerEnabled}`);
        return;
      }
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  die('server not ready in 60s');
};
if (!existsSync(path.join(DATA, 'yuedu.db'))) die(`missing db: ${path.join(DATA, 'yuedu.db')}`);
await waitReady();

// 供外部脚本 stop：监听 stdin 一行即退出
process.stdin.resume();
process.stdin.on('data', () => {
  console.log(`[probe751-serve ${PORT}] stopping`);
  child.kill();
  setTimeout(() => process.exit(0), 500);
});
