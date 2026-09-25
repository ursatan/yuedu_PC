/**
 * 浏览器端可达性验证：m3u8 / 分片能不能从**页面 origin** 直接取。
 *
 * 为什么必须验：node 里 fetch 没有同源策略，所以「node 拿到 200」**不能证明浏览器能拿到**。
 * 跨域直链会被 CORS 拦掉（除非对方发了 `Access-Control-Allow-Origin`），
 * 这正是「服务端明明能取到、浏览器播放器却报 no supported source」的典型形态。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9228;
const APP = 'http://127.0.0.1:3399';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PLAYLIST =
  'https://mdcmai4.xyz/api/v1/m3u8/proxy?path=jpg%2F20260527%2Fie%2F36%2Fcu%2Fpq%2Ffd349c185bbd4934b31ca3726fffe7b6.m3u8';
const SEG =
  'https://acfan.ymkizv84.work/jpg/20260527/ie/36/cu/pq/fd349c185bbd4934b31ca3726fffe7b60.ts?auth_key=1790325363-2ebfba02168b439b8eb8292b111385a8-0-41e1daac68c6189b4f11b4bba46e80a7';
const KEY = 'https://gwbe.jw5cqzrc.work/api/resource-pool/m3u8/enc/key';
const SID = 'https___mdcmai4.xyz';

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
let ws;
let id = 0;
const pending = new Map();
const send = (m, p = {}) => {
  const i = ++id;
  ws.send(JSON.stringify({ id: i, method: m, params: p }));
  return new Promise((res, rej) => pending.set(i, { res, rej }));
};
const evaluate = async (e) =>
  (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.value;

const probe = (u, viaProxy) =>
  viaProxy
    ? `fetch('/api/proxy?u=' + encodeURIComponent(${JSON.stringify(u)}) + '&sid=' + ${JSON.stringify(SID)}).then(r=>'HTTP '+r.status+' ct='+r.headers.get('content-type')).catch(e=>'BLOCKED: '+e.message)`
    : `fetch(${JSON.stringify(u)}).then(r=>'HTTP '+r.status+' ct='+r.headers.get('content-type')).catch(e=>'BLOCKED: '+e.message)`;

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(`${APP}/`)}`, { method: 'PUT' })).json();
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(m.error.message)); else res(m.result);
    }
  };
  await send('Runtime.enable');
  await sleep(4000);

  console.log('页面 origin =', await evaluate('location.origin'));
  console.log('① m3u8  直连    →', await evaluate(probe(PLAYLIST, false)));
  console.log('② 分片   直连    →', await evaluate(probe(SEG, false)));
  console.log('③ 密钥   直连    →', await evaluate(probe(KEY, false)));
  console.log('④ m3u8  经代理  →', await evaluate(probe(PLAYLIST, true)));
  console.log('⑤ 分片   经代理  →', await evaluate(probe(SEG, true)));
  console.log('⑥ 密钥   经代理  →', await evaluate(probe(KEY, true)));
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  chrome.kill();
}
