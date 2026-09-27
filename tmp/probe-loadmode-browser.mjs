/**
 * ① 浏览器侧 A/B：**封面洪峰会不会拖慢 `/api/run`（详情/目录）**（CDP）。
 *
 * 与 `probe-latency-ab.mjs`（服务端信号量排队）互补：这里量的是**浏览器同源连接限制**
 * （HTTP/1.1 对单 origin 默认 6 条连接）—— 发现页一屏几十张封面会把 6 条连接占住，
 * 用户这时点卡片，`/api/run` 要等连接空出来；若同时还有服务器端 FIFO 信号量，
 * 两段排队叠加，观感就是「像等分类加载完才处理点击」。
 *
 * 做法（**两轮、同一页面、关闭缓存**）：
 *   第 1 轮 现状：卡片一出现就发 detail（封面是 `loading="lazy"`，只拉可见的几张）
 *   第 2 轮 旧行为：卡片出现后把 `img.loading` 全改成 `eager`（Chromium 立刻补发起）
 *                   —— 复现「一屏封面全 eager」的旧形态，再发同一个 detail
 * 结构性指标 = 「起手后 3s 内发起的 `/api/proxy` 请求数」；detail 耗时只作量级参考
 * （同一条源自身就能在 2.8s~4.4s 之间抖，别拿它当验收依据 —— 确定性证据在
 * `packages/core/src/__tests__/net-priority.test.ts`）。
 *
 * ⚠️ 踩过的坑：一开始在测量**开始前**统计「在飞封面」，可此刻它们还没结束、不在 `reqs` 里
 * ⇒ 永远读到 0，「洪峰中 0 个在飞封面」骗了自己好几轮。现在统一「先记时刻 t，测量完再回算」。
 *
 * 用法：APP=http://127.0.0.1:3401 node tmp/probe-loadmode-browser.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9241;
const APP = process.env.APP ?? 'http://127.0.0.1:3401';
const API = `${APP}/api`;
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

// ---- 先定好「要量的那个请求」（源 + 条目），浏览器里用同一份参数发 ----
const src = (await (await fetch(`${API}/sources?kind=legado`)).json()).sources
  .filter((s) => s.state.enabled && s.state.exploreEnabled && s.hasExplore !== false)[0];
const home = await (await fetch(`${API}/run`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sourceId: src.id, action: 'home' }),
  signal: AbortSignal.timeout(120000),
})).json();
let item = (home.items ?? [])[0];
if (!item) {
  const g = home.filters?.[0];
  const o = g?.options?.find((x) => x.value && !x.header && (!x.kind || x.kind === 'url'));
  const cat = await (await fetch(`${API}/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: src.id, action: 'category', filters: { [g.key]: o.value } }),
    signal: AbortSignal.timeout(120000),
  })).json();
  item = (cat.items ?? [])[0];
}
console.log(`测量目标：${src.name} · 条目「${item?.title}」`);

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
/** 已结束的请求（含 start/end 毫秒） */
const reqs = [];
/** 仍在飞的请求 requestId → {url,start} */
const inFlight = new Map();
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
const nowMs = () => Date.now();
const allProxy = () => [...reqs, ...[...inFlight.values()]].filter((r) => r.url.includes('/api/proxy'));

/** 时刻 t 起 `ms` 内**发起过**的 `/api/proxy` 请求数（已结束 + 仍在飞一起算） */
const proxyStartedBetween = (t, ms) => allProxy().filter((r) => r.start >= t && r.start < t + ms).length;
/** 当前仍在飞的 `/api/proxy` 数 */
const proxyOpenNow = () => allProxy().filter((r) => !r.end).length;

