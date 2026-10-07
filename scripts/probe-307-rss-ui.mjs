/**
 * `#307` RSS 分类条 —— 真浏览器端到端探针（临时实例 + mock feed + CDP，**不依赖真站网络**）
 *
 * 用户原话：「RSS订阅，右侧分类条，默认注入了『最新』……不应该默认注入」。
 * 本探针在**真页面**上验三件事：
 *  ① 进 RSS 发现页 ⇒ **自动**选中源 + 自动选中第一个分类 + 拉到内容（不用手点）；
 *  ② 多分类源 ⇒ 分类条 chip 文本 = 源规则里的分类名，且**页面里不再有值为 `feed` 的注入项**；
 *  ③ 没配 sortUrl 的源 ⇒ 分类条**不渲染**（对齐上游 `tabsContainer.gone()`），
 *     而不是渲染一枚空白 chip。
 *
 * 用法：node scripts/probe-307-rss-ui.mjs
 * ⚠️ 起临时实例（端口 3408）+ headless chrome（CDP 9263）+ 本地 mock feed（3297）。
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const REPO = 'F:/yuedu_PC';
const PORT = 3408;
const APP = `http://127.0.0.1:${PORT}`;
const CDP_PORT = 9263;
const FEED_PORT = 3297;
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);

const RUN_TAG = `yuedu-307ui-${Date.now() % 100000}`;
const SRC_DIR = path.join(tmpdir(), RUN_TAG + '-sources');
const CMS_DIR = path.join(tmpdir(), RUN_TAG + '-cms');
const DATA_DIR = path.join(tmpdir(), RUN_TAG + '-data');
const KV = path.join(DATA_DIR, 'kv.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (ok, msg, extra = '') => {
  if (ok) { pass++; console.log('  ✅', msg, extra); }
  else { fail++; console.log('  ❌', msg, extra); }
};

// ---------- mock feed：每个路径返回 2 条列表项 ----------
const listHtml = (tag) => `<html><body><div class="wrap">
<div class="item"><a href="/p/${tag}1" title="${tag}·一篇">${tag}·一篇</a></div>
<div class="item"><a href="/p/${tag}2" title="${tag}·二篇">${tag}·二篇</a></div>
</div></body></html>`;
const feedSrv = http.createServer((req, res) => {
  const u = req.url ?? '/';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(listHtml(u.replace(/\W+/g, '').slice(-4) || 'x'));
});
await new Promise((r) => feedSrv.listen(FEED_PORT, '127.0.0.1', r));

const M = `http://127.0.0.1:${FEED_PORT}`;
const MULTI = {
  sourceUrl: `${M}/multi`,
  sourceName: '探针·多分类源',
  sortUrl: `分类甲::${M}/mm/a\n分类乙::${M}/mm/b\n分类丙::${M}/mm/c`,
  ruleArticles: '.item',
  ruleTitle: 'a@title',
  ruleLink: 'a@href',
  enabled: true,
};
const PLAIN = {
  sourceUrl: `${M}/plain`,
  sourceName: '探针·无分类源',
  ruleArticles: '.item',
  ruleTitle: 'a@title',
  ruleLink: 'a@href',
  enabled: true,
};

mkdirSync(SRC_DIR, { recursive: true });
mkdirSync(CMS_DIR, { recursive: true });
mkdirSync(DATA_DIR, { recursive: true });

// ---------- 临时实例 ----------
const srv = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
  cwd: REPO,
  env: {
    ...process.env,
    PORT: String(PORT),
    YUEDU_DATA_DIR: DATA_DIR,
    YUEDU_KV_FILE: KV,
    YUEDU_BOOK_DIR: SRC_DIR,
    YUEDU_CMS_DIR: CMS_DIR,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += String(d); });
srv.stderr.on('data', (d) => { srvLog += String(d); });

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${APP}/api/engines`)).ok) return true; } catch { /* not yet */ }
    await sleep(500);
  }
  return false;
}

