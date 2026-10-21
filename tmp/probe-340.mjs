// #340 探针：真浏览器打开 myao 正文页，量 <img> 加载结果 + 抓真实 img src
// 形态抄 probe-337：spawn chrome-headless-shell + CDP target ws + Runtime.evaluate
import { homedir } from "node:os";
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 9341;
const PAGE_URL = 'https://www.myao.cc/Articles/Content/3536.html';
const CHROME = homedir() + '/AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe';

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`,
  '--headless', '--disable-gpu', '--no-sandbox',
  '--user-data-dir=' + process.cwd() + '/tmp/340-profile',
  'about:blank',
], { stdio: 'ignore' });

async function ready() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return;
    } catch {}
    await sleep(250);
  }
  throw new Error('chrome not ready');
}
await ready();

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(targets.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
function send(method, params = {}) {
  return new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
}
await send('Page.enable');
await send('Page.navigate', { url: PAGE_URL });
await sleep(9000); // 等页面 + 图片加载

const r1 = await send('Runtime.evaluate', { expression: `(() => {
  const imgs = [...document.querySelectorAll('img')];
  return JSON.stringify({
    total: imgs.length,
    loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length,
    failed: imgs.filter(i => i.complete && i.naturalWidth === 0).length,
    srcs: imgs.slice(0, 3).map(i => i.getAttribute('src') || ''),
    boxHtml: (document.getElementById('box')?.innerHTML || '').slice(0, 300),
  });
})()`, returnByValue: true });
console.log('IMG RESULT:', r1.result?.result?.value);

const r2 = await send('Runtime.evaluate', { expression: `document.title + ' | ' + location.href`, returnByValue: true });
console.log('PAGE:', r2.result?.result?.value);

chrome.kill();
process.exit(0);
