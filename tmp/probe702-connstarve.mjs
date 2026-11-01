/**
 * `#702` 取证：浏览器「同源 6 连接」被 `img` 代理吃满 ⇒ `/api/engines` 心跳排队超时 ⇒ 假离线。
 *
 * 机制假设：
 *  1. 一个漫画/图库页面同时要几十张 `/api/proxy?u=…`；
 *  2. 服务端对同一上游主机有并发上限（`hostSem=2`）⇒ 绝大多数请求在**服务端排队**，
 *     而浏览器那 6 条同源连接**一直被占着**（排队也算占用）；
 *  3. 心跳 `fetch('/api/engines')` 拿不到连接 ⇒ 15s 超时 ⇒ 连失 3 次 + ≥30s ⇒ 侧栏「服务离线」。
 *
 * 本探针不改代码，只量：6 条慢代理在飞时，`/api/engines` 要等多久。
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9323;
const APP = process.env.APP ?? 'http://127.0.0.1:3415';
const SHELL = path.join(homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 慢图床（每张 4s 才回）：模拟 tkshuw 那类慢站 */
const SLOW_MS = Number(process.env.SLOW_MS ?? 4000);
const slow = createServer((req, res) => {
  const t = setTimeout(() => {
    res.writeHead(200, { 'content-type': 'image/jpeg' });
    res.end(Buffer.alloc(1024, 0x41));
  }, SLOW_MS);
  req.on('close', () => clearTimeout(t));
});
await new Promise((r) => slow.listen(0, '127.0.0.1', () => r()));
const slowBase = `http://127.0.0.1:${slow.address().port}`;
console.log('慢图床 =', slowBase, `（每张 ${SLOW_MS}ms）`);

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox',
  '--disable-gpu', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });

let ws; let msgId = 0; const pending = new Map();
const send = (m, p = {}) => { const id = ++msgId; ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => pending.set(id, { res, rej })); };
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} :: ${r.exceptionDetails.exception?.description}`);
  return r.result?.value;
};
const waitFor = async (expr, ms = 20000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await evaluate(expr)) return true; await sleep(200); }
  return false;
};
let pass = 0, fail = 0;
const report = (ok, msg, extra) => { if (ok) pass++; else fail++; console.log(ok ? '  OK  ' : '  FAIL', msg, extra === undefined ? '' : JSON.stringify(extra)); };

for (let i = 0; i < 40; i++) {
  try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(200); }
}
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find((t) => t.type === 'page');
ws = new WebSocket(page.webSocketDebuggerUrl);
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id).res(m.result); pending.delete(m.id); } };
await new Promise((r) => (ws.onopen = r));
await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: `${APP}/#/source-mgr` });
await waitFor(`!!document.querySelector('.sm-root .sm-list .tbl')`);

// ---------- ① 基线：空载时 /api/engines 多久回来 ----------
const baseline = await evaluate(`(async () => {
  const t0 = performance.now();
  await fetch('/api/engines');
  return Math.round(performance.now() - t0);
})()`);
console.log('  空载 /api/engines =', baseline, 'ms');
report(baseline < 1500, '空载时心跳是毫秒级', baseline);

// ---------- ② 6 条慢代理在飞 ⇒ 心跳要等多久 ----------
const probe = await evaluate(`(async () => {
  const u = (i) => '/api/proxy?u=' + encodeURIComponent(${JSON.stringify(slowBase)} + '/img' + i + '.jpg');
  const imgs = [];
  for (let i = 0; i < 6; i++) imgs.push(fetch(u(i)).then((r) => r.arrayBuffer()).catch(() => null));
  // 让 6 条先发出去、真跑到服务端
  await new Promise((r) => setTimeout(r, 400));
  const t0 = performance.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);   // 与心跳 PING_TIMEOUT_MS 同量级
  let beat = 'ok';
  try {
    await fetch('/api/engines', { signal: ac.signal });
  } catch (e) {
    beat = 'timeout';
  } finally {
    clearTimeout(timer);
  }
  const waitMs = Math.round(performance.now() - t0);
  const t1 = performance.now();
  await Promise.all(imgs);
  return { waitMs, beat, imgsDoneMs: Math.round(performance.now() - t1) };
})()`);
console.log('  6 条慢代理在飞时 =', JSON.stringify(probe));

report(probe.waitMs > 1500, '6 条 img 代理在飞时，心跳被挤到明显排队（这就是假离线的现场）', probe.waitMs);

// ---------- ③ 只留 2 条在飞 ⇒ 心跳应该立刻回来（证明是「连接数」不是「服务端忙」） ----------
const probe2 = await evaluate(`(async () => {
  const u = (i) => '/api/proxy?u=' + encodeURIComponent(${JSON.stringify(slowBase)} + '/few' + i + '.jpg');
  const imgs = [];
  for (let i = 0; i < 2; i++) imgs.push(fetch(u(i)).then((r) => r.arrayBuffer()).catch(() => null));
  await new Promise((r) => setTimeout(r, 300));
  const t0 = performance.now();
  await fetch('/api/engines');
  const waitMs = Math.round(performance.now() - t0);
  await Promise.all(imgs);
  return { waitMs };
})()`);
console.log('  2 条慢代理在飞时 =', JSON.stringify(probe2));
report(probe2.waitMs < 1500, '只占 2 条连接时心跳不受影响（病根 = 同源连接被吃满）', probe2.waitMs);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
try { chrome.kill(); } catch { /* ignore */ }
slow.close();
process.exit(fail ? 1 : 0);
