/**
 * 禁漫天堂详情页「目录只剩一章」决定性实验：**渲染 vs 静态**。
 *
 * 假说（由 series JS 推出）：章节列表 = `.episode > ul > a`，而 `.episode` 在初始 HTML 里
 * 不存在 ⇒ 站点把目录改成了**客户端 JS 渲染** ⇒ 任何静态抓取（含 Legado App）都只拿到
 * `.reading`（「开始阅读」）1 项。
 *
 * 验证办法：用同一 URL、同一 Cookie 跑一只**真 Chromium**，等 JS 执行完，再数选择器命中。
 *   · 渲染后 `btn-toolbar` / `.episode ul a` 出现多个 ⇒ 站点改成 JS 渲染（**不是引擎回归**），
 *     且我们已有渲染层能力（L2 无头 Chromium）可覆盖这类源。
 *   · 渲染后仍然只有 1 个 ⇒ 与渲染无关，需回到引擎侧继续查。
 *
 * 用法：node tmp/probe-jm-render.mjs [albumId]
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9225;
const ID = process.argv[2] ?? '302227';
const URL_ = `https://comic18j-hbd.space/album/${ID}`;
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const raw = JSON.parse(readFileSync('data/sources/book-482/https___jmcomicui.net.json', 'utf8'));
const srcHeaders = JSON.parse(raw.header);
const cookie = JSON.parse(readFileSync('data/cookies.json', 'utf8'))['https___jmcomicui.net'] ?? '';

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--ignore-certificate-errors', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
let ws;
let msgId = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expression, awaitPromise = false) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}

try {
  let info;
  for (let i = 0; i < 40; i++) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  if (!info) throw new Error('CDP 连不上');
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(m.error.message)); else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  // 源 header + Cookie（与引擎抓取同一套，变量只留 Cookie 这一项）
  await send('Network.setExtraHTTPHeaders', {
    headers: { ...srcHeaders, ...(cookie ? { Cookie: cookie } : {}) },
  });

  console.log('导航到', URL_);
  await send('Page.navigate', { url: URL_ });
  for (const wait of [4000, 5000, 6000]) {
    await sleep(wait);
    const s = await evaluate(`(() => ({
      len: document.documentElement.outerHTML.length,
      btnToolbar: document.querySelectorAll('.btn-toolbar').length,
      episode: document.querySelectorAll('.episode').length,
      episodeUlA: document.querySelectorAll('.episode ul a').length,
      episodeAnyA: document.querySelectorAll('.episode a').length,
      reading: document.querySelectorAll('.reading').length,
      photoLinks: new Set([...document.querySelectorAll('a[href*="/photo/"]')].map(a => a.getAttribute('href'))).size,
      ready: document.readyState,
    }))()`);
    console.log('  ' + JSON.stringify(s));
  }

  const detail = await evaluate(`(() => {
    const inn = (sel) => { const e = document.querySelector(sel); return e ? e.innerText.replace(/\\s+/g,' ').slice(0, 400) : null; };
    const bt = [...document.querySelectorAll('.btn-toolbar')];
    const ep = [...document.querySelectorAll('.episode ul a')];
    return {
      btnToolbarCount: bt.length,
      btnToolbarFirstHtml: bt[0] ? bt[0].outerHTML.replace(/\\s+/g,' ').slice(0, 500) : null,
      episodeLinks: ep.slice(0, 10).map(a => a.innerText.trim() + ' → ' + a.getAttribute('href')),
      episodeLinkTotal: ep.length,
      episode1Inner: inn('.episode'),
    };
  })()`);
  console.log('\n=== 渲染后的目录结构 ===');
  console.log(JSON.stringify(detail, null, 1));
} catch (e) {
  console.error('探针失败:', String(e.message).slice(0, 400));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
  setTimeout(() => process.exit(0), 500);
}
