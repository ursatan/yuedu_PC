/**
 * `#146` 简繁转换截图（一次性脚本，放 tmp/ 不入库）。
 * 演示源 → 打开正文 → 通过服务端 prefs 打开「简→繁」→ 截图；再关掉截图。
 * 用法：APP=http://127.0.0.1:3407 node tmp/shot-146-convert.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9255;
const APP = process.env.APP ?? 'http://127.0.0.1:3407';
const OUT = 'F:/yuedu_PC/tmp/r146ui';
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
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64'));
  console.log(`  📷 ${OUT}/${name}.png`);
}
const patchPrefs = (b) => fetch(`${APP}/api/user/prefs`, {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b),
}).then((r) => r.json());

async function openDemoChapter() {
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
  await sleep(1500);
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
  await send('Runtime.enable'); await send('Page.enable');

  // 先关转换（原始：演示源给的是简体）
  await patchPrefs({ chineseConverterType: 0 });
  await openDemoChapter();
  const rawFirst = await evaluate(`document.querySelector('.rd-content p')?.textContent ?? ''`);
  await shot('orig-simplified');
  console.log('  原文首段:', JSON.stringify(rawFirst.slice(0, 28)));

  // 开「简→繁」：改服务端 ⇒ 整页刷新 ⇒ 重新打开（与 probe-145 的 C 阶段同法）
  await patchPrefs({ chineseConverterType: 2 });
  await openDemoChapter();
  const tradFirst = await evaluate(`document.querySelector('.rd-content p')?.textContent ?? ''`);
  const tradTitle = await evaluate(`document.querySelector('.se-mask .rd-ch .t')?.textContent ?? ''`);
  await shot('converted-traditional');
  console.log('  繁体首段:', JSON.stringify(tradFirst.slice(0, 28)));
  console.log('  目录首项:', JSON.stringify(tradTitle));

  console.log('\n  断言：');
  console.log('   原文与转换后不同 :', rawFirst !== tradFirst);
  console.log('   转换后含繁体字   :', /[學國語體圖書東]/.test(tradFirst));
  console.log('DONE');
  process.exit(0);
}
main().catch((e) => { console.error('异常：', e); process.exit(1); }).finally(() => { try { chrome.kill(); } catch { /* */ } });
