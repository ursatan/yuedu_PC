/**
 * `#163` 截图（一次性脚本，放 tmp/ 不入库）。
 * 用法：APP=http://127.0.0.1:3421 node tmp/shot-163.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9263;
const APP = process.env.APP ?? 'http://127.0.0.1:3421';
const OUT = 'F:/yuedu_PC/tmp/r163ui';
mkdirSync(OUT, { recursive: true });
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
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
const nav = async (hash, ms = 4500) => { await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` }); await sleep(ms); };
const wait = async (expr, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await evaluate(expr)) return true; } catch { /* */ } await sleep(300); } return false; };
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64'));
  console.log(`  📷 ${OUT}/${name}.png`);
}
const patch = (b) => fetch(`${APP}/api/user/prefs`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());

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

  const d0 = await patch({});
  const DARK = d0.uiThemes.find((t) => t.themeName === '深色（本仓）');
  const LAN = d0.uiThemes.find((t) => t.themeName === '典雅蓝');

  // 1. 默认（深色）
  await patch({ themeMode: '0', uiDayTheme: DARK, uiNightTheme: DARK });
  await nav('#/shelf', 5000); await wait(`!!document.querySelector('.omni-nav')`); await sleep(600);
  await shot('163-a-默认深色-书架');

  // 2. 亮色主题
  await patch({ themeMode: '1', uiDayTheme: LAN });
  await nav('#/shelf', 5000); await sleep(600);
  await shot('163-b-典雅蓝-书架');

  // 3. 亮色 + 壁纸 + 沉浸侧栏
  await patch({ uiDayTheme: { ...LAN, backgroundImgPath: 'wp-dawn', backgroundImgBlur: 2, transparentNavBar: true } });
  await nav('#/shelf', 5000); await sleep(900);
  await shot('163-c-典雅蓝-壁纸晨昏-沉浸侧栏');

  // 4. 设置页外观
  await nav('#/settings', 4500); await sleep(800);
  await shot('163-d-设置页外观');

  // 5. 生成封面（强制默认 + 横排）
  await patch({ cover: { ...d0.cover, useDefaultCover: true, coverShowName: true, coverShowAuthor: true } });
  await nav('#/search', 4500);
  await evaluate(`(() => { const el = [...document.querySelectorAll('.cat-chip')].find((x) => /demo/i.test(x.textContent || '')); if (el) el.click(); return 1; })()`);
  await sleep(700);
  await evaluate(`(() => { const el = document.querySelector('.toolbar.searchbar .kw'); el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent)); b.click(); return 1; })()`);
  await wait(`document.querySelectorAll('.item-card').length > 0`); await sleep(1500);
  await shot('163-e-生成默认封面-搜索列表');

  // 还原
  await patch({ uiDayTheme: DARK, uiNightTheme: DARK, themeMode: '0', cover: d0.cover });
  console.log('DONE');
  process.exit(0);
}
main().catch((e) => { console.error('异常：', e); process.exit(1); }).finally(() => { try { chrome.kill(); } catch { /* */ } });
