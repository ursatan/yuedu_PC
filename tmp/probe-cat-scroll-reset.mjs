/**
 * ③ 验证：**切换分类后，内容区滚动条应回顶**（2026-09-24）。
 *
 * 修复前（用户实测）：卡片重新加载了，但 `.content-scroll` 的 `scrollTop` 仍停在底部。
 * 判据：滚到底（scrollTop > 0）→ 点另一个分类 chip → 等加载 → **scrollTop 应 ≈ 0**。
 *
 * 用法：node tmp/probe-cat-scroll-reset.mjs ['源名片段'] [首屏等待ms]
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9226;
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
  const sc = document.querySelector('.content-scroll');
  return {
    scrollTop: Math.round(sc?.scrollTop || 0),
    cards: document.querySelectorAll('.poster-wrap').length,
    cnt: (document.querySelector('.m-cnt')?.textContent || '').trim(),
    onChip: (document.querySelector('.cs-track .cs-chip.on')?.textContent || '').trim(),
  };
})()`;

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
  console.log('选源:', picked || '(未命中，沿用默认源)');
  if (picked) await sleep(15000);

  // 1) 先滚到底
  await evaluate(`(() => { const el = document.querySelector('.content-scroll'); if (el) el.scrollTop = el.scrollHeight; return 1; })()`);
  await sleep(2500);
  const before = await evaluate(READ);
  console.log('滚到底后      :', JSON.stringify(before));

  // 2) 点另一个分类 chip（非当前选中）
  const clicked = await evaluate(`(() => {
    const chips = [...document.querySelectorAll('.cs-track .cs-chip')];
    const other = chips.find((c) => !c.classList.contains('on'));
    if (!other) return '';
    other.click();
    return (other.textContent || '').trim();
  })()`);
  console.log('点击分类 chip :', clicked || '(没有可切的分组 chip)');
  if (!clicked) {
    console.log('⚠️ 当前源该分组下只有一个分类，测不出切换');
  }
  await sleep(6000);
  const after = await evaluate(READ);
  console.log('切分类后      :', JSON.stringify(after));
  console.log('-'.repeat(84));
  console.log(`scrollTop ${before.scrollTop} → ${after.scrollTop}（分类 ${JSON.stringify(before.onChip)} → ${JSON.stringify(after.onChip)}）`);
  console.log(
    clicked
      ? after.scrollTop <= 2
        ? '✅ 切分类后滚动条已回顶'
        : `❌ 切分类后滚动条仍在 ${after.scrollTop}（应回 0）`
      : '（本次未发生分类切换，结论不成立）',
  );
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
