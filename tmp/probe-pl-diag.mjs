/**
 * 诊断：影院发现页点卡片为什么没打开详情浮层（B 的前置问题）。
 * 用法：APP=http://127.0.0.1:3404 node tmp/probe-pl-diag.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9259;
const APP = process.env.APP ?? 'http://127.0.0.1:3404';
const SRC = process.env.SRC ?? '豪华资源';
const TITLE = process.env.TITLE ?? '找春天';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
const send = (method, params = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return { __err: String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).slice(0, 300) };
  return r.result?.value;
}
const waitFor = async (expr, ms) => {
  for (let i = 0; i < ms / 100; i += 1) {
    if (await evaluate(expr).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
try {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  const logs = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.consoleAPICalled') {
      logs.push(`${m.params.type}: ${(m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 160)}`);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      logs.push(`EXC: ${String(m.params.exceptionDetails?.exception?.description ?? '').slice(0, 200)}`);
    }
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/video` });
  await waitFor(`document.querySelectorAll('.src-row').length > 0`, 30000);
  console.log('1) 点了左栏源行:', await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.src-row')];
    const r = rows.find((x) => x.textContent.includes(${JSON.stringify(SRC)}));
    if (!r) return { found: false, sample: rows.slice(0, 5).map((x) => x.textContent.replace(/\\s+/g, ' ').trim()) };
    r.click(); return { found: true, text: r.textContent.replace(/\\s+/g, ' ').trim() };
  })()`));

  await waitFor(`document.querySelectorAll('.pcard').length > 0`, 150000);
  await sleep(2500);
  const st = await evaluate(`(() => ({
    on: document.querySelector('.src-row.on')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
    cards: document.querySelectorAll('.pcard').length,
    titles: [...document.querySelectorAll('.pcard .pc-title')].map((x) => x.textContent.trim()).slice(0, 8),
    hasPosterWrap: !!document.querySelector('.pcard .poster-wrap'),
    firstCardCls: document.querySelector('.pcard .poster-wrap')?.className ?? document.querySelector('.pcard > *')?.className ?? null,
    catChips: [...document.querySelectorAll('.cat-chip')].map((x) => x.textContent.trim()).slice(0, 10),
    activeCat: document.querySelector('.meta-bar .cat-chip')?.textContent.trim() ?? null,
    firstCardsCount: document.querySelectorAll('.pcard .cover-actions').length,
  }))()`);
  console.log('2) 页面状态:', JSON.stringify(st, null, 1));

  console.log('3) 点目标卡片:', await evaluate(`(() => {
    const c = [...document.querySelectorAll('.pcard')].find((x) => x.querySelector('.pc-title')?.textContent.trim().includes(${JSON.stringify(TITLE)}));
    if (!c) return 'no-card';
    const target = c.querySelector('.poster-wrap') ?? c;
    target.click();
    return { cls: target.className, title: c.querySelector('.pc-title')?.textContent.trim() };
  })()`));
  await sleep(3000);
  console.log('4) 点后状态:', JSON.stringify(await evaluate(`(() => ({
    vdMask: !!document.querySelector('.vd-mask'),
    vdPanel: !!document.querySelector('.vd-panel'),
    seMask: !!document.querySelector('.se-mask'),
    plPanel: !!document.querySelector('.pl-panel'),
    vdTitle: document.querySelector('.vd-title')?.textContent.trim() ?? null,
    bodyTail: document.body.innerHTML.slice(-400),
  }))()`), null, 1));
  await waitFor(`!!document.querySelector('.vd-panel')`, 60000);
  await sleep(2000);
  console.log('5) 60s 后:', JSON.stringify(await evaluate(`(() => ({
    vdPanel: !!document.querySelector('.vd-panel'),
    eps: document.querySelectorAll('.vd-ep').length,
    title: document.querySelector('.vd-title')?.textContent.trim() ?? null,
    err: document.querySelector('.vd-body .err-text')?.textContent.trim().slice(0, 120) ?? null,
    lines: document.querySelectorAll('.vd-chip').length,
  }))()`), null, 1));
  console.log('6) 控制台日志:', JSON.stringify(logs.slice(-12), null, 1));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
process.exit(0);
