/**
 * HLS 播放失败的**浏览器侧**取证：捕获 hls.js 错误 + 失败的网络请求 + 播放是否停滞。
 *
 * 为什么必须到浏览器里看：CORS / 原生编解码 / MSE 这些 `node` 验不到（见交接文档 §4.5）；
 * 而 hls.js 的 fatal error 只说 `fragLoadTimeOut`，**不会说是哪个 URL 超时** ——
 * 必须同时抓 `Network.loadingFailed` / `Network.responseReceived` 才能定位。
 *
 * 用法：node tmp/probe-hls-live.mjs <cms|legado> <源名关键字> [剧集下标]
 *   例：node tmp/probe-hls-live.mjs cms 黄色仓库
 *       node tmp/probe-hls-live.mjs legado 麻豆
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const MODE = process.argv[2] ?? 'cms';
const KW = process.argv[3] ?? '黄色仓库';
const EP = Number(process.argv[4] ?? 0);
const PORT = 9232;
const APP = process.env.APP ?? 'http://127.0.0.1:3399';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

const consoleMsgs = [];
const netFail = [];
const mediaResponses = [];

const chrome = spawn(
  SHELL,
  [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required', '--window-size=1440,1000', 'about:blank'],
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
const api = async (b, ms = 120000) => {
  const r = await fetch(`${APP}/api/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b), signal: AbortSignal.timeout(ms),
  });
  return r.json();
};

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(`${APP}/`)}`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(m.error.message)); else res(m.result);
      return;
    }
    if (m.method === 'Runtime.consoleAPICalled') {
      const txt = (m.params.args ?? []).map((a) => String(a.value ?? a.description ?? '')).join(' ');
      if (/hls|error|HLS|frag|level|media/i.test(txt)) consoleMsgs.push(txt.slice(0, 220));
    }
    if (m.method === 'Network.loadingFailed') {
      netFail.push(`${String(m.params.errorText ?? '')} | canceled=${m.params.canceled} | ${String(m.params.type ?? '')}`);
    }
    if (m.method === 'Network.responseReceived') {
      const u = m.params.response?.url ?? '';
      if (/\.ts|\.m3u8|\.key|proxy/i.test(u)) {
        const ct = String(m.params.response?.headers?.['content-type'] ?? m.params.response?.mimeType ?? '');
        mediaResponses.push(`${m.params.response.status} ${ct} ${u.slice(0, 110)}`);
      }
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');

  if (MODE === 'legado') {
    // 直接注入书架条目（避开搜索）
    const srcs = (await (await fetch(`${APP}/api/sources?kind=legado`)).json()).sources;
    const s = srcs.find((x) => (x.name ?? '').includes(KW));
    const sr = await api({ sourceId: s.id, action: 'search', keyword: '', page: 1 });
    const it = (sr.items ?? [])[0];
    await evaluate(`(() => {
      const payload = ${JSON.stringify(it.payload)};
      localStorage.setItem('yuedu-bookshelf', JSON.stringify([{ key: 'k', sourceId: ${JSON.stringify(s.id)}, payload, title: 't', kind: 'book', updatedAt: Date.now() }]));
      return 1;
    })()`);
    await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/shelf` });
    await sleep(7000);
    await evaluate(`(() => { const b=[...document.querySelectorAll('button.cover-btn')].find(x=>/开始|继续/.test(x.textContent))??document.querySelector('button.cover-btn'); b&&b.click(); return !!b; })()`);
    await sleep(16000);
  } else {
    /**
     * 走**观看历史 → 影视库**这条路开详情浮窗。
     *
     * 为什么不走「影院发现页点卡片」：影院发现页的分类内容是**站点实时**的，
     * 实测多个源当前分类返回 0 条（`该分类没有内容`）⇒ 探针会因站点波动误报。
     * 观看历史同样走 `vod.openDetail` → `VDetailOverlay` → `PlayerOverlay`，**链路完全一致**，
     * 但条目来自我们注入的 payload，稳定可复现。
     */
    const srcs = (await (await fetch(`${APP}/api/sources`)).json()).sources;
    const s = srcs.find((x) => x.kind === 'maccms' && (x.name ?? '').includes(KW));
    if (!s) throw new Error(`CMS 源未找到: ${KW}`);
    const sr = await api({ sourceId: s.id, action: 'search', keyword: '斗罗', page: 1 });
    const it = (sr.items ?? [])[0];
    if (!it) throw new Error(`${KW} 搜索无结果`);
    console.log('注入观看历史:', s.name, '|', String(it.title).slice(0, 24));
    await evaluate(`(() => {
      localStorage.setItem('yuedu-watch-history', JSON.stringify([{
        sourceId: ${JSON.stringify(s.id)}, payload: ${JSON.stringify(it.payload)},
        title: ${JSON.stringify(String(it.title).slice(0, 30))}, updatedAt: Date.now(),
      }]));
      return 1;
    })()`);
    await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/video` });
    await sleep(7000);
  }

  // 起播
  const started = await evaluate(MODE === 'legado'
    ? `(() => { const b=document.querySelector('.rd-ch'); b&&b.click(); return !!b; })()`
    : `(() => { const c=document.querySelector('.pcard > div') ?? document.querySelector('.pcard'); c&&c.click(); return 'clicked'; })()`);
  console.log('起播点击:', started);
  if (MODE === 'cms') {
    await sleep(15000);
    await evaluate(`(() => { const e=document.querySelectorAll('.vd-ep')[${EP}]; e&&e.click(); return !!e; })()`);
  }
  // 采样 25 秒播放进度（看是否停滞）
  const samples = [];
  for (let i = 0; i < 10; i += 1) {
    await sleep(2500);
    const st = await evaluate(`(() => {
      const v = document.querySelector('.pl-mask video, .mp-shell video');
      return v ? { t: Number(v.currentTime), rs: v.readyState, paused: v.paused, err: v.error ? v.error.code + ':' + v.error.message : '' , buf: v.buffered.length ? String(v.buffered.end(v.buffered.length-1).toFixed(1)) : '0' } : null;
    })()`);
    samples.push(st);
    const errText = await evaluate(`document.querySelector('.pl-err, .mp-err')?.textContent ?? ''`);
    if (errText) samples.push({ errText });
  }
  console.log('\n=== 播放采样（每 2.5s）===');
  for (const s of samples) console.log('  ', JSON.stringify(s));
  console.log('\n=== hls/错误 控制台 ===');
  for (const c of consoleMsgs.slice(-14)) console.log('  ', c);
  console.log('\n=== 失败的网络请求 ===');
  for (const f of [...new Set(netFail)].slice(0, 14)) console.log('  ', f);
  console.log('\n=== 媒体请求（最后 12 条）===');
  for (const r of mediaResponses.slice(-12)) console.log('  ', r);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/hls-${MODE}-${KW}.png`, Buffer.from(shot.data, 'base64'));
  console.log(`\n📸 tmp/ui-shots/hls-${MODE}-${KW}.png`);
} catch (e) {
  console.log('探针异常:', String(e?.message ?? e).slice(0, 300));
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  chrome.kill();
}
