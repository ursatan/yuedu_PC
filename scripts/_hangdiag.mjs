/**
 * 临时诊断脚本（用完即删）：启动 server bundle，用 V8 inspector 抓「卡在哪一行」。
 * 用法：node scripts/_hangdiag.mjs <port> <dataDir>
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = process.argv[2] ?? '3630';
const DIR = path.resolve(process.argv[3] ?? 'tmp/hang-diag');
const INSPECT = 9334;

fs.mkdirSync(DIR, { recursive: true });
const log = fs.openSync(path.join(DIR, 'out.txt'), 'a');
const child = spawn(process.execPath, ['--inspect=' + INSPECT, 'apps/desktop/server-bundle.mjs'], {
  cwd: process.cwd(),
  env: {
    ...process.env, PORT, YUEDU_DATA_DIR: DIR, YUEDU_KV_FILE: path.join(DIR, 'kv.json'),
    YUEDU_BOOK_DIR: path.join(DIR, 'book-482'), YUEDU_CMS_DIR: 'apps/server/sources/cms',
    YUEDU_COOKIES_FILE: path.join(DIR, 'cookies.json'),
  },
  stdio: ['ignore', log, log],
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  let wsUrl = '';
  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch('http://127.0.0.1:' + INSPECT + '/json/list', { signal: AbortSignal.timeout(800) });
      const list = await r.json();
      if (list[0]?.webSocketDebuggerUrl) { wsUrl = list[0].webSocketDebuggerUrl; break; }
    } catch { /* 未就绪 */ }
    await sleep(300);
  }
  if (!wsUrl) { console.log('拿不到 inspector 地址'); child.kill('SIGKILL'); return; }
  console.log('inspector ok');

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, { resolve });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  let pauseInfo = null;
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(String(e.data));
    if (m.method === 'Debugger.paused') pauseInfo = m.params;
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p.resolve(m.result); }
  });

  await send('Debugger.enable');
  await send('Runtime.enable');
  await sleep(6000);
  await send('Debugger.pause');
  for (let i = 0; i < 20 && !pauseInfo; i += 1) await sleep(300);
  if (!pauseInfo) {
    console.log('主线程无响应（卡在原生调用里）');
    // 再补一刀：查所有 worker / 句柄
    const r = await send('Runtime.evaluate', { expression: 'process._getActiveHandles ? process._getActiveHandles().length : -1' });
    console.log('active handles =', JSON.stringify(r?.result?.value));
  } else {
    console.log('暂停原因：', pauseInfo.reason);
    for (const f of (pauseInfo.callFrames ?? []).slice(0, 30)) {
      const u = f.url || '';
      console.log('  at ' + (f.functionName || '(anonymous)') + '   ' + u.split('/').slice(-1)[0] + ':' + ((f.location?.lineNumber ?? -1) + 1));
    }
  }
  child.kill('SIGKILL');
  console.log('--- server log ---');
  try { console.log(fs.readFileSync(path.join(DIR, 'out.txt'), 'utf8').split('\n').slice(-10).join('\n')); } catch { /* ignore */ }
}

main().catch((e) => { console.error('诊断脚本异常', e); try { child.kill('SIGKILL'); } catch {} });
