import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
const CDP = 9393, APP = 'http://127.0.0.1:3266';
const SHELL = path.join(homedir(), 'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(SHELL, [`--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
let ws, id = 0; const pend = new Map();
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise((res, rej) => pend.set(i, { res, rej })); };
const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 200)); return r.result?.value; };
for (let i = 0; i < 60; i++) { try { await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json(); break; } catch { await sleep(300); } }
const t = await (await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`, { method: 'PUT' })).json();
ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
await send('Runtime.enable'); await send('Page.enable');
await send('Page.navigate', { url: `${APP}/#/discovery/rss?t=${Date.now()}` });
await sleep(12000);
console.log('页面:', await ev('location.hash'));
// ① 直接在发现页（不经 InAppBrowser）postMessage 一条 legado 导入链接
const before = await ev("JSON.stringify({mask:document.querySelectorAll('.mask').length,dlg:document.querySelectorAll('.dlg.card').length})");
console.log('postMessage 前:', before);
await ev("window.postMessage({yueduNav:{url:'legado://import/bookSource?src=https%3A%2F%2Fexample.com%2Fa.json',kind:'legado'}}, '*')");
await sleep(2000);
const after = await ev("JSON.stringify({mask:document.querySelectorAll('.mask').length,dlg:document.querySelectorAll('.dlg.card').length,head:(document.querySelector('.dlg.card')?.textContent||'').slice(0,40),toasts:[...document.querySelectorAll('*')].filter(e=>/导入源|无法识别|抓取/.test(e.textContent||'')&&e.children.length===0).map(e=>(e.textContent||'').slice(0,50)).slice(0,4)})");
console.log('postMessage 后:', after);
chrome.kill(); process.exit(0);
