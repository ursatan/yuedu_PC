/** 一次性量宽：页眉/页脚 vs 正文，在「窄卡片」与「最大化」两种状态下。 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9381);
const APP = process.env.APP;
const SHELL = path.join(homedir(), 'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FILE_NAME = '宽度对照.txt';
const FIX = path.resolve('tmp/probe231');
fs.mkdirSync(FIX, { recursive: true });
const TXT = path.join(FIX, FILE_NAME);
{
  const filler = '这是用来把这一段撑到足够长的填充文字，让本章正文超过一千字符的判定门槛。';
  const body = [];
  for (let c = 1; c <= 2; c += 1) {
    body.push(`第${c}章 标题${c}`);
    for (let i = 1; i <= 20; i += 1) body.push(`第${c}章第${i}段。${filler}${filler}`);
  }
  fs.writeFileSync(TXT, body.join('\n') + '\n', 'utf8');
}

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
let ws; let msgId = 0; const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId; ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
async function waitFor(fn, ms = 25000) {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(250); }
}
const getJson = async (p) => (await fetch(`${APP}${p}`)).json();

const measure = () => evaluate(`(() => {
  const w = (s) => { const el = document.querySelector(s); return el ? Math.round(el.getBoundingClientRect().width) : -1; };
  const cs = (s, prop) => { const el = document.querySelector(s); return el ? getComputedStyle(el)[prop] : ''; };
  return {
    panel: w('.se-panel'), scroll: w('.se-scroll'),
    header: w('[data-tip-zone="header"]'), footer: w('[data-tip-zone="footer"]'),
    bodyBox: w('.se-body'), content: w('.rd-content'),
    bodyPadL: cs('.se-body', 'paddingLeft'), bodyPadR: cs('.se-body', 'paddingRight'),
    headPadL: cs('[data-tip-zone="header"]', 'paddingLeft'), headPadR: cs('[data-tip-zone="header"]', 'paddingRight'),
  };
})()`);

try {
  let info;
  for (let i = 0; i < 40; i += 1) { try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); } }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); } };
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });

  for (const b of await getJson('/api/user/books')) await fetch(`${APP}/api/user/books?bookUrl=${encodeURIComponent(b.bookUrl)}`, { method: 'DELETE' });
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/shelf` });
  await sleep(4500);
  await waitFor(async () => evaluate(`!!document.querySelector('.bs-tools button, .empty-btns button')`));
  await evaluate(`(() => { for (const sc of ['.bs-tools button', '.empty-btns button']) { const b = [...document.querySelectorAll(sc)].find((x) => (x.textContent || '').includes('导入本地书')); if (b) { b.click(); return true; } } return false; })()`);
  await waitFor(async () => evaluate(`!!document.querySelector('.ats-panel')`));
  const fi = await send('Runtime.evaluate', { expression: `document.querySelector('.ats-panel input[type=file]')` });
  await send('DOM.setFileInputFiles', { files: [TXT], objectId: fi.result.objectId });
  await waitFor(async () => evaluate(`document.querySelectorAll('.imp-item').length === 1`));
  await evaluate(`(() => { const b = [...document.querySelectorAll('.ats-foot .btn.primary')].find((x) => /导入/.test(x.textContent || '')); if (b) b.click(); return true; })()`);
  await waitFor(async () => (await getJson('/api/user/books')).length === 1);
  await waitFor(async () => evaluate(`[...document.querySelectorAll('.book-card .cover-btn')].length > 0`));
  await evaluate(`(() => { const b = [...document.querySelectorAll('.book-card .cover-btn')][0]; if (b) b.click(); return true; })()`);
  await waitFor(async () => evaluate(`(() => { const s = window.__pinia?._s?.get('reader'); return s?.detail?.chapters?.length > 0; })()`), 30000);
  await evaluate(`(() => { const s = window.__pinia._s.get('reader'); void s.openChapter(s.detail.chapters[0]); return true; })()`);
  await waitFor(async () => evaluate(`!!document.querySelector('.rd-content')`), 25000);
  await sleep(600);

  const narrow = await measure();
  console.log('【窄卡片】', JSON.stringify(narrow));
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-head > button')].find((x) => /最大化|还原/.test(x.textContent || '')); if (b) b.click(); return true; })()`);
  await sleep(1000);
  const maxed = await measure();
  console.log('【最大化】', JSON.stringify(maxed));
  console.log('\n判读：');
  console.log('  窄：页眉', narrow.header, '正文内容', narrow.content, '差', narrow.header - narrow.content);
  console.log('  大：页眉', maxed.header, '正文内容', maxed.content, '差', maxed.header - maxed.content);
  console.log('  页眉宽度是否随最大化扩充：', narrow.header, '→', maxed.header, maxed.header > narrow.header ? '✔ 扩充了' : '✘ 没扩充');
} catch (e) {
  console.error('异常', e?.message ?? e);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
