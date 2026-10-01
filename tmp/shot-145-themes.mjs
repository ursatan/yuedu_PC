/**
 * `#145` 4 档主题截图（一次性脚本，放 tmp/ 不入库）。
 * 复用 probe-145 的路径：演示源 → 打开正文 → 逐档截图。
 * 用法：APP=http://127.0.0.1:3407 node tmp/shot-145-themes.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9254;
const APP = process.env.APP ?? 'http://127.0.0.1:3407';
const OUT = 'F:/yuedu_PC/tmp/r145ui';
mkdirSync(OUT, { recursive: true });
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1280,900', '--force-device-scale-factor=1', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0; const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 200));
  return r.result?.value;
}
const nav = async (hash, ms = 5000) => { await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` }); await sleep(ms); };
async function waitFor(expr, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await evaluate(expr)) return true; } catch { /* */ } await sleep(400); }
  return false;
}

async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${OUT}/theme-${name}.png`, Buffer.from(r.data, 'base64'));
  console.log(`  📷 ${OUT}/theme-${name}.png`);
}
async function setTheme(label) {
  for (let i = 0; i < 5; i += 1) {
    const cur = await evaluate(`(() => { const b = [...document.querySelectorAll('.rd-toolbar button')].find((x) => /主题/.test(x.title || '')); return b ? b.textContent.trim() : ''; })()`);
    if (cur.includes(label)) return true;
    await evaluate(`(() => { const b = [...document.querySelectorAll('.rd-toolbar button')].find((x) => /主题/.test(x.title || '')); if (b) b.click(); return 1; })()`);
    await sleep(600);
  }
  return false;
}

async function main() {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); }
  };
  await send('Runtime.enable'); await send('Page.enable'); await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });

  await nav('#/search', 4500);
  await evaluate(`(() => { const el = [...document.querySelectorAll('.cat-chip')].find((x) => /demo/.test(x.textContent || '')); if (el) el.click(); return 1; })()`);
  await sleep(700);
  await evaluate(`(() => { const el = document.querySelector('.toolbar.searchbar .kw'); el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent)); b.click(); return 1; })()`);
  await waitFor(`document.querySelectorAll('.item-card').length > 0`, 30000);
  await evaluate(`(() => { const c = document.querySelectorAll('.item-card')[0]; const b = [...c.querySelectorAll('.foot button')].find((x) => /详情/.test(x.textContent)); b.click(); return 1; })()`);
  await waitFor(`!!document.querySelector('.se-mask .rd-ch')`, 30000);
  await evaluate(`(() => { document.querySelector('.se-mask .rd-ch').click(); return 1; })()`);
  await waitFor(`!!document.querySelector('.rd-content')`, 30000);
  await sleep(900);

  for (const [label, file] of [['亮色', 'day'], ['暗色', 'night'], ['墨水屏', 'eink']]) {
    await setTheme(label);
    await sleep(800);
    await shot(file);
  }
  await setTheme('跟随系统');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await sleep(900);
  await shot('auto-dark');
  console.log('DONE');
  process.exit(0);
}
main().catch((e) => { console.error('异常：', e); process.exit(1); }).finally(() => { try { chrome.kill(); } catch { /* */ } });