/** 在页面里发一次 detail，返回耗时 + 章节数 */
const measureDetail = (label) => evaluate(`(async () => {
  const t0 = performance.now();
  const r = await fetch('/api/run', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: ${JSON.stringify(src.id)}, action: 'detail', id: ${JSON.stringify(JSON.stringify(item.payload))} }),
  });
  const j = await r.json();
  return { ms: Math.round(performance.now() - t0), chapters: (j.chapters || []).length, ok: r.ok };
})()`).then((r) => ({ label, ...r }));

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
    if (m.method === 'Network.requestWillBeSent') inFlight.set(m.params.requestId, { url: m.params.request.url, start: nowMs() });
    if (m.method === 'Network.loadingFinished' || m.method === 'Network.loadingFailed') {
      const r = inFlight.get(m.params.requestId);
      if (r) { reqs.push({ ...r, end: nowMs() }); inFlight.delete(m.params.requestId); }
    }
  };
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');
  // 关键：关缓存 —— 否则第 2 轮（eager）直接命中 HTTP 缓存，造不出洪峰，对照就假了
  await send('Network.setCacheDisabled', { cacheDisabled: true });

  /**
   * 一轮完整测量：开页 → 卡片出现 →（可选）把封面强制 eager → 立刻发一次 detail。
   *
   * 为什么要「强制 eager」这一对照：懒加载生效后，卡片一出现只会有**可见的**几张封面在拉，
   * 量出来自然不比静置差 —— 那样说明不了「旧行为有多糟」。把 `img.loading = 'eager'` 一改，
   * 未开始加载的封面**立刻全部发起**（Chromium 行为），就在同一个页面、同一条网络上复现旧形态。
   */
  async function round(label, forceEager) {
    await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/books` });
    for (let i = 0; i < 400; i += 1) {
      const n = await evaluate(`document.querySelectorAll('.pcard').length`).catch(() => 0);
      if (n > 0) break;
      await sleep(100);
    }
    const dom = await evaluate(`(() => {
      const imgs = [...document.querySelectorAll('.pcard img')];
      return { cards: document.querySelectorAll('.pcard').length, imgs: imgs.length,
               lazy: imgs.filter((i) => i.loading === 'lazy').length };
    })()`);
    if (forceEager) {
      await evaluate(`(() => { [...document.querySelectorAll('.pcard img')].forEach((i) => { i.loading = 'eager'; }); return 1; })()`);
      await sleep(300); // 让被唤醒的封面真正进到网络层
    }
    const t0 = nowMs();
    const detail = await measureDetail(label);
    const flood = proxyStartedBetween(t0, 3000);
    console.log(`  ${label}：detail ${detail.ms}ms · 章节 ${detail.chapters} · 起手后 3s 内封面请求 ${flood} 个 · DOM ${JSON.stringify(dom)}`);
    return { label, ms: detail.ms, flood, dom };
  }

  const lazyRound = await round('现状（封面懒加载）', false);

  // 等静置（连续 1.5s 无在飞封面）后量一次「无干扰基线」
  let quietSince = 0;
  for (let i = 0; i < 300; i += 1) {
    await sleep(250);
    if (proxyOpenNow() === 0) { quietSince += 250; if (quietSince >= 1500) break; } else quietSince = 0;
  }
  const idleState = await evaluate(`(() => {
    const imgs = [...document.querySelectorAll('.pcard img')];
    return { cards: document.querySelectorAll('.pcard').length, imgs: imgs.length,
             lazy: imgs.filter((i) => i.loading === 'lazy').length,
             complete: imgs.filter((i) => i.complete && i.naturalWidth > 0).length };
  })()`);
  const quiet = await measureDetail('静置后');
  console.log(`  静置后：detail ${quiet.ms}ms · 章节 ${quiet.chapters} · DOM ${JSON.stringify(idleState)}`);

  const eagerRound = await round('旧行为（强制 eager）', true);

  /**
   * --- D. 用户感知指标：**「点卡片 → 有反馈」要多久** ---
   *
   * 用户的抱怨原话是「点了卡片之后像在等分类加载完」。数据层面 unavoidable（源本身 3~6s），
   * 但只要**浮层立刻出现**，观感就从「点了没反应」变成「已经在加载」。
   * 这里量两个时刻：① `.se-mask`（浮层）出现；② `.rd-ch`（目录项）出现。
   */
  const feedback = await evaluate(`(async () => {
    const t0 = performance.now();
    const c = document.querySelector('.pcard');
    if (!c) return null;
    (c.querySelector('.poster-wrap') || c).click();
    const waitFor = (fn, ms) => new Promise((res) => {
      const iv = setInterval(() => {
        if (fn()) { clearInterval(iv); res(Math.round(performance.now() - t0)); }
        else if (performance.now() - t0 > ms) { clearInterval(iv); res(-1); }
      }, 16);
    });
    const overlayAt = await waitFor(() => !!document.querySelector('.se-mask'), 8000);
    const tocAt = await waitFor(() => document.querySelectorAll('.se-mask .rd-ch').length > 0, 40000);
    return { overlayAt, tocAt };
  })()`);
  console.log(`  点卡片 → 浮层出现 ${feedback?.overlayAt}ms · 目录出现 ${feedback?.tocAt}ms`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /关闭/.test(x.textContent)); if (b) b.click(); return 1; })()`);
  await sleep(500);

  // --- 正文/图片：打开第一章看正文图片是否懒加载 ---
  await evaluate(`(() => { const c = document.querySelector('.pcard'); (c.querySelector('.poster-wrap') || c).click(); return 1; })()`);
  for (let i = 0; i < 400; i += 1) {
    const n = await evaluate(`document.querySelectorAll('.se-mask .rd-ch').length`).catch(() => 0);
    if (n > 0) break;
    await sleep(100);
  }
  await evaluate(`(() => { const it = document.querySelector('.se-mask .rd-ch'); if (it) it.click(); return 1; })()`);
  await sleep(3500);
  const readerDom = await evaluate(`(() => {
    const imgs = [...document.querySelectorAll('.se-mask .rd-comic img')];
    return { paragraphs: document.querySelectorAll('.se-mask .rd-content p').length,
             imgs: imgs.length, lazy: imgs.filter(i => i.loading === 'lazy').length };
  })()`);
  console.log('  正文区 DOM:', JSON.stringify(readerDom));

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/loadmode.png`, Buffer.from(shot.data, 'base64'));

  console.log('\n===== 结论 =====');
  console.log(JSON.stringify({
    '现状(懒加载)_detailMs': lazyRound.ms,
    '现状_3s内封面请求': lazyRound.flood,
    '旧行为(强制eager)_detailMs': eagerRound.ms,
    '旧行为_3s内封面请求': eagerRound.flood,
    '静置后_detailMs': quiet.ms,
    '点卡片→浮层出现ms': feedback?.overlayAt ?? null,
    '点卡片→目录出现ms': feedback?.tocAt ?? null,
    '封面img带lazy': `${idleState.lazy}/${idleState.imgs}`,
    '正文img带lazy': `${readerDom.lazy}/${readerDom.imgs}`,
    '正文段落': readerDom.paragraphs,
  }, null, 1));
  console.log('注：detailMs 受站点自身抖动支配（同一源可见 2.8s~4.4s），只看量级；');
  console.log('    确定性证据 = 「3s 内封面请求数」（结构性）+ packages/core/src/__tests__/net-priority.test.ts。');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
