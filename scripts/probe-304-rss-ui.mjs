/**
 * `#304` RSS 订阅 UI —— 真浏览器端到端验收（临时实例 + mock feed + CDP）
 *
 * 链路：导入订阅源 → #/discovery/rss 左栏出现该源 → 点源 → 右栏文章列表 →
 *      点文章 → 详情浮层（单章）→ 进阅读 → 正文段落到位。
 *
 * 用法：APP=http://127.0.0.1:3407 node scripts/probe-304-rss-ui.mjs
 * ⚠️ 必须指**临时实例**（本探针会导入源、写 overlay），不要打日常的 3000。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import http from 'node:http';
import path from 'node:path';

const APP = process.env.APP ?? 'http://127.0.0.1:3407';
const PORT = 9261; // CDP
const FEED_PORT = 3299;
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const check = (ok, msg, extra = '') => {
  if (ok) { pass++; console.log('  ✅', msg, extra); } else { fail++; console.log('  ❌', msg, extra); }
};

// ---------- mock feed（规则型 HTML + 标准 RSS 各一个源） ----------
const LIST_HTML = `<html><body><div class="list">
<li><a href="/a1" title="第一篇：规则文章">第一篇</a><span class="date">2026-10-01</span></li>
<li><a href="/a2" title="第二篇">第二篇</a><span class="date">2026-10-02</span></li>
</div></body></html>`;
const ART1 = `<html><body><div class="content"><p>正文第一段</p><p>正文第二段</p></div></body></html>`;
const FEED_XML = `<?xml version="1.0"?><rss version="2.0"><channel>
<item><title>默认解析文章</title><link>https://mock.local/1</link>
<description><![CDATA[<p>内嵌正文段落</p>]]></description></item>
</channel></rss>`;

const feedSrv = http.createServer((req, res) => {
  const u = req.url ?? '';
  if (u.includes('/a1')) { res.writeHead(200, { 'content-type': 'text/html' }); res.end(ART1); }
  else if (u.includes('/rss.xml')) { res.writeHead(200, { 'content-type': 'application/xml' }); res.end(FEED_XML); }
  else { res.writeHead(200, { 'content-type': 'text/html' }); res.end(LIST_HTML); }
});
await new Promise((r) => feedSrv.listen(FEED_PORT, '127.0.0.1', r));

// ---------- 导入两个 RSS 源（规则型 + 默认型） ----------
const api = (p, init) => fetch(APP + p, init).then((r) => r.json());
const importRaw = (raw) =>
  fetch(APP + '/api/sources/import', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: JSON.stringify(raw) }),
  }).then((r) => r.json());

const ruleSrc = {
  sourceUrl: `http://127.0.0.1:${FEED_PORT}/rule`,
  sourceName: '探针·规则订阅源',
  sortUrl: `http://127.0.0.1:${FEED_PORT}/feed`,
  ruleArticles: '.list li',
  ruleTitle: 'a@title',
  ruleLink: 'a@href',
  rulePubDate: '.date@text',
  ruleContent: '.content@html',
  enabled: true,
};
const defaultSrc = {
  sourceUrl: `http://127.0.0.1:${FEED_PORT}/def`,
  sourceName: '探针·默认订阅源',
  sortUrl: `http://127.0.0.1:${FEED_PORT}/rss.xml`,
  enabled: true,
};

const imp1 = await importRaw(ruleSrc);
const imp2 = await importRaw(defaultSrc);
check((imp1.results?.[0]?.ok ?? false) || (imp1.added ?? 0) > 0, '导入规则型订阅源', JSON.stringify(imp1).slice(0, 120));
check((imp2.results?.[0]?.ok ?? false) || (imp2.added ?? 0) > 0, '导入默认型订阅源', JSON.stringify(imp2).slice(0, 120));

// ---------- 浏览器 ----------
const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error(`timeout: ${method}`)); } }, 30000);
  });
}

/** 连 target 级 ws（与 probe-145 同：/json/new 拿到的 debuggerUrl，命令**不带 sessionId**） */
async function connect() {
  for (let i = 0; i < 40; i++) {
    try { await fetch(`http://127.0.0.1:${PORT}/json/version`).then((x) => x.json()); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      if (m.error) p.reject(new Error(JSON.stringify(m.error))); else p.resolve(m.result);
    }
  };
  return { send: (method, params) => send(method, params) };
}