// ---------- chrome ----------
const chrome = spawn(SHELL, [
  `--remote-debugging-port=${CDP_PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });
let ws;
let msgId = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => { pending.set(id, { res, rej }); });
}
async function connect() {
  for (let i = 0; i < 40; i++) {
    try { await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`).then((x) => x.json()); break; } catch { await sleep(300); }
  }
  const t = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.rej(new Error(JSON.stringify(m.error))); else p.res(m.result);
    }
  };
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
const BUCKET = `(() => {
  const app = document.querySelector('#app')?.__vue_app__;
  const pinia = app?.config?.globalProperties?.$pinia;
  const s = pinia?._s?.get('discover');
  const b = s?.buckets?.rss ?? s?.bucket?.('rss');
  if (!b) return null;
  // 注意：active 是 reactive Proxy，整体 returnByValue 会序列化成空对象（实测假失败）。
  // 拆成标量取出来再拼普通对象，序列化才稳。
  return {
    sourceId: b.sourceId,
    active: { key: b.active?.key ?? '', value: b.active?.value ?? '' },
    filters: (b.filters ?? []).map((g) => ({ key: g.key, options: (g.options ?? []).map((o) => ({ name: o.name, value: o.value })) })),
    items: (b.items ?? []).length,
  };
})()`;
const CHIPS = `[...document.querySelectorAll('.cs-chip')].map((e) => (e.textContent || '').trim())`;
const HAS_SCROLLER = `!!document.querySelector('.cat-scroller')`;
const clickRow = (name) => `(() => {
  const row = [...document.querySelectorAll('.src-row')].find((r) => (r.textContent || '').includes(${JSON.stringify(name)}));
  if (row) row.click();
  return !!row;
})()`;

try {
  if (!(await waitReady())) throw new Error('临时实例没起来：\n' + srvLog.slice(-1200));

  for (const src of [MULTI, PLAIN]) {
    const r = await fetch(`${APP}/api/sources/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: JSON.stringify(src) }),
    }).then((x) => x.json());
    check((r.results?.[0]?.ok ?? false) || (r.inserted ?? 0) > 0, `导入 ${src.sourceName}`, JSON.stringify(r).slice(0, 100));
  }

  await connect();
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `${APP}/#/discovery/rss` });
  await sleep(3500);

  // ① 自动加载：不用点任何东西，来源已选 + 分类已选 + 内容已到
  const auto = await evaluate(BUCKET);
  check(!!auto?.sourceId, '进页面即自动选中源', JSON.stringify(auto?.sourceId));
  check(!!auto?.active?.value, '进页面即自动选中第一个分类', JSON.stringify(auto?.active));
  check((auto?.items ?? 0) > 0, '进页面即拉到内容', `items=${auto?.items}`);

  // ② 多分类源：chip = 源规则里的分类名
  await evaluate(clickRow('探针·多分类源'));
  await sleep(3000);
  const chips = await evaluate(CHIPS);
  check(JSON.stringify(chips) === JSON.stringify(['分类甲', '分类乙', '分类丙']), '分类条 = 源规则里的分类名', JSON.stringify(chips));
  check(!(await evaluate(`document.body.innerText.includes('最新')`)), '页面里不再出现注入的「最新」');
  const multiBand = await evaluate(BUCKET);
  check(multiBand?.filters?.[0]?.options?.every((o) => o.value !== 'feed'), '分类值不再有伪造的 feed');

  // ③ 无 sortUrl 的源：分类条不渲染（而不是一枚空白 chip）
  await evaluate(clickRow('探针·无分类源'));
  await sleep(3000);
  check(!(await evaluate(HAS_SCROLLER)), '无分类源 ⇒ 不渲染分类条（无空白 chip）');
  const plainBand = await evaluate(BUCKET);
  check(plainBand?.filters?.[0]?.options?.[0]?.name === '', '无分类源 ⇒ 无名分类（url = 源地址）', JSON.stringify(plainBand?.filters?.[0]?.options));
  check((plainBand?.items ?? 0) > 0, '无分类源仍能列出内容', `items=${plainBand?.items}`);
} catch (e) {
  check(false, '探针异常', String(e?.stack ?? e).slice(0, 600));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  try { srv.kill(); } catch { /* ignore */ }
  feedSrv.close();
}

console.log(`\n=== #307 UI 探针 ${pass}/${pass + fail} 过 ===`);
if (fail) process.exit(1);
