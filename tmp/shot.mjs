// 零依赖截图：拉起本机 Chromium（有头 CDP）→ 打开页面 → 执行脚本 → 截图
// 用法：node tmp/shot.mjs <url> <out.png> [点击选择器] [输入选择器|文本] [等待ms]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [url, out, clickSel, typeArg, waitMs] = process.argv.slice(2);
const CHROME = 'C:/Users/SATAN/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const PORT = 9334;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shot-'));

const child = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--window-size=1500,1200',
  '--hide-scrollbars',
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listTargets() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return await r.json();
}

let page = null;
for (let i = 0; i < 60; i++) {
  try {
    const list = await listTargets();
    page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (page) break;
  } catch { /* 还没起来 */ }
  await sleep(300);
}
if (!page) {
  child.kill();
  throw new Error('Chromium 未就绪');
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
  }
});
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url });
await sleep(Number(waitMs ?? 2500));

for (const sel of String(clickSel ?? '').split(';;').filter(Boolean)) {
  const r = await send('Runtime.evaluate', {
    expression: `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 'NO_EL'; el.click(); return 'OK'; })()`,
    returnByValue: true,
  });
  console.log('click', sel, '→', r.result?.value);
  await sleep(800);
}
if (typeArg) {
  const [sel, text] = typeArg.split('||');
  const r = await send('Runtime.evaluate', {
    expression: `(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return 'NO_EL';
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return 'OK';
    })()`,
    returnByValue: true,
  });
  console.log('type →', r.result?.value);
  await sleep(1500);
}

for (const sel of String(process.argv[7] ?? '').split(';;').filter(Boolean)) {
  const r = await send('Runtime.evaluate', {
    expression: `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 'NO_EL'; el.click(); return 'OK'; })()`,
    returnByValue: true,
  });
  console.log('click2', sel, '→', r.result?.value);
  await sleep(1200);
}

const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log('saved', out, fs.statSync(out).size, 'bytes');

ws.close();
child.kill();
await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(0);
