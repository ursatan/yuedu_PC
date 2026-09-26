/** 影院发现页 DOM 结构 dump（快速确认卡片/源行的真实选择器 + 视图模式） */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
const PORT = 9234;
const APP = process.env.APP ?? 'http://127.0.0.1:3399';
const KW = process.argv[2] ?? '黄色仓库';
const SHELL = path.join(homedir(), 'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
let ws, id = 0; const pending = new Map();
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise((res, rej) => pending.set(i, { res, rej })); };
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.value;
try {
  let info; for (let i = 0; i < 40; i++) { try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); } }
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(APP + '/')}`, { method: 'PUT' })).json();
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); } };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: `${APP}/#/discovery/video` });
  await sleep(8000);
  console.log('源行数:', await ev(`document.querySelectorAll('.src-row').length`));
  console.log('含目标的行:', await ev(`[...document.querySelectorAll('.src-row')].filter(r=>r.textContent.includes(${JSON.stringify(KW)})).map(r=>r.textContent.trim().slice(0,20))`));
  await ev(`(() => { const r=[...document.querySelectorAll('.src-row')].find(x=>x.textContent.includes(${JSON.stringify(KW)})); r&&r.click(); return !!r; })()`);
  await sleep(14000);
  console.log('视图模式/类名统计:', await ev(`(() => {
    const count = (s) => document.querySelectorAll(s).length;
    return { pcard: count('.pcard'), posterWrap: count('.poster-wrap'), posterGrid: count('.poster-grid'), listItem: count('.vrow, .list-item, .item-row'), contentScroll: count('.content-scroll'), anyClickable: [...document.querySelectorAll('.content-scroll *')].filter(e=>e.className && String(e.className).includes('card')).length };
  })()`));
  console.log('内容区前 400 字:', await ev(`(document.querySelector('.content-scroll')?.innerText ?? '').slice(0,400)`));
  console.log('内容区顶层子元素:', await ev(`[...(document.querySelector('.content-scroll')?.children ?? [])].map(e=>e.tagName+'.'+e.className).slice(0,8)`));
} finally { try { ws?.close(); } catch {} chrome.kill(); }
