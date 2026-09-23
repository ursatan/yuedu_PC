/**
 * 发现页分类区**状态 dump**（2026-09-23）：不信截图，直接读页面 DOM。
 * 用法：node tmp/probe-explore-dump.mjs [源名片段] [等待毫秒]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9223;
const FRAG = process.argv[2] ?? '七猫四合一';
const WAIT = Number(process.argv[3] ?? 15000);
const APP = 'http://127.0.0.1:3000/#/discovery/books';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--window-size=1500,1150', 'about:blank'], {
  stdio: 'ignore',
});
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
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(APP)}`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(m.error.message));
      else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1150, deviceScaleFactor: 1, mobile: false });
  const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
  mkdirSync(SHOTDIR, { recursive: true });
  async function shot(name) {
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    writeFileSync(`${SHOTDIR}/${name}.png`, Buffer.from(r.data, 'base64'));
    console.log(`  📷 ${name}.png`);
  }

  for (let i = 0; i < 40; i++) {
    if (await evaluate(`!!document.querySelector('.src-list .src-row')`).catch(() => false)) break;
    await sleep(400);
  }
  console.log('页面 URL =', await evaluate('location.href'));

  const clickRes = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.src-list .src-row')];
    const r = rows.find((e) => e.textContent.includes(${JSON.stringify(FRAG)}));
    if (!r) return 'NOT_FOUND';
    r.click();
    return 'CLICKED:' + r.textContent.trim().slice(0, 30);
  })()`);
  console.log('点击源 =', clickRes);
  console.log(`等待 ${WAIT}ms 让 home 返回…`);
  await sleep(WAIT);

  const dump = await evaluate(`(() => {
    const h = document.querySelector('.right-head h3');
    const tb = document.querySelector('.cat-toolbar');
    const tabs = [...document.querySelectorAll('.cat-toolbar .tb-group')].map((e) => e.textContent.trim());
    const ctrls = [...document.querySelectorAll('.cat-toolbar .tb-chip')].filter((e) => !e.classList.contains('tb-group'))
      .map((e) => (e.tagName === 'SELECT' ? 'select(' + [...e.options].length + ')' : e.textContent.trim() || e.placeholder));
    const chips = [...document.querySelectorAll('.cs-track .cs-chip')].map((e) => e.textContent.trim());
    return {
      header: h ? h.textContent.trim() : null,
      srcOn: (document.querySelector('.src-row.on') || {}).textContent ? document.querySelector('.src-row.on').textContent.trim().slice(0, 30) : null,
      toolbarHTMLlen: tb ? tb.outerHTML.length : 0,
      tabs,
      ctrls,
      chipCount: chips.length,
      chipsHead: chips.slice(0, 6),
      err: (document.querySelector('.err-text') || {}).textContent || null,
    };
  })()`);
  console.log(JSON.stringify(dump, null, 1));
  await shot('dump-默认');

  if (dump.tabs.length > 1) {
    for (let i = 1; i < dump.tabs.length; i++) {
      await evaluate(`document.querySelectorAll('.cat-toolbar .tb-group')[${i}].click()`);
      await sleep(300);
      const c = await evaluate(`[...document.querySelectorAll('.cs-track .cs-chip')].map((e) => e.textContent.trim())`);
      console.log(`  分组[${i}]「${dump.tabs[i]}」→ chip=${c.length} 前3=${JSON.stringify(c.slice(0, 3))}`);
      await shot(`dump-分组${i}`);
    }
  }
} catch (e) {
  console.error('失败:', String((e && e.message) || e));
  process.exitCode = 1;
} finally {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  chrome.kill();
}
