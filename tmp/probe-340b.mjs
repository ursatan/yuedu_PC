// #340 终极验证：引擎返回的 html（atob 模板）在真浏览器执行后图片加载结果
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 9342;
const CHROME = homedir() + '/AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe';
const html = readFileSync(process.cwd() + '/tmp/340-content.html', 'utf-8');

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`,
  '--headless', '--disable-gpu', '--no-sandbox',
  '--user-data-dir=' + process.cwd() + '/tmp/340-profile2',
  'about:blank',
], { stdio: 'ignore' });

async function ready() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) return; } catch {}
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
  return new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
}
await send('Page.enable');
// 关键：先把主 frame 导航到 myao 域（htmlBaseUrl 同源语义），再 setDocumentContent
// —— 直接 set 到 about:blank 上，atob 拼出的相对路径 /LoadImage.ashx 无法解析域名
await send('Page.navigate', { url: 'https://www.myao.cc/Articles/Content/3536.html' });
await sleep(3000);
// 覆盖为引擎 html（模拟用户 iframe srcdoc 收到的引擎产物）
await send('Page.setDocumentContent', { frameId: targets.id, html });
await sleep(10000);

const r = await send('Runtime.evaluate', { expression: `(() => {
  const imgs = [...document.querySelectorAll('img')];
  return JSON.stringify({
    total: imgs.length,
    loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length,
    failed: imgs.filter(i => i.complete && i.naturalWidth === 0).length,
    pending: imgs.filter(i => !i.complete).length,
    sampleSrc: imgs.slice(0,2).map(i => (i.getAttribute('src')||'').slice(0,80)),
    boxChildren: (document.getElementById('box')||{}).childElementCount,
  });
})()`, returnByValue: true });
console.log('ENGINE-HTML RENDER:', r.result?.result?.value);
chrome.kill();
process.exit(0);
