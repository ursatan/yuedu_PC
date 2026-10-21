import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
const BASE = 'http://127.0.0.1:3813';
const CDP = 9262;
const SHELL = `${homedir()}/AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(SHELL, [`--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--no-proxy-server', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
let msgId = 0; const pending = new Map();
async function openTarget(url) {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
      const t = await r.json();
      const sock = new WebSocket(t.webSocketDebuggerUrl);
      await new Promise((res, rej) => { sock.addEventListener('open', () => res(), { once: true }); sock.addEventListener('error', () => rej(new Error('ws')), { once: true }); });
      sock.addEventListener('message', (ev) => { const d = JSON.parse(ev.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); } });
      return { sock, id: t.id };
    } catch { await sleep(500); }
  }
  throw new Error('cdp');
}
const { sock } = await openTarget(`${BASE}/#/discovery/rss`);
const send = (method, params = {}) => { const id = ++msgId; sock.send(JSON.stringify({ id, method, params })); return new Promise((res) => pending.set(id, res)); };
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { __err: String(r.exceptionDetails?.exception?.description ?? '').slice(0, 200) };
  return r?.result?.value;
}
await send('Page.enable'); await send('Runtime.enable');
await sleep(1500);
await send('Page.navigate', { url: `${BASE}/#/discovery/rss` });
await sleep(7000);
console.log('title=', await ev('document.title'));
console.log('url=', await ev('location.href'));
console.log('bodyLen=', await ev('document.body.innerText.length'));
console.log('srcRows=', await ev(`document.querySelectorAll('.src-row').length`));
console.log('firstTexts=', JSON.stringify(await ev(`Array.from(document.querySelectorAll('.src-row')).slice(0,8).map(e=>e.innerText.replace(/\\s+/g,' ').slice(0,40))`)));
console.log('hasRss=', await ev(`Array.from(document.querySelectorAll('*')).some(e=>e.children.length===0&&/全版本汇总/.test(e.textContent||''))`));
chrome.kill(); process.exit(0);
