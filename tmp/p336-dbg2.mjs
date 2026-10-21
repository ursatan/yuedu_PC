import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
const BASE = 'http://127.0.0.1:3813';
const CDP = 9263;
const SHELL = `${homedir()}/AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(SHELL, [`--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--no-proxy-server', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
let msgId = 0; const pending = new Map(); const logs = [];
async function openTarget(url) {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
      const t = await r.json();
      const sock = new WebSocket(t.webSocketDebuggerUrl);
      await new Promise((res, rej) => { sock.addEventListener('open', () => res(), { once: true }); sock.addEventListener('error', () => rej(new Error('ws')), { once: true }); });
      sock.addEventListener('message', (ev) => { const d = JSON.parse(ev.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); } else if (d.method === 'Runtime.consoleAPICalled' || d.method === 'Runtime.exceptionThrown') logs.push(JSON.stringify(d.params).slice(0, 300)); });
      return { sock, id: t.id };
    } catch { await sleep(500); }
  }
  throw new Error('cdp');
}
const { sock } = await openTarget(`${BASE}/#/discovery/rss`);
const send = (method, params = {}) => { const id = ++msgId; sock.send(JSON.stringify({ id, method, params })); return new Promise((res) => pending.set(id, res)); };
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { __err: String(r.exceptionDetails?.exception?.description ?? '').slice(0, 300) };
  return r?.result?.value;
}
await send('Page.enable'); await send('Runtime.enable');
await sleep(1200);
await send('Page.navigate', { url: `${BASE}/#/discovery/rss` });
await sleep(7000);
const box = await ev(`(() => {
  const rows = Array.from(document.querySelectorAll('.src-row'));
  const hit = rows.find(e => /全版本汇总/.test(e.innerText||''));
  if (!hit) return { none: true, sample: rows.slice(0,3).map(e=>e.className) };
  hit.scrollIntoView({ block: 'center' });
  const r2 = hit.getBoundingClientRect();
  return { x: Math.round(r2.left+r2.width/2), y: Math.round(r2.top+r2.height/2), w: Math.round(r2.width), h: Math.round(r2.height), cls: hit.className, txt: hit.innerText.replace(/\\s+/g,' ').slice(0,50) };
})()`);
console.log('box=', JSON.stringify(box));
if (box && box.x) {
  for (const type of ['mouseMoved','mousePressed','mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1, buttons: type === 'mouseReleased' ? 0 : 1 });
  }
}
await sleep(9000);
console.log('mask=', await ev(`!!document.querySelector('.se-mask')`));
console.log('frame=', await ev(`(()=>{const f=document.querySelector('iframe.rd-html-frame');return f?String(f.getAttribute('srcdoc')||'').length:-1})()`));
console.log('toast=', await ev(`Array.from(document.querySelectorAll('*')).filter(e=>e.children.length===0&&/导入|失败|错误|HTTP/.test(e.textContent||'')).slice(0,5).map(e=>e.textContent.slice(0,80))`));
console.log('onRow=', await ev(`(()=>{const r=document.querySelector('.src-row.on');return r?r.innerText.replace(/\\s+/g,' ').slice(0,40):'(none)'})()`));
console.log('logs=', logs.slice(0, 8).join(' | '));
chrome.kill(); process.exit(0);
