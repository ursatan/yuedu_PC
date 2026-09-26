/**
 * ② 音频源播放失败 —— 浏览器端端到端复现（CDP）。
 *
 * 链路：注入书架 → 打开音频书 → 目录点第一章 → 音频浮窗 → 观察 <audio> 的真实错误码
 * + `/api/proxy` 的实际响应头/状态（区分「代理没拿到」「浏览器解不了」「地址过期」）。
 *
 * 用法：node tmp/probe-audio-220.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9231;
const APP = process.env.APP ?? 'http://127.0.0.1:3000';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

const api = async (b, ms = 90000) => {
  const r = await fetch(`${APP}/api/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b), signal: AbortSignal.timeout(ms),
  });
  return r.json();
};

const TARGETS = [
  { kw: '书音M', sid: 'https___m.shuyinfm.com', explore: 'https://m.shuyinfm.com/ecmsapi/index.php?mod=movie&act=list&classid=0&page={{page}}&pagesize=20', key: 'explore' },
  { kw: '潇社音乐', sid: 'http___fuciyuanbang.ciyuans.com_', explore: '/fuciyuanphp/getmusiclist.php?act=getmusichotlist&pagenum={{page}}&plat=ar&ver=1.5.7.0&did=&sid=&channel=vivo&app=FuCiYuan&source=kon&iscover=false&forb=0&newu=1&appt=9&loginuid=0', key: 'explore' },
];

const entries = [];
for (const t of TARGETS) {
  const r = await api({ sourceId: t.sid, action: 'category', filters: { [t.key]: t.explore } });
  const it = (r.items ?? [])[0];
  if (!it) { console.log(`[!] ${t.kw} 无内容`); continue; }
  const d = await api({ sourceId: t.sid, action: 'detail', id: JSON.stringify(it.payload) });
  entries.push({
    kw: t.kw, sid: t.sid, payload: it.payload, title: String(it.title ?? ''),
    kind: d.kind, chapters: d.chapters?.length ?? 0,
  });
}
console.log(entries.map((e) => `${e.kw}: kind=${e.kind} chapters=${e.chapters}`).join('\n'));

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--autoplay-policy=no-user-gesture-required', '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
const netLog = [];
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
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error)));
      else res(m.result);
      return;
    }
    if (m.method === 'Network.responseReceived') {
      const u = m.params.response.url;
      if (u.includes('/api/proxy') || /aikeu|fuciyuan/i.test(u)) {
        netLog.push({ ev: 'res', status: m.params.response.status, type: m.params.response.headers['content-type'] ?? m.params.response.headers['Content-Type'], len: m.params.response.headers['content-length'] ?? m.params.response.headers['Content-Length'], u: u.slice(0, 160) });
      }
    }
    if (m.method === 'Network.loadingFailed') {
      netLog.push({ ev: 'fail', err: m.params.errorText, u: String(m.params.requestId) });
    }
  };
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');
  // 先落到应用 origin（about:blank 上访问 localStorage 会 SecurityError）
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}` });
  await sleep(4000);

  for (const e of entries) {
    netLog.length = 0;
    console.log(`\n========== ${e.kw} ==========`);
    await evaluate(`(() => {
      const SID = ${JSON.stringify(e.sid)};
      const payload = ${JSON.stringify(e.payload)};
      localStorage.setItem('yuedu-bookshelf', JSON.stringify([{
        key: SID + '\\u0000' + String(payload.bookUrl ?? ''),
        sourceId: SID, payload, title: ${JSON.stringify(e.kw)}, author: '', kind: 'audio', updatedAt: Date.now(),
      }]));
      localStorage.removeItem('yuedu-watch-history');
      return 1;
    })()`);
    // 整页加载（hash 切换不 reload）
    await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/shelf` });
    await sleep(6000);
    const clicked = await evaluate(`(() => {
      const b = [...document.querySelectorAll('button.cover-btn')].find(x => /开始|继续/.test(x.textContent));
      if (!b) return 'no-btn';
      b.click(); return 'ok';
    })()`);
    console.log('  [shelf] 点『开始/继续』:', clicked);
    await sleep(6000);
    const toc = await evaluate(`(() => {
      const items = [...document.querySelectorAll('.rd-toc-item, .toc-item, [class*=toc] button, [class*=toc] li')];
      const first = items.find(x => /\\S/.test(x.textContent || ''));
      if (!first) return { ok: false, n: items.length, html: document.body.innerHTML.length };
      first.click();
      return { ok: true, n: items.length, text: first.textContent.trim().slice(0, 40) };
    })()`);
    console.log('  [toc] 点第一个目录项:', JSON.stringify(toc));
    await sleep(12000);
    const st = await evaluate(`(() => {
      const vids = [...document.querySelectorAll('video')];
      const el = [...document.body.children].find(x => x.tagName === 'VIDEO') ?? vids[0] ?? null;
      const near = el ? el.closest('[class]') : null;
      const errText = [...document.querySelectorAll('*')].map(x => x.children.length === 0 ? (x.textContent || '').trim() : '').filter(t => /失败|无法播放|未取到|错误/.test(t)).slice(0, 4);
      return {
        videoCount: vids.length,
        bodyOwned: !!(el && el.parentElement === document.body),
        src: el ? String(el.src || '').slice(0, 140) : null,
        errCode: el?.error?.code ?? null,
        errMsg: el?.error?.message ?? null,
        networkState: el?.networkState, readyState: el?.readyState,
        duration: el ? Number(el.duration.toFixed?.(1) ?? el.duration) : null,
        currentTime: el?.currentTime, paused: el?.paused, muted: el?.muted,
        playerVisible: !!document.querySelector('[class*=ap-], [class*=player], [class*=audio-float], .af-root'),
        errText,
        cls: near ? String(near.className).slice(0, 80) : null,
      };
    })()`);
    console.log('  [audio]', JSON.stringify(st, null, 1));
    console.log('  [net]', JSON.stringify(netLog.slice(0, 8), null, 1));
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(`${SHOTDIR}/audio-${e.sid.slice(0, 12).replace(/\W/g, '')}.png`, Buffer.from(shot.data, 'base64'));
  }
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
