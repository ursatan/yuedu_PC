/**
 * ① 宜搜小说目录「名称+…」排查（CDP）：把「渲染宽度」与「接口标题」摆在一起看。
 *
 * 用法：APP=http://127.0.0.1:3403 node tmp/probe-easou-toc.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9249;
const APP = process.env.APP ?? 'http://127.0.0.1:3403';
const API = `${APP}/api`;
const SID = process.env.SID ?? 'https___api.ieasou.com';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
const send = (method, params = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} :: ${r.exceptionDetails.exception?.description}`);
  return r.result?.value;
}

try {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    }
  };
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');

  // ---- 先拿接口侧的真实标题（对照基准）----
  const post = async (b) => (await (await fetch(`${API}/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b), signal: AbortSignal.timeout(120000),
  })).json());
  const home = await post({ sourceId: SID, action: 'home' });
  let items = home.items ?? [];
  if (!items.length) {
    const g = home.filters?.[0];
    const o = g?.options?.find((x) => x.value && !x.header && (!x.kind || x.kind === 'url'));
    if (g && o) items = (await post({ sourceId: SID, action: 'category', filters: { [g.key]: o.value } })).items ?? [];
  }
  const d = await post({ sourceId: SID, action: 'detail', id: JSON.stringify(items[0]?.payload ?? {}) });
  const chs = (d.chapters ?? []).filter((c) => !c.isVolume);
  console.log(`接口：《${d.title}》 ${chs.length} 章`);
  console.log('接口前 5 章标题:', JSON.stringify(chs.slice(0, 5).map((c) => c.title)));

  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/books` });
  for (let i = 0; i < 600; i += 1) {
    const n = await evaluate(`document.querySelectorAll('.pcard').length`).catch(() => 0);
    if (n > 0) break;
    await sleep(100);
  }
  // 左栏切到宜搜
  const picked = await evaluate(`(() => {
    const t = ${JSON.stringify(SID)};
    const row = [...document.querySelectorAll('.src-row')].find((r) => r.getAttribute('title') === t);
    if (!row) return 'no-row';
    row.scrollIntoView({ block: 'center' }); row.click(); return 'ok';
  })()`);
  console.log('切源:', picked);
  await sleep(9000);
  await evaluate(`(() => { const c = document.querySelector('.pcard'); if (c) (c.querySelector('.poster-wrap') || c).click(); return 1; })()`);
  for (let i = 0; i < 600; i += 1) {
    const n = await evaluate(`document.querySelectorAll('.se-mask .rd-ch').length`).catch(() => 0);
    if (n > 0) break;
    await sleep(100);
  }
  const dom = await evaluate(`(() => {
    const bs = [...document.querySelectorAll('.se-mask .rd-ch')];
    const pick = (i) => {
      const b = bs[i]; if (!b) return null;
      const t = b.querySelector('.t');
      const cs = getComputedStyle(b);
      const tcs = t ? getComputedStyle(t) : null;
      const grid = b.parentElement ? getComputedStyle(b.parentElement) : null;
      return {
        text: b.textContent.trim(),
        tip: b.getAttribute('data-tip'),
        btnW: Math.round(b.clientWidth), btnScrollW: b.scrollWidth,
        spanW: t ? Math.round(t.clientWidth) : null, spanScrollW: t ? t.scrollWidth : null,
        ellipsis: cs.textOverflow, btnDisplay: cs.display, spanDisplay: tcs ? tcs.display : null,
        gridCols: grid ? grid.gridTemplateColumns : null,
        innerHTML: b.innerHTML.slice(0, 160),
      };
    };
    // ① 的核心指标：被截断的标题数（.t 有 min-width:0 ⇒ flex 下会真截断）
    const truncTitles = bs.filter((b) => { const t = b.querySelector('.t'); return t && t.scrollWidth > t.clientWidth + 1; }).length;
    const overflow = bs.filter((b) => b.scrollWidth > b.clientWidth + 1).length;
    return { count: bs.length, truncatedTitles: truncTitles, overflowRows: overflow, rows: [0, 1, 2, 3, 4].map(pick) };
  })()`);
  console.log('DOM 前 5 项:', JSON.stringify(dom, null, 1));
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/easou-toc.png`, Buffer.from(shot.data, 'base64'));
  console.log(`\n截图：${SHOTDIR}/easou-toc.png`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
