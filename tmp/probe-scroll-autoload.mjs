/**
 * 发现页「滚动到底自动加载」实测（2026-09-24）。
 *
 * 判据：把 `.content-scroll` 滚到底后，**卡片数应增加**（全程不点任何按钮）。
 * 修复前：IO 与 scroll 都接到 `fillViewport`（有滚动条即 break）⇒ 滚动后项数不变、必须手点。
 *
 * 用法：node tmp/probe-scroll-autoload.mjs ['源名片段'] [首屏等待ms]
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9225;
const APP = 'http://127.0.0.1:3000/#/discovery/books';
const FRAG = process.argv[2] ?? '七猫四合一';
const WAIT = Number(process.argv[3] ?? 16000);
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(
  SHELL,
  [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--window-size=1400,900', 'about:blank'],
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

const READ = `(() => {
  const cnt = document.querySelector('.m-cnt')?.textContent?.trim() || '(无)';
  const cards = document.querySelectorAll('.poster-wrap').length;
  const btn = document.querySelector('.load-more button')?.textContent?.trim() || '';
  const more = document.querySelector('.load-more span')?.textContent?.trim() || '';
  const sc = document.querySelector('.content-scroll');
  return { cnt, cards, btn: btn.slice(0, 26), more: more.slice(0, 18), sh: sc?.scrollHeight || 0, st: Math.round(sc?.scrollTop || 0), ch: sc?.clientHeight || 0 };
})()`;
const SCROLL_BOTTOM = `(() => { const el = document.querySelector('.content-scroll'); if (!el) return 'no-scroller'; el.scrollTop = el.scrollHeight; return Math.round(el.scrollTop); })()`;

try {
  let info;
  for (let i = 0; i < 40; i++) {
    try {
      info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      break;
    } catch {
      await sleep(300);
    }
  }
  if (!info) throw new Error('CDP 连不上');
  const target = await (
    await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(APP)}`, { method: 'PUT' })
  ).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id).res(m.result);
      pending.delete(m.id);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(WAIT);

  const frag = JSON.stringify(FRAG);
  const picked = await evaluate(`(() => {
    const all = [...document.querySelectorAll('.left-panel *')];
    const hit = all.reverse().find((e) => e.children.length <= 2 && (e.textContent || '').includes(${frag}));
    if (!hit) return '';
    hit.click();
    return (hit.textContent || '').trim().slice(0, 22);
  })()`);
  console.log(`选源: ${picked || '(未命中，沿用默认源)'}`);
  if (picked) await sleep(14000);

  const a = await evaluate(READ);
  console.log('首屏       :', JSON.stringify(a));
  if (!a.btn && !a.more) {
    console.log('⚠️ 当前源没有「加载下一页」⇒ hasMore=false，本探针测不出翻页（先换个多页的源）');
  }
  const s1 = await evaluate(SCROLL_BOTTOM);
  console.log(`滚动到底 → scrollTop=${s1}`);
  await sleep(5000);
  const b = await evaluate(READ);
  console.log('滚到底后   :', JSON.stringify(b));
  const s2 = await evaluate(SCROLL_BOTTOM);
  await sleep(5000);
  const c = await evaluate(READ);
  console.log('再滚一次后 :', JSON.stringify(c));
  console.log('-'.repeat(88));
  console.log(`卡片数 ${a.cards} → ${b.cards} → ${c.cards}`);
  console.log(b.cards > a.cards ? '✅ 滚动到底**自动加载**生效（全程未点按钮）' : '❌ 滚动后卡片数未增加');
} catch (e) {
  console.log('★ 探针异常:', String(e && e.message ? e.message : e).slice(0, 200));
} finally {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  chrome.kill();
}
