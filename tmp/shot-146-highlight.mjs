/**
 * `#146` 划线高亮 —— 截图（给用户看的实拍，不是断言）。
 * 走内置演示源，在正文里划两段（一段纯划线、一段带笔记），截全屏。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { writeFileSync } from 'node:fs';

const PORT = 9259;
const APP = process.env.APP ?? 'http://127.0.0.1:3407';
const OUT = 'F:/yuedu_PC/tmp/r146hl';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws;
let msgId = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
};
const nav = async (hash, ms = 4500) => { await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` }); await sleep(ms); };
async function waitFor(expr, ms = 30000, step = 400) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 切页中 */ }
    await sleep(step);
  }
  return false;
}
const clickText = (selector, re) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => ${re}.test(x.textContent || ''));
  if (!el) return 'no-el';
  el.scrollIntoView({ block: 'center' }); el.click(); return 'ok';
})()`);
const selectInPara = (para, from, to) => evaluate(`(() => {
  const p = document.querySelector('.rd-content p[data-p="${para}"]');
  if (!p) return 'no-para';
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  const nodes = []; let total = 0;
  while (walker.nextNode()) { const n = walker.currentNode; nodes.push({ n, s: total, len: (n.nodeValue || '').length }); total += (n.nodeValue || '').length; }
  const at = (o) => { for (const it of nodes) if (o <= it.s + it.len) return [it.n, o - it.s]; const l = nodes[nodes.length - 1]; return [l.n, l.len]; };
  const [sn, so] = at(${from}); const [en, eo] = at(${to});
  const sel = window.getSelection(); sel.removeAllRanges();
  const r = document.createRange(); r.setStart(sn, so); r.setEnd(en, eo); sel.addRange(r);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  return 'ok';
})()`);
const clickMenuBtn = (label) => evaluate(`(() => {
  const b = [...document.querySelectorAll('.rd-selmenu button')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(label)});
  if (!b) return 'no-btn'; if (b.disabled) return 'disabled'; b.click(); return 'ok';
})()`);
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64'));
  console.log('已截图', name);
};

async function main() {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');

  await nav('#/search');
  await clickText('.cat-chip', /demo/);
  await sleep(700);
  await evaluate(`(() => { const el = document.querySelector('.toolbar.searchbar .kw'); el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await evaluate(`(() => { [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent)).click(); return 1; })()`);
  await waitFor(`document.querySelectorAll('.item-card').length > 0`, 30000);
  await evaluate(`(() => { const c = document.querySelectorAll('.item-card')[0]; const b = [...c.querySelectorAll('.foot button')].find((x) => /详情/.test(x.textContent)); (b || c.querySelector('.title')).click(); return 1; })()`);
  await waitFor(`!!document.querySelector('.se-mask .rd-ch')`, 30000);
  await evaluate(`(() => { document.querySelector('.se-mask .rd-ch').click(); return 1; })()`);
  await waitFor(`!!document.querySelector('.rd-content')`, 30000);
  await sleep(900);

  // ① 纯划线
  await selectInPara(0, 0, 6);
  await sleep(600);
  await clickMenuBtn('划线');
  await sleep(900);

  // ② 带笔记
  await selectInPara(2, 0, 8);
  await sleep(600);
  await clickMenuBtn('笔记');
  await sleep(400);
  await evaluate(`(() => {
    const i = document.querySelector('.rd-notein-input');
    i.value = '这段要记住'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1;
  })()`);
  await shot('hl-note-input');
  await clickMenuBtn('保存');
  await sleep(900);
  await shot('hl-done');

  console.log('完成');
  process.exit(0);
}

main()
  .catch((e) => { console.error('异常：', e); process.exit(1); })
  .finally(() => { try { chrome.kill(); } catch { /* ignore */ } });
