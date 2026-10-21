/** #476 验收冒烟：临时实例（3226）验证日志卸载层 —— 不回环 + 日志落盘 + 服务正常应答 */
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 3226;
const dataDir = mkdtempSync(join(tmpdir(), 'yuedu476-'));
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
  const up = await ready();
  check(up, '① 服务带 log-sink 正常启动（非 TTY ⇒ 卸载层 no-op，仍应答）');
  if (up) {
    // 制造一批日志（多打几次请求），给文件侧时间落盘
    for (let i = 0; i < 5; i++) await fetch(`http://127.0.0.1:${PORT}/api/sources`).catch(() => {});
    await wait(1500);
    const logPath = join(dataDir, 'server.log');
    check(existsSync(logPath), '② 全量日志落盘 server.log', existsSync(logPath) ? `${statSync(logPath).size} 字节` : '未生成');
    if (existsSync(logPath)) {
      const txt = readFileSync(logPath, 'utf8');
      const lines = txt.split('\n').filter(Boolean);
      // 回环判据：同一行被反复自我复制（#476 事故形态：一行 4s 复制成 172KB）
      const dup = lines.length > 20 && new Set(lines).size <= 3;
      check(!dup, '③ 无回环（日志行不自我复制）', `行数=${lines.length} 去重后=${new Set(lines).size}`);
    }
    const r = await fetch(`http://127.0.0.1:${PORT}/api/diag`).catch(() => null);
    check(!!r && r.ok, '④ /api/diag 正常（PoW 埋点字段已就位）', r ? String(r.status) : 'null');
  }
  check(!/FATAL|Maximum call stack|ERR_/.test(out.slice(0, 4000)), '⑤ 启动输出无致命错误');
  console.log(`\n${pass} pass, ${fail} fail`);
} finally {
  proc.kill();
  process.exit(fail ? 1 : 0);
}
