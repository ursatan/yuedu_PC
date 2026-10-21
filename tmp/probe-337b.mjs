// #337 诊断 2：定位撑宽 grid 列的内容元素（形态同 probe-337，CDP 就绪门）
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';

const CDP = 9335;
const SHELL = `${homedir()}/AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--no-proxy-server',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let msgId = 0;
const pending = new Map();

async function cdpReady() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP}/json/version`);
      if (r.ok) return;
    } catch {}
    await sleep(250);
  }
  throw new Error('CDP not ready');
}

async function openTarget(url) {
  for (let i = 0; i < 20; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
      const t = await r.json();
      const sock = new WebSocket(t.webSocketDebuggerUrl);
      await new Promise((res, rej) => {
        sock.addEventListener('open', () => res(), { once: true });
        sock.addEventListener('error', () => rej(new Error('ws')), { once: true });
      });
      sock.addEventListener('message', (ev) => {
        const d = JSON.parse(ev.data);
        if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
      });
      return sock;
    } catch { await sleep(500); }
  }
  throw new Error('open target failed');
}
function mkSend(sock) {
  return (method, params = {}) => {
    const id = ++msgId;
    sock.send(JSON.stringify({ id, method, params }));
    return new Promise((res) => pending.set(id, res));
  };
}
async function evalJs(sock, expr) {
  const send = mkSend(sock);
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { __err: String(r.exceptionDetails?.exception?.description ?? 'eval error').slice(0, 300) };
  return r?.result?.value;
}

async function main() {
  await cdpReady();
  const sock = await openTarget('http://127.0.0.1:3815/');
  await sleep(4500);
  await evalJs(sock, `(async()=>{for(let i=0;i<40;i++){if([...document.querySelectorAll(".sec-head h2")].some(s=>s.textContent.includes("继续阅读")))return 1;await new Promise(r=>setTimeout(r,250))}return 0})()`);
  const out = await evalJs(sock, `(() => {
    const heads = [...document.querySelectorAll('.sec-head')];
    const readHead = heads.find((h) => h.querySelector('h2')?.textContent.includes('继续阅读'));
    const grid = readHead.nextElementSibling;
    const cards = [...grid.querySelectorAll(':scope > div')];
    const widest = cards.map((c) => ({ w: c.getBoundingClientRect().width, el: c })).sort((a, b) => b.w - a.w)[0];
    const poster = widest.el.querySelector('.poster');
    const gen = poster.querySelector('.cv-gen');
    const info = widest.el.querySelector('.p-nm');
    const infoStyle = info ? getComputedStyle(info) : null;
    const parts = [];
    for (const el of widest.el.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width > widest.w + 1) parts.push({ cls: el.className && String(el.className).slice(0, 40), w: Math.round(r.width), sw: el.scrollWidth });
    }
    return JSON.stringify({
      gridW: Math.round(grid.getBoundingClientRect().width),
      cardW: Math.round(widest.w),
      cardScrollW: widest.el.scrollWidth,
      posterW: Math.round(poster.getBoundingClientRect().width),
      genScrollW: gen ? gen.scrollWidth : 0,
      infoEllipsis: infoStyle ? infoStyle.textOverflow + '/' + infoStyle.whiteSpace + '/' + infoStyle.overflow : '',
      overflowers: parts.slice(0, 6),
      genTextSample: gen ? (gen.textContent || '').slice(0, 40) : '',
    });
  })()`);
  console.log(out);
  sock.close();
  chrome.kill();
}

main().catch((e) => { console.error('DIAG FAIL:', e); chrome.kill(); process.exit(1); });
