import { spawn } from 'node:child_process';
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9342;
const p = spawn(edge, ['--headless=new', `--remote-debugging-port=${port}`, '--user-data-dir=F:/yuedu_PC/tmp/edge-probe-nav', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
await sleep(3000);
const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const ws = new WebSocket(tabs[0].webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); const events = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
  if (m.method === 'Page.frameNavigated') events.push('NAV ' + (m.params.frame.url || '(srcdoc)').slice(0, 90));
  if (m.method === 'Log.entryAdded') events.push('LOG ' + m.params.entry.level + ' ' + String(m.params.entry.text).slice(0, 110));
  if (m.method === 'Page.frameDetached') events.push('DETACH ' + m.params.frameId.slice(0, 6));
  if (m.method === 'Network.loadingFailed') events.push('FAIL ' + String(m.params.errorText || '').slice(0, 60) + ' type=' + m.params.type);
  if (m.method === 'Network.requestWillBeSent' && /dudulu/.test(m.params.request.url)) events.push('REQ ' + m.params.request.url.slice(0, 80));
};
const send = (method, params = {}) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable'); await send('Log.enable'); await send('Network.enable');
await send('Page.navigate', { url: 'file:///F:/yuedu_PC/tmp/sandbox-dudulu.html' });
await sleep(6000);
const r = await send('Runtime.evaluate', { expression: 'document.querySelectorAll("iframe").length', returnByValue: true });
console.log('iframes', r.result?.result?.value);
console.log(events.slice(0, 24).join('\n') || '(无事件)');
ws.close(); p.kill();