/** 在页面上下文求值（pageSrc 只序列化被调用的函数 ⇒ 辅助逻辑必须内联） */
async function evalIn(dev, fnSrc) {
  const r = await dev.send('Runtime.evaluate', {
    expression: `(${fnSrc})()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description ?? ''));
  return r.result?.value;
}
async function goto(dev, url) {
  await dev.send('Page.navigate', { url });
  await sleep(2500);
}

let dev;
try {
  dev = await connect();
  await dev.send('Page.enable');
  await dev.send('Runtime.enable');

  // 1. 打开 RSS 发现页：左栏应出现两个订阅源
  await goto(dev, `${APP}/#/discovery/rss`);
  await sleep(2500);
  const srcNames = await evalIn(dev, `() => {
    const rows = [...document.querySelectorAll('.src-row')];
    return rows.map((r) => (r.textContent || '').trim()).filter(Boolean);
  }`);
  check(srcNames.some((n) => n.includes('规则订阅源')), '发现页左栏出现 RSS 规则源', JSON.stringify(srcNames).slice(0, 160));
  check(srcNames.some((n) => n.includes('默认订阅源')), '发现页左栏出现 RSS 默认源');

  // 「引擎未实现」提示不应再出现
  const note = await evalIn(dev, `() => {
    const el = document.querySelector('.rss-note');
    return el ? (el.textContent || '').trim() : null;
  }`);
  check(note === null || !note.includes('尚未实现'), '不再显示「引擎尚未实现」提示', String(note).slice(0, 80));

  // 2. 点第一个 RSS 源 → 等待文章列表（.poster-wrap / 卡片）
  await evalIn(dev, `() => {
    const rows = [...document.querySelectorAll('.src-row')];
    const t = rows.find((r) => (r.textContent || '').includes('规则订阅源'));
    if (t) t.click();
    return !!t;
  }`);
  await sleep(3500);
  const items = await evalIn(dev, `() => {
    const t = [...document.querySelectorAll('.pc-title, .poster-wrap')].map((e) => (e.getAttribute('data-tip') || e.textContent || '').trim());
    return [...new Set(t)].filter(Boolean);
  }`);
  check(items.some((t) => t.includes('第一篇')), '右栏出文章列表（规则解析）', JSON.stringify(items).slice(0, 160));

  // 3. 点文章 → 详情浮层（目录）→ 再点章节 → 正文
  await evalIn(dev, `() => {
    const el = [...document.querySelectorAll('.pc-title, .poster-wrap')].find((e) => ((e.getAttribute('data-tip') || e.textContent || '')).includes('第一篇'));
    if (el) el.click();
    return !!el;
  }`);
  await sleep(4000);
  // 浮层里点章节（ReaderOverlay 的章节行；类名按实际 DOM 兜底多个候选）
  const clickedCh = await evalIn(dev, `() => {
    const sels = ['.rd-ch', '.se-mask .rd-ch', '.chapter-row', '.toc-item', '.rd-toc-item', 'button'];
    for (const s of sels) {
      const els = [...document.querySelectorAll(s)];
      const t = els.find((e) => /第一篇|正文|章/.test(e.textContent || ''));
      if (t) { t.scrollIntoView({ block: 'center' }); t.click(); return s; }
    }
    return 'no-ch';
  }`);
  await sleep(4000);
  const detailState = await evalIn(dev, `() => {
    const paras = [...document.querySelectorAll('.rd-content p, .reader-content p, .rd-para')].map((p) => (p.textContent || '').trim()).filter(Boolean);
    const c = document.querySelector('.rd-content');
    return { paras: paras.slice(0, 5), content: c ? (c.innerText || '').slice(0, 300) : null, clicked: null };
  }`);
  const joined = (detailState.paras ?? []).join('|') + (detailState.content ?? '');
  check(joined.includes('正文第一段'), '点文章 → 章节 → 正文段落到位', JSON.stringify({ ch: clickedCh, paras: detailState.paras, content: detailState.content }));
} catch (e) {
  check(false, '探针异常', String(e?.stack ?? e).slice(0, 400));
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  feedSrv.close();
}

console.log(`\n=== #304 端到端探针 ${pass}/${pass + fail} 过 ===`);
if (fail) process.exit(1);
