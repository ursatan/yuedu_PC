/**
 * ① 「加载模式」取证 + 优化前后对照（CDP）。
 *
 * 用户报：在分类内容卡片还在加载时点某张卡片 → 详情/目录要等很久，感觉「像等分类加载完才处理点击」。
 *
 * 本探针量化三件事：
 *   1. 发现页渲染了多少张卡片、浏览器实际发了多少个封面请求（判断有没有懒加载）；
 *   2. **点击时刻**同时在飞的 `/api/proxy` 有多少（= 抢占了服务器与浏览器的连接槽）；
 *   3. 从「点卡片」到「目录出现」的真实耗时，以及一次裸 `/api/run detail` 的耗时。
 *
 * 用法：APP=http://127.0.0.1:3401 node tmp/probe-loadmode.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9241;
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
/** url → [{ start, end }] */
const reqs = [];
const inFlight = new Map(); // requestId → {url, start}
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
const now = () => Date.now();
function proxyStats(t) {
  const all = reqs.filter((r) => r.url.includes('/api/proxy'));
  const inflight = all.filter((r) => r.start <= t && (r.end === 0 || r.end > t));
  const runAll = reqs.filter((r) => r.url.includes('/api/run'));
  return {
    proxyStarted: all.length,
    proxyInFlight: inflight.length,
    proxyDone: all.filter((r) => r.end > 0).length,
    runStarted: runAll.length,
  };
}

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
      return;
    }
    if (m.method === 'Network.requestWillBeSent') {
      inFlight.set(m.params.requestId, { url: m.params.request.url, start: now() });
    }
    if (m.method === 'Network.loadingFinished' || m.method === 'Network.loadingFailed') {
      const r = inFlight.get(m.params.requestId);
      if (r) { reqs.push({ ...r, end: now() }); inFlight.delete(m.params.requestId); }
    }
  };
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');

  // ---- 场景 A：进入发现页，卡片一出现就点第一张（模拟用户「加载中点卡片」）----
  console.log('\n===== 场景 A：卡片出现后立刻点（模拟加载中点卡片）=====');
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/books` });
  // 等第一张卡片出现（最多 20s）
  let appeared = 0;
  for (let i = 0; i < 200; i += 1) {
    const n = await evaluate(`document.querySelectorAll('.pcard').length`).catch(() => 0);
    if (n > 0) { appeared = i * 100; break; }
    await sleep(100);
  }
  console.log(`  首张卡片出现耗时 ≈ ${appeared}ms`);
  const atClick = proxyStats(now());
  console.log('  点击前一刻网络状态:', JSON.stringify(atClick));
  const gridNow = await evaluate(`(() => ({
    cards: document.querySelectorAll('.pcard').length,
    imgs: document.querySelectorAll('.pcard img').length,
    lazy: [...document.querySelectorAll('.pcard img')].filter(i => i.loading === 'lazy').length,
  }))()`);
  console.log('  此刻 DOM:', JSON.stringify(gridNow));

  // 点第一张卡片（poster-wrap 上绑的是详情），计到目录出现
  const t0 = now();
  await evaluate(`(() => {
    const c = document.querySelector('.pcard');
    (c.querySelector('.poster-wrap') || c).click();
    return 1;
  })()`);
  let tocMs = -1;
  for (let i = 0; i < 400; i += 1) {
    const n = await evaluate(`document.querySelectorAll('.se-mask .rd-ch').length`).catch(() => 0);
    if (n > 0) { tocMs = now() - t0; break; }
    await sleep(100);
  }
  const atToc = proxyStats(now());
  console.log(`  ⏱ 点卡片 → 目录出现: ${tocMs < 0 ? '超时(>40s)' : tocMs + 'ms'}`);
  console.log('  目录出现时的网络状态:', JSON.stringify(atToc));
  const tocN = await evaluate(`document.querySelectorAll('.se-mask .rd-ch').length`);
  console.log(`  目录条目数: ${tocN}`);

  // 等封面全部落定，再看一次总量
  await sleep(6000);
  const settled = proxyStats(now());
  console.log('  静置后网络状态:', JSON.stringify(settled));
  const lazyAll = await evaluate(`(() => {
    const imgs = [...document.querySelectorAll('.pcard img')];
    return { total: imgs.length, lazy: imgs.filter(i => i.loading === 'lazy').length, complete: imgs.filter(i => i.complete && i.naturalWidth > 0).length };
  })()`);
  console.log('  封面图状态:', JSON.stringify(lazyAll));

  // ---- 场景 B：裸 /api/run detail 的耗时（在页面里发，量真实排队）----
  console.log('\n===== 场景 B：页面内裸发 detail 请求耗时 =====');
  const detailMs = await evaluate(`(async () => {
    const s = await (await fetch('/api/sources?kind=legado')).json();
    return 'skip';
  })()`).catch(() => 'skip');
  console.log('  (跳过：场景 A 已给出真实用户路径的耗时)');

  // ---- 场景 C：正文/图片：打开第一章，数图片请求 ----
  console.log('\n===== 场景 C：正文/图片加载 =====');
  const before = reqs.filter((r) => r.url.includes('/api/proxy')).length;
  await evaluate(`(() => {
    const it = document.querySelector('.se-mask .rd-ch');
    if (it) it.click();
    return 1;
  })()`);
  await sleep(1200);
  let contentMs = -1;
  const tc = now();
  for (let i = 0; i < 200; i += 1) {
    const ok = await evaluate(`document.querySelectorAll('.se-mask .rd-content p, .se-mask .rd-comic img').length`).catch(() => 0);
    if (ok > 0) { contentMs = now() - tc; break; }
    await sleep(100);
  }
  console.log(`  ⏱ 点目录项 → 正文出现: ${contentMs < 0 ? '超时/不适用' : contentMs + 'ms'}`);
  await sleep(4000);
  const after = reqs.filter((r) => r.url.includes('/api/proxy'));
  const paras = await evaluate(`document.querySelectorAll('.se-mask .rd-content p').length`);
  const imgsInReader = await evaluate(`(() => {
    const imgs = [...document.querySelectorAll('.se-mask .rd-comic img')];
    return { total: imgs.length, lazy: imgs.filter(i => i.loading === 'lazy').length };
  })()`);
  console.log(`  正文段落数: ${paras} · 正文图片: ${JSON.stringify(imgsInReader)}`);
  console.log(`  打开正文后新增 /api/proxy 请求: ${after.length - before}`);

  console.log('\n===== 结论数据 =====');
  console.log(JSON.stringify({
    firstCardMs: appeared,
    atClickProxyInFlight: atClick.proxyInFlight,
    toTocMs: tocMs,
    proxyStartedTotal: settled.proxyStarted,
    gridImgs: lazyAll,
    readerImgs: imgsInReader,
    readerProxyDelta: after.length - before,
  }, null, 1));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
