/**
 * `#392` 应用内极简浏览器 **真机探针**（一次性，tmp/ 不入库）。
 *
 * 验证链条（全部是浏览器里可观测的事实）：
 *  A. 登录对话框点「✐密钥✐」按钮 ⇒ 出现 `.iab` 内置浏览器（**不是**服务端 Chromium 窗口），
 *     地址栏含 `miyao.html`，且 ← → ⟳ 三个按钮都在（用户要的「极简浏览器」）。
 *  B. 地址栏输入源作者那种 `data:text/html;base64,…` 内联页 ⇒ `.iab-frame[srcdoc]` 出现，
 *     且 srcdoc 里同时含**解码后的页面内容**与**壳层导航桥**（`yueduNav`）
 *     —— 这是「页面里的『导入书源』点了能生效」的前提。
 *  C. 模拟导航桥上报一条 `legado://import/bookSource` ⇒ **导入对话框真的弹出来**
 *     （证明 message → 统一派发器 → ReaderOverlay 这条唯一实现通路是通的）。
 *
 * 用法：APP=http://127.0.0.1:3266 node tmp/probe-392-iab.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const CDP = 9392;
const APP = process.env.APP ?? 'http://127.0.0.1:3266';
const OUT = 'F:/yuedu_PC/tmp/r392ui';
mkdirSync(OUT, { recursive: true });
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(
  SHELL,
  [`--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--window-size=1440,1100', 'about:blank'],
  { stdio: 'ignore' },
);

let ws;
let msgId = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
const wait = async (expr, ms = 30000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      if (await evaluate(expr)) return true;
    } catch {
      /* 页面切换中 */
    }
    await sleep(300);
  }
  return false;
};
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64'));
  console.log(`  📷 ${OUT}/${name}.png`);
}

const check = [];
const ok = (name, pass, extra = '') => {
  check.push([name, !!pass]);
  console.log(`  ${pass ? '✅' : '❌'} ${name}${extra ? '  ' + extra : ''}`);
};

async function main() {
  for (let i = 0; i < 60; i += 1) {
    try {
      await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json();
      break;
    } catch {
      await sleep(300);
    }
  }
  const target = await (await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => {
    ws.onopen = r;
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error)));
      else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');

  await send('Page.navigate', { url: `${APP}/#/discovery/rss?t=${Date.now()}` });
  // 源列表要等 API 回来（485 源的首次加载可能十几秒）—— 轮询而不是死等
  const listed = await wait("document.querySelectorAll('.src-list .src-row').length > 0", 45000);
  console.log('源列表出现:', listed);
  await sleep(800);

  // 目标源名里有个特色字 U+A1F4（组合符太多，用搜索框按它筛最稳）
  await evaluate(`(() => {
    const inp = document.querySelector('.disc-search');
    if (!inp) return false;
    inp.value = '\uA1F4';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(1800);
  const row = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.src-list .src-row')];
    const hit = rows.find((r) => (r.textContent || '').includes('\uA1F4'));
    if (!hit) return { found: false, total: rows.length, sample: rows.slice(0, 10).map((r) => (r.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 18)) };
    hit.scrollIntoView(); hit.click();
    return { found: true, name: (hit.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 30) };
  })()`);
  console.log('选中源:', JSON.stringify(row));
  await sleep(2500);

  const loginOpened = await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /^\\s*(登录|已登录)\\s*$/.test(x.textContent || ''));
    if (!b) return false;
    b.click(); return true;
  })()`);
  console.log('点开登录按钮:', loginOpened);
  await sleep(3000);

  // 点「✐密钥✐」按钮（loginUi 里的 button 行 → action my()）
  const btnClicked = await evaluate(`(() => {
    const b = [...document.querySelectorAll('button.lg-btn')].find((x) => (x.textContent || '').includes('密钥'));
    if (!b) return { ok: false, btns: [...document.querySelectorAll('button.lg-btn')].map((x) => (x.textContent || '').trim()) };
    b.click(); return { ok: true, label: (b.textContent || '').trim() };
  })()`);
  console.log('点「密钥」按钮:', JSON.stringify(btnClicked));

  const iabShown = await wait("!!document.querySelector('.iab')", 40000);
  console.log('\n=== A. 内置浏览器（不是服务端 Chromium 窗口）===');
  ok('点击「密钥」后出现 .iab 应用内浏览器', iabShown);
  if (iabShown) {
    const info = await evaluate(`(() => {
      const box = document.querySelector('.iab');
      const url = document.querySelector('.iab-url');
      const btns = [...box.querySelectorAll('.iab-btn')].map((b) => (b.textContent || '').trim());
      return { url: url ? url.value : '', btns, frameSrc: !!document.querySelector('.iab-frame:not([srcdoc])') };
    })()`);
    console.log('  ' + JSON.stringify(info));
    ok('地址栏是源给的 miyao.html', String(info.url).includes('miyao.html'), info.url.slice(0, 60));
    ok('前进/后退/刷新三个按钮都在', ['←', '→', '⟳'].every((t) => info.btns.includes(t)), JSON.stringify(info.btns));
    await shot('01-inapp-browser');
  }

  // B. 地址栏输入源作者那种 data: 内联页
  const html = '<h1>书源更新</h1><a href="legado://import/bookSource?src=https%3A%2F%2Fexample.com%2Fa.json">导入书源</a>';
  const dataUrl = 'data:text/html;base64,' + Buffer.from(html, 'utf8').toString('base64');
  await evaluate(`(() => {
    const inp = document.querySelector('.iab-url');
    if (!inp) return false;
    inp.value = ${JSON.stringify(dataUrl)};
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return true;
  })()`);
  await sleep(1500);
  const docInfo = await evaluate(`(() => {
    const f = document.querySelector('.iab-frame');
    if (!f) return { frame: false };
    const sd = f.getAttribute('srcdoc') || '';
    return { frame: true, hasSrcdoc: !!sd, len: sd.length, decoded: sd.includes('书源更新'), bridge: sd.includes('yueduNav') };
  })()`);
  console.log('\n=== B. 源内联 data: 页面走壳层 srcdoc + 导航桥 ===');
  console.log('  ' + JSON.stringify(docInfo));
  ok('data: 页面渲染为 srcdoc（不是直接塞给 iframe src）', docInfo.hasSrcdoc);
  ok('srcdoc 含解码后的中文内容（UTF-8 还原正确）', docInfo.decoded);
  ok('srcdoc 含壳层导航桥 yueduNav（导入链接才有人接）', docInfo.bridge);
  await shot('02-inapp-data-page');

  // C. 模拟导航桥上报 legado:// ⇒ 导入对话框必须弹出
  await evaluate(`window.postMessage({yueduNav:{url:'legado://import/bookSource?src=https%3A%2F%2Fexample.com%2Fa.json',kind:'legado'}}, '*')`);
  const dlgShown = await wait(`(() => { const d = document.querySelector('.dlg.card'); return !!d && (d.textContent || '').includes('导入源'); })()`, 8000);
  console.log('\n=== C. 「导入书源」链路（message → 派发器 → 导入对话框）===');
  ok('内置浏览器里点导入链接 ⇒ 导入对话框弹出', dlgShown);
  await shot('03-import-dialog-from-iab');

  console.log('\n=== 判定 ===');
  const bad = check.filter(([, p]) => !p).length;
  console.log(bad === 0 ? '\nALL PASS' : `\n${bad} 项失败`);

  chrome.kill();
  process.exit(bad === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('探针失败:', e.message);
  chrome.kill();
  process.exit(1);
});
