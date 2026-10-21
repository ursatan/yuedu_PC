/** #477 冒烟：临时实例（3227）验证全请求埋点 —— 服务正常 + 静态资源可走 + 埋点进快照 */
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 3227;
const dataDir = mkdtempSync(join(tmpdir(), 'yuedu477-'));
cpSync('data', dataDir, { recursive: true });
const proc = spawn(process.execPath, ['apps/desktop/server-bundle.mjs'], {
  env: {
    ...process.env,
    PORT: String(PORT),
    YUEDU_DATA_DIR: dataDir,
    YUEDU_KV_FILE: join(dataDir, 'kv.json'),
    YUEDU_BOOK_DIR: join(dataDir, 'sources', 'book-482'),
    YUEDU_CMS_DIR: 'F:/yuedu_PC/apps/server/sources/cms',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
proc.stdout.on('data', (d) => { out += String(d); });
proc.stderr.on('data', (d) => { out += String(d); });
let pass = 0, fail = 0;
const check = (ok, msg, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${extra ? `  ${extra}` : ''}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function ready() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/api/engines`, { signal: AbortSignal.timeout(800) }); if (r.ok) return true; } catch { /* */ }
    await wait(500);
  }
  return false;
}

try {
  check(await ready(), '服务就绪（埋点钩子不挡启动）');
  // 静态资源走一遍（index + bundle）：readFileSync 路径现在被 req 埋点覆盖
  const idx = await fetch(`http://127.0.0.1:${PORT}/`);
  check(idx.ok, '静态 index.html 200', `status=${idx.status}`);
  const bundle = await fetch(`http://127.0.0.1:${PORT}/server-bundle.mjs`, { method: 'HEAD' });
  check(bundle.ok || bundle.status === 404, 'server-bundle 静态请求不炸', `status=${bundle.status}`);
  // api 正常
  const diag = await fetch(`http://127.0.0.1:${PORT}/api/diag`);
  check(diag.ok, '/api/diag 200', `status=${diag.status}`);
  await wait(400);
  // 埋点收尾不残留：连打 20 个请求后快照应为空（无泄漏）—— 通过 stall slow 不打印来旁证
  for (let i = 0; i < 20; i++) await fetch(`http://127.0.0.1:${PORT}/api/engines`).catch(() => {});
  await wait(2500);
  check(!/\[stall\] slow/.test(out), '连打 20 请求后无 slow 误报（收尾无泄漏）');
  check(!/\[stall\] stall/.test(out), '全程无主线程停摆误报');
} finally {
  proc.kill();
}

console.log(`\n== #477 冒烟：${pass} pass / ${fail} fail ==`);
process.exit(fail ? 1 : 0);
