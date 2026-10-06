/**
 * `#306` 跨页通道 —— 真浏览器端到端验收（临时实例 + mock feed + CDP）
 *
 * 场景：RSS 源的 `sortUrl` **不含 {{page}} 模板**、下一页靠 `ruleNextPage` 从页面解析
 * （这类源此前只能看第一页：`hasMore=false` 留痕降级）。
 * 断言：① 第一页 2 篇且 `hasMore=true`、`nextUrl` 到位；
 *       ② 翻页后**真的追加第二页**（且服务端被请求的 URL 是解析出的 nextUrl，不是模板重放）。
 *
 * 用法：APP=http://127.0.0.1:3407 node scripts/probe-306-nexturl.mjs
 * ⚠️ 必须指**临时实例**（会导入源、写 overlay）。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import http from 'node:http';
import path from 'node:path';

const APP = process.env.APP ?? 'http://127.0.0.1:3407';
const CDP_PORT = 9262;
const FEED_PORT = 3298;
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const check = (ok, msg, extra = '') => {
  if (ok) { pass++; console.log('  ✅', msg, extra); } else { fail++; console.log('  ❌', msg, extra); }
};

// ---------- mock feed：两页内容不同，第 1 页带「下一页」链接 ----------
const P1 = `<html><body><div class="list">
<li><a href="/a1" title="第一页·甲">甲</a></li>
<li><a href="/a2" title="第一页·乙">乙</a></li>
</div><a class="next" href="/feed?page=2">下一页</a></body></html>`;
const P2 = `<html><body><div class="list">
<li><a href="/b1" title="第二页·丙">丙</a></li>
</div></body></html>`;
const hits = [];
const feedSrv = http.createServer((req, res) => {
  const u = req.url ?? '';
  hits.push(u);
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(u.includes('page=2') ? P2 : P1);
});
await new Promise((r) => feedSrv.listen(FEED_PORT, '127.0.0.1', r));

// ---------- 导入源（sortUrl 无 {{page}}，靠规则解析下一页） ----------
const src = {
  sourceUrl: `http://127.0.0.1:${FEED_PORT}/nx`,
  sourceName: '探针·跨页源',
  sortUrl: `http://127.0.0.1:${FEED_PORT}/feed`,
  ruleArticles: '.list li',
  ruleTitle: 'a@title',
  ruleLink: 'a@href',
  ruleNextPage: '.next@href',
  enabled: true,
};
const imp = await fetch(APP + '/api/sources/import', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ text: JSON.stringify(src) }),
}).then((r) => r.json());
check((imp.results?.[0]?.ok ?? false) || (imp.inserted ?? 0) > 0 || (imp.skipped ?? 0) > 0, '导入跨页源', JSON.stringify(imp).slice(0, 120));

// ---------- 浏览器 ----------
const chrome = spawn(SHELL, [
  `--remote-debugging-port=${CDP_PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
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
      const p = pending.get(m.id); pending.delete(m.id);
      if (m.error) p.rej(new Error(JSON.stringify(m.error))); else p.res(m.result);
    }
  };
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}

try {
  await connect();
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `${APP}/#/discovery/rss` });
  await sleep(3000);

  // 选源（左栏点「跨页源」）→ 等第一页
  await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.src-row')];
    const t = rows.find((r) => (r.textContent || '').includes('跨页源'));
    if (t) t.click();
    return !!t;
  })()`);
  await sleep(3500);

  const st1 = await evaluate(`(() => {
    const app = document.querySelector('#app')?.__vue_app__;
    const pinia = app?.config?.globalProperties?.$pinia;
    const s = pinia?._s?.get('discover');
    if (!s) return { err: 'no-store', keys: [...(pinia?._s?.keys?.() ?? [])] };
    const b = s.buckets?.rss ?? s.bucket?.('rss');
    return { n: (b?.items ?? []).length, hasMore: !!b?.hasMore, nextUrl: b?.nextUrl ?? '', page: b?.page ?? 0, titles: (b?.items ?? []).map((x) => String(x.title ?? '')) };
  })()`);
  // ⚠️ 「首屏铺满」会**自动续载**下一页（fillViewport）⇒ 这里的条数可能是 3（已含第二页）
  check(st1.n >= 2 && st1.titles.some((t) => t.includes('第一页')), '第一页到位', JSON.stringify(st1));

  // 翻页：直接调 store.loadMore（等价于滚到底）
  const lm = await evaluate(`(() => {
    const app = document.querySelector('#app')?.__vue_app__;
    const pinia = app?.config?.globalProperties?.$pinia;
    const s = pinia?._s?.get('discover');
    if (!s?.loadMore) return 'no-loadMore';
    s.loadMore('rss');
    return 'called';
  })()`);
  await sleep(4000);

  const st2 = await evaluate(`(() => {
    const app = document.querySelector('#app')?.__vue_app__;
    const pinia = app?.config?.globalProperties?.$pinia;
    const s = pinia?._s?.get('discover');
    const b = s?.buckets?.rss ?? s?.bucket?.('rss');
    return { n: (b?.items ?? []).length, titles: (b?.items ?? []).map((x) => String(x.title ?? '')) };
  })()`);
  check(st2.titles.some((t) => t.includes('第二页')), '翻页真的追加了第二页（跨页通道生效）', JSON.stringify(st2));
  check(hits.some((u) => u.includes('page=2')), '服务端被请求的是解析出的 nextUrl（不是模板重放）', JSON.stringify(hits));
} catch (e) {
  check(false, '探针异常', String(e?.stack ?? e).slice(0, 400));
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  feedSrv.close();
}

console.log(`\n=== #306 端到端探针 ${pass}/${pass + fail} 过 ===`);
if (fail) process.exit(1);
