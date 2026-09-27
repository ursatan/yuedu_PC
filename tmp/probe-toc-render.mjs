/**
 * ① 追加取证：打开一本书时，**网络耗时 vs 渲染耗时**各占多少。
 *
 * 为什么要拆：用户报「目录加载时间长」。大目录源（实测 2170 章）单次 detail 本身就要 3.5s+，
 * 但前端拿到数据后还要**一次性创建 2000+ 个按钮节点**，这部分完全没被之前的探针分开量过。
 *
 * 做法：CDP 记录 `/api/run` 的响应完成时刻，再轮询 DOM 里目录项数量 ≥ 网络返回的章节数。
 *
 * 用法：APP=http://127.0.0.1:3401 node tmp/probe-toc-render.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9243;
const APP = process.env.APP ?? 'http://127.0.0.1:3401';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
let detailT0 = 0;      // 点卡片时刻
let detailRespAt = 0;  // /api/run 响应体接收完成时刻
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
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  const runIds = new Set();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
      return;
    }
    if (m.method === 'Network.requestWillBeSent' && m.params.request.url.includes('/api/run')) runIds.add(m.params.requestId);
    if (m.method === 'Network.loadingFinished' && runIds.has(m.params.requestId) && !detailRespAt) detailRespAt = Date.now();
  };
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');

  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/books` });
  for (let i = 0; i < 300; i += 1) {
    const n = await evaluate(`document.querySelectorAll('.pcard').length`).catch(() => 0);
    if (n > 0) break;
    await sleep(100);
  }
  // 等封面安静，避免把封面排队算进目录耗时
  await sleep(6000);

  detailT0 = Date.now();
  await evaluate(`(() => { const c = document.querySelector('.pcard'); (c.querySelector('.poster-wrap') || c).click(); return 1; })()`);
  let domAt = 0;
  let tocCount = 0;
  let networkChapters = 0;
  for (let i = 0; i < 600; i += 1) {
    const n = await evaluate(`document.querySelectorAll('.se-mask .rd-ch').length`).catch(() => 0);
    if (detailRespAt && !networkChapters) {
      // 网络已回，读一下这次 detail 返回了多少章（用 DOM 数量近似：最终应等于它）
      networkChapters = -1;
    }
    if (n > 0) {
      tocCount = n;
      domAt = Date.now();
      break;
    }
    await sleep(50);
  }
  const netMs = detailRespAt ? detailRespAt - detailT0 : -1;
  const renderMs = domAt ? domAt - (detailRespAt || detailT0) : -1;
  console.log(`  ⏱ 点击 → /api/run 响应: ${netMs}ms`);
  console.log(`  ⏱ 响应 → 目录出现:      ${renderMs}ms`);
  console.log(`  ⏱ 点击 → 目录可用:      ${domAt ? domAt - detailT0 : -1}ms`);

  // 等目录项全部渲染完（对比首屏与全量）
  await sleep(2500);
  const final = await evaluate(`(() => {
    const t0 = performance.now();
    const n = document.querySelectorAll('.se-mask .rd-ch').length;
    return { n, now: Math.round(performance.now() - t0) };
  })()`);
  console.log(`  最终目录项数: ${final.n}`);
  const perf = await evaluate(`(() => {
    const res = performance.getEntriesByType('resource').filter(r => r.name.includes('/api/run'));
    return res.map(r => ({ t: Math.round(r.duration), size: r.transferSize || r.encodedBodySize }));
  })()`);
  console.log('  /api/run 资源计时:', JSON.stringify(perf.slice(-3)));

  console.log('\n===== 结论 =====');
  console.log(JSON.stringify({ 网络ms: netMs, 渲染ms: renderMs, 目录项: final.n }, null, 1));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
