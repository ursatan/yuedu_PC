/**
 * `#288`/`#289`/`#290` 三合一验收探针（用户 2026-10-05 三条跟进）。
 *
 * ## 断言清单
 * A. **源列表弹窗 IME 失焦关闭**（`#290` bug1，搜索页）：
 *    A1 合成 IME 事件流（compositionstart/update/end + input）⇒ 弹窗仍开、筛选生效；
 *    A2 ★ 鼠标移出弹窗（不点击）⇒ 弹窗**不再**因 mouseleave 关闭（旧行为会关）；
 *    A3 点击弹窗外部 ⇒ 正常关闭（收起通路还在，不是永远关不掉）。
 * B. **悬浮按钮脱离封面**（`#290` bug2，搜索页单源视图 + 聚合视图）：
 *    B1 单源视图塞长信息条目 ⇒ cover-wrap 高度 ≈ 封面高度（不被拉伸到卡片全高）、
 *       cover-actions 底边 ≤ 封面底边 + 容差；
 *    B2 聚合视图同款量测（共用样式类，防空转）。
 * C. **换源弹窗：30 可调 + 按钮改名**（`#289`）：
 *    C1 范围下拉（.sw-n）存在且默认 30；
 *    C2 改成 10 ⇒ 「对 10 个源搜索」且**自动重搜**（fetch 桩计数 +1）；
 *    C3 按钮文案 = 「⟳ 重新搜索」。
 * D. **搜索浮层：清空/历史/滚动翻页**（`#288`；D1/D5 随 `#291` 修正更新）：
 *    D1 搜一次 → 关 → 重开 ⇒ 输入框已清空、结果也清空、**不自动搜索**（`#291` 全新会话）；
 *    D2 点输入框 ⇒ 历史面板出现含上次关键词的 chip；chip 的 × 可单删；
 *    D3 「清空历史」⇒ 面板与 localStorage 一起空；
 *    D4 fetch 桩按 page 返回递增内容 ⇒ 搜一次 12 卡 → 滚到底自动翻页 ⇒ 卡变多；
 *    D5 再滚 ⇒ 空轮 ⇒ 「已到底」提示（`#291` 起浮层本就无兜底按钮）；
 *    ★ D4 桩与 B 段（#286 的桩）不同：这个按请求 body 的 page 字段分支。
 *
 * 纪律：临时实例 + 独立数据目录（不碰 3000）；模板字符串内注释不能有反引号。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3539);
const APP = 'http://127.0.0.1:' + PORT;
const CDP = Number(process.env.SMOKE_CDP ?? 9453);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-288');
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms = 12000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    let v = null;
    try { v = await fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

let ws, msgId = 0, SID;
const pending = new Map();
function send(method, params = {}, sessionId) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evalJs(expr, sessionId = SID) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error('页面异常：' + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
async function clickAt(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(x), y: Math.round(y) }, SID);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, SID);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, SID);
  await sleep(350);
}
async function clickSel(sel) {
  const pos = await evalJs('(function(){ const el = document.querySelector(' + JSON.stringify(sel) + '); if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height) }; })()');
  if (!pos) return 'no-el';
  if (!pos.w || !pos.h) return 'zero-size';
  await clickAt(pos.x, pos.y);
  return 'ok';
}
async function nav(hash, ms = 3500) {
  await evalJs('location.hash = ' + JSON.stringify(hash) + '; true');
  await sleep(ms);
}

/**
 * 从源管理某一行打开搜索浮层。
 *
 * ⚠️ `#293` 起行内不再直露 🔍（收进 ⋯ 菜单）⇒ 老写法
 * `td.src-ops > button[title*="搜索这个源"]` **再也点不到东西**：`btn` 为 null 但代码写了
 * `if (btn)` ⇒ **静默不点、不报错**，紧接着 `.ss-bar .kw` 取到 null ⇒ 页面抛 TypeError
 * ⇒ 整个 D 段崩掉（本轮就这么白跑一轮）。所以这里先点 ⋯、再点菜单里的「搜索」，
 * 并且**点不到就抛**（不再 `if (btn)` 静默吞掉）。
 */
async function openSrcSearch(rowText) {
  const opened = await evalJs(`(() => {
    const row = [...document.querySelectorAll('tbody tr')].find((r) => (r.textContent || '').includes(${JSON.stringify(rowText)}));
    if (!row) return 'no-row';
    const more = [...row.querySelectorAll('td.src-ops > button')].find((b) => (b.textContent || '').trim() === '⋯');
    if (!more) return 'no-dots';
    more.click();
    return 'ok';
  })()`);
  if (opened !== 'ok') throw new Error('打开 ⋯ 失败：' + opened);
  await sleep(350);
  const clicked = await evalJs(`(() => {
    const item = [...document.querySelectorAll('.src-ops-menu .src-ops-mi')].find((b) => (b.textContent || '').includes('搜索'));
    if (!item) return 'no-item';
    item.click();
    return 'ok';
  })()`);
  if (clicked !== 'ok') throw new Error('⋯ 菜单里点「搜索」失败：' + clicked);
  await sleep(600);
}

function findChromium() {
  const env = process.env.YUEDU_CHROMIUM_PATH;
  if (env) return env;
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  for (const base of [path.join(home, 'AppData/Local/ms-playwright'), path.join(home, '.cache/ms-playwright')]) {
    if (!fs.existsSync(base)) continue;
    for (const d of fs.readdirSync(base).filter((x) => x.includes('headless')).sort().reverse()) {
      for (const sub of ['chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-headless-shell-win64/chrome.exe']) {
        const p = path.join(base, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return '';
}

/** 打开 demo 源一本书的**详情页**（换源按钮在详情视图） */
const OPEN_DEMO_DETAIL = `(async () => {
  try {
    const r = window.__pinia._s.get('reader');
    const resp = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceId: 'demo', action: 'search', keyword: 'x' }) });
    const hit = ((await resp.json()).items || [])[0];
    if (!hit) return { err: 'no-hit' };
    r.openDetail('demo', { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
    for (let i = 0; i < 80; i += 1) {
      if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break;
      await new Promise((x) => setTimeout(x, 300));
    }
    return { hasToc: !!(r.detail && r.detail.chapters && r.detail.chapters.length), title: r.detail && r.detail.title };
  } catch (e) { return { err: String((e && e.message) || e) }; }
})()`;

/** fetch 桩（C 段 #289 用）：拦 /api/aggregate/search，回固定 SSE 并计数 */
const STUB_COUNT = `(function () {
  const events = [
    { type: 'items', sourceId: 'demo', items: [
      { kind: 'book', title: '夜无疆', cover: '', payload: { bookUrl: '/a', author: '作者甲', lastChapter: '第100章' } },
    ] },
    { type: 'done', sourceId: 'demo', ok: true },
    { type: 'scan', scanned: ['demo'], ok: ['demo'], failed: {} },
  ];
  const body = events.map((e) => 'data: ' + JSON.stringify(e)).join('\\n\\n') + '\\n\\n';
  const real = window.fetch.bind(window);
  window.__aggCalls = 0;
  window.fetch = function (url, opts) {
    if (String(url).includes('/api/aggregate/search')) {
      window.__aggCalls += 1;
      return Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
    }
    return real(url, opts);
  };
  return 'stubbed';
})()`;

/** fetch 桩（D 段 #288 用）：按请求 body 的 page 分支 —— page1 = 12 条铺满一屏，page2 = +3 条，page3+ = 空轮 */
const STUB_PAGES = `(function () {
  const real = window.fetch.bind(window);
  window.fetch = function (url, opts) {
    if (String(url).includes('/api/aggregate/search')) {
      let pg = 1;
      try { pg = Number(JSON.parse(String(opts && opts.body || '{}')).page || 1); } catch (e) { /* 保持 1 */ }
      const mk = (n, tag) => ({ kind: 'book', title: '桩书' + tag + '-' + n, cover: '', payload: { bookUrl: '/' + tag + n, author: '桩作者' + tag, lastChapter: '第' + n + '章' } });
      // page1 给 24 条（4 行，铺满弹窗一屏 ⇒ fillViewport 不抢先翻页，滚动触发才可观测）
      const items = pg === 1 ? [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24].map((n) => mk(n, '甲'))
        : pg === 2 ? [31, 32, 33].map((n) => mk(n, '乙'))
        : [];
      const events = items.length
        ? [{ type: 'items', sourceId: 'demo', items },
           { type: 'done', sourceId: 'demo', ok: true },
           { type: 'scan', scanned: ['demo'], ok: ['demo'], failed: {} }]
        : [{ type: 'done', sourceId: 'demo', ok: true },
           { type: 'scan', scanned: ['demo'], ok: ['demo'], failed: {} }];
      const body = events.map((e) => 'data: ' + JSON.stringify(e)).join('\\n\\n') + '\\n\\n';
      return Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
    }
    return real(url, opts);
  };
  return 'stubbed-pages';
})()`;

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  const BOOK_DIR = path.join(TMP, 'book-482');
  fs.mkdirSync(BOOK_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'data/sources/book-482'), BOOK_DIR, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

  const log = fs.openSync(path.join(TMP, 'server.txt'), 'a');
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO,
    env: {
      ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: TMP,
      YUEDU_KV_FILE: path.join(TMP, 'kv.json'), YUEDU_BOOK_DIR: BOOK_DIR,
      YUEDU_CMS_DIR: path.join(REPO, 'apps/server/sources/cms'),
      YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
    },
    stdio: ['ignore', log, log],
  });
  const chrome = spawn(findChromium(), [
    '--remote-debugging-port=' + CDP, '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  try {
    let up = false;
    for (let i = 0; i < 300; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来：\n' + fs.readFileSync(path.join(TMP, 'server.txt'), 'utf8').slice(-1000));
    check(true, '临时实例已启动（端口 ' + PORT + '，不碰 3000）');

    let wsUrl = '';
    for (let i = 0; i < 80; i += 1) {
      try { wsUrl = (await (await fetch('http://127.0.0.1:' + CDP + '/json/version', { signal: AbortSignal.timeout(800) })).json()).webSocketDebuggerUrl; if (wsUrl) break; } catch {}
      await sleep(300);
    }
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
      }
    });
    const { targetInfos } = await send('Target.getTargets');
    const attached = await send('Target.attachToTarget', {
      targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true,
    });
    SID = attached.sessionId;
    await send('Page.enable', {}, SID);
    await send('Runtime.enable', {}, SID);
    await send('Page.navigate', { url: APP + '/#/' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');
    await sleep(1500);

    /* ================= A. 源列表弹窗 IME 失焦（#290 bug1） ================= */
    console.log('\n【A 源列表弹窗 IME 失焦关闭（#290 bug1）】');
    await nav('#/search', 2500);
    const opened = await clickSel('.tb-src-btn');
    check(opened === 'ok' && !!(await evalJs(`document.querySelector('.src-popup')`)),
      '打开源列表弹窗（含筛选输入框）');

    // A1 合成 IME 事件流：composition 期间 v-model 走 Vue 的合成守卫路径 ⇒ 弹窗仍开 + 筛选生效
    // （★ Vue 响应式更新在 microtask ⇒ 派发与量测分两拍，不能同步取 rows）
    const a1 = await evalJs(`(function () {
      const el = document.querySelector('.sp-search input');
      if (!el) return { err: 'no-input' };
      el.focus();
      el.dispatchEvent(new CompositionEvent('compositionstart', { data: 'yi' }));
      el.value = 'yi';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new CompositionEvent('compositionupdate', { data: '一' }));
      el.value = '一';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new CompositionEvent('compositionend', { data: '一半小说' }));
      el.value = '一半小说';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return { val: el.value, popupAlive: !!document.querySelector('.src-popup'), focused: document.activeElement === el };
    })()`);
    await sleep(500);
    const a1b = await evalJs(`({ rows: document.querySelectorAll('.sp-row').length, popupAlive: !!document.querySelector('.src-popup'), focused: document.activeElement === document.querySelector('.sp-search input') })`);
    check(!!a1 && a1.popupAlive === true && a1.val === '一半小说' && a1.focused === true,
      '★ IME 合成事件流（start/update/end）⇒ 弹窗仍开、焦点还在、值生效（' + JSON.stringify(a1) + '）');
    check(!!a1b && a1b.popupAlive === true && a1b.focused === true && a1b.rows < 10,
      '★ 筛选生效：全池 400+ 行滤到 ' + (a1b && a1b.rows) + ' 行（且弹窗/焦点仍在）');

    // A2 ★ 鼠标移出弹窗（不点击）⇒ 不再因 mouseleave 关闭（旧行为会关）
    const r = await evalJs(`(function () { const b = document.querySelector('.src-popup').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(r.x), y: Math.round(r.y) }, SID);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 60, y: Math.round(r.y + 420) }, SID);
    await sleep(400);
    const a2 = await evalJs(`!!document.querySelector('.src-popup')`);
    check(a2 === true, '★ 鼠标移出弹窗（IME 候选窗场景的等效复现）⇒ 弹窗**不**关闭（旧实现靠 mouseleave 会关）');

    // A3 点击弹窗外部 ⇒ 正常关闭（收起通路还在）。★ 坐标取页面中部空白（x=60 是侧边栏，
    // 上一版点到导航把路由切走 ⇒ 后面 B 段 .result-scroll 直接消失）
    const outY = Math.min(Math.round(r.y + 420), 940);
    await clickAt(700, outY);
    const a3 = await evalJs(`!document.querySelector('.src-popup')`);
    check(a3 === true, '★ 点击弹窗外部 ⇒ 正常关闭（收起语义保留）');

    /* ================= B. 悬浮按钮脱离封面（#290 bug2） ================= */
    console.log('\n【B 悬浮按钮脱离封面（#290 bug2）】');
    // 保险回导航（A3 的点击若落在导航上会切路由）—— 单源视图断言前置
    await nav('#/search', 2200);
    if (!!(await evalJs(`document.querySelector('.src-popup')`))) await clickAt(700, 500);
    // 单源视图：直接向 store 的 perSrc 塞一条**长信息**条目（subtitle 很长 ⇒ body 拉高）
    const b1 = await evalJs(`(async () => {
      const ss = window.__pinia._s.get('search');
      ss.scopeEngine = 'demo';
      await new Promise((x) => setTimeout(x, 60));
      ss.pickedSourceId = 'demo';
      ss.keyword = '我的';
      await ss.doSearch();
      const scope = ss.perSrc['demo'];
      if (!scope) return { err: 'no-scope' };
      scope.pages[0].push({
        kind: 'book', title: '信息超长的书名会被截断但正文区会很高',
        subtitle: '这是一段非常长的副标题用来把卡片正文撑高 —— '.repeat(6),
        cover: '', payload: { author: '长信息作者', lastChapter: '第999章' },
      });
      await new Promise((x) => setTimeout(x, 600));
      const cards = [...document.querySelectorAll('.sg-card')];
      const card = cards[cards.length - 1];
      if (!card) return { err: 'no-card', view: ss.viewSourceId, sg: document.querySelectorAll('.single-grid').length, cards: cards.length, perPages: (ss.perSrc['demo'] && ss.perSrc['demo'].pages ? ss.perSrc['demo'].pages.map((p) => p.length) : null), scrollHtml: (document.querySelector('.result-scroll') && document.querySelector('.result-scroll').innerHTML.replace(/\s+/g, ' ').slice(0, 260)) || null, busy: [...ss.busySourceIds] };
      const wrap = card.querySelector('.cover-wrap');
      const acts = card.querySelector('.cover-actions');
      if (!wrap || !acts) return { err: 'no-wrap' };
      // 封面 = wrap 的第一个子元素（CoverImage 根：img.cv-img 或 div.cv-gen —— cover 为空时走 cv-gen）
      const cover = wrap.firstElementChild;
      const wr = wrap.getBoundingClientRect();
      const ar = acts.getBoundingClientRect();
      const cr = cover ? cover.getBoundingClientRect() : null;
      return {
        wrapH: Math.round(wr.height),
        coverH: cr ? Math.round(cr.height) : null,
        actBottom: Math.round(ar.bottom),
        coverBottom: cr ? Math.round(cr.bottom) : null,
        cards: cards.length,
      };
    })()`);
    check(!!b1 && !b1.err && b1.coverH != null && Math.abs(b1.wrapH - b1.coverH) <= 2,
      '★ 单源视图：cover-wrap 高度 = 封面高度（' + JSON.stringify(b1) + '，不再被长信息拉伸到卡片全高）');
    check(!!b1 && !b1.err && b1.coverBottom != null && b1.actBottom <= b1.coverBottom + 2,
      '★ 悬浮按钮底边 ≤ 封面底边（act=' + (b1 && b1.actBottom) + ' ≤ cover=' + (b1 && b1.coverBottom) + '+2，贴在封面上不脱离）');

    // B2 防空转：聚合视图的 item-card 共用同一类，同样不脱离
    await evalJs(`(async () => {
      const ss = window.__pinia._s.get('search');
      ss.pickedSourceId = null;
      await ss.doSearch();
      return true;
    })()`);
    await waitFor(() => evalJs(`!!document.querySelector('.item-card .cover-wrap')`));
    const b2 = await evalJs(`(() => {
      const card = [...document.querySelectorAll('.item-card')].find((c) => c.querySelector('.cover-wrap'));
      if (!card) return null;
      const wrap = card.querySelector('.cover-wrap');
      const cover = wrap.firstElementChild;
      const wr = wrap.getBoundingClientRect();
      const cr = cover ? cover.getBoundingClientRect() : null;
      const ar = card.querySelector('.cover-actions').getBoundingClientRect();
      return { wrapH: Math.round(wr.height), coverH: cr ? Math.round(cr.height) : null, actBottom: Math.round(ar.bottom), coverBottom: cr ? Math.round(cr.bottom) : null };
    })()`);
    check(!!b2 && b2.coverH != null && Math.abs(b2.wrapH - b2.coverH) <= 2 && b2.actBottom <= b2.coverBottom + 2,
      '★ 聚合视图同款修复（wrap ' + (b2 && b2.wrapH) + ' vs 封面 ' + (b2 && b2.coverH) + '，按钮底 ' + (b2 && b2.actBottom) + ' ≤ 封面底 ' + (b2 && b2.coverBottom) + '+2）');
    // 发现页网格/列表本就无此问题（poster-wrap 纵向 / 按钮在正文流），不重复量测。

    /* ================= C. 换源弹窗 30 可调 + 按钮改名（#289） ================= */
    console.log('\n【C 换源弹窗：源数可调 + 重新搜索（#289）】');
    // 重载甩掉 B 段的 store 状态
    await evalJs('location.reload(); true');
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia')) break; await sleep(400); }
    await sleep(1500);
    const cOpen = await evalJs(OPEN_DEMO_DETAIL);
    check(!!cOpen && cOpen.hasToc === true, '打开 demo 源书详情');
    await evalJs(STUB_COUNT);
    await clickSel('[data-tool-detail="switch"]');
    await waitFor(() => evalJs(`!!document.querySelector('.mask .sw-ctrl')`));
    const c1 = await evalJs(`(() => {
      const dlg = document.querySelector('.mask .dlg');
      const sel = dlg.querySelector('.sw-n');
      return sel ? { val: Number(sel.value), opts: [...sel.options].map((o) => o.textContent.trim()) } : null;
    })()`);
    check(!!c1 && c1.val === 30, '★ 范围下拉在（.sw-n），默认前 30 源（选项：' + JSON.stringify(c1 && c1.opts) + '）');

    const calls0 = await evalJs(`window.__aggCalls`);
    await evalJs(`(() => {
      const sel = document.querySelector('.mask .sw-n');
      sel.value = '10';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return 'ok';
    })()`);
    await sleep(900);
    const c2 = await evalJs(`({ calls: window.__aggCalls, scope: (document.querySelector('.sw-scope') && document.querySelector('.sw-scope').textContent.trim()) || '' })`);
    check(!!c2 && c2.calls > calls0 && c2.scope.includes('10'),
      '★ 改成 10 ⇒ 自动重搜（fetch 桩计数 ' + calls0 + ' → ' + c2.calls + '）且「对 10 个源搜索」（' + JSON.stringify(c2 && c2.scope) + '）');

    const c3 = await evalJs(`[...document.querySelectorAll('.sw-ctrl button')].map((b) => (b.textContent || '').trim())`);
    check((c3 || []).some((t) => t.includes('重新搜索')) && !(c3 || []).some((t) => t.includes('刷新')),
      '★ 按钮文案 = 「⟳ 重新搜索」（不再是「刷新」：' + JSON.stringify(c3) + '）');
    // 收起弹窗，回详情态
    await evalJs(`(() => { const m = document.querySelector('.mask'); const x = m && m.querySelector('.dlg-head .btn.ghost'); if (x) x.click(); return 'ok'; })()`);
    await sleep(400);

    /* ================= D. 搜索浮层：清空 / 历史 / 滚动翻页（#288） ================= */
    console.log('\n【D 搜索浮层：清空 / 历史 / 滚动翻页（#288）】');
    await evalJs('location.reload(); true');
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia')) break; await sleep(400); }
    await sleep(1500);
    await nav('#/source-mgr', 2500);
    await evalJs(`localStorage.removeItem('yuedu.srcSearchHistory'); 'ok'`); // 干净起点
    await openSrcSearch('演示源');
    // D1 第一次搜索（桩按 page）
    await evalJs(STUB_PAGES);
    await evalJs(`(() => {
      const i = document.querySelector('.ss-bar .kw');
      i.value = '桩词';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })()`);
    await evalJs(`(() => { const b = [...document.querySelectorAll('.ss-bar button')].find((x) => (x.textContent || '').includes('搜索')); if (b) b.click(); return 'ok'; })()`);
    const d1cards = await waitFor(() => evalJs(`document.querySelectorAll('.mask .pcard').length`), 15000);
    check((d1cards ?? 0) >= 20, '★ 搜索出桩数据（page1 = 24 条不同作品 → ' + d1cards + ' 卡）');
    // 关 → 重开 ⇒ 输入框已清空（结果会话保留）
    await evalJs(`(() => { const m = [...document.querySelectorAll('.mask')].find((x) => (x.textContent || '').includes('⌕ 搜索')); const x = m && m.querySelector('.dlg-head .btn.ghost'); if (x) x.click(); return 'ok'; })()`);
    await sleep(400);
    await openSrcSearch('演示源');
    const d1 = await evalJs(`({
      kw: (document.querySelector('.ss-bar .kw') && document.querySelector('.ss-bar .kw').value) || '',
      cards: document.querySelectorAll('.mask .pcard').length,
      idle: [...document.querySelectorAll('.mask .dlg-body .hint')].map((h) => h.textContent.trim()).join('|')
    })`);
    // `#291` 打开 = 全新会话：输入框/结果/页码全清，且不自动搜索（空态提示出现）
    check(d1.kw === '', '★ 重开浮层 ⇒ 输入框已清空（残留值 = ' + JSON.stringify(d1.kw) + '）');
    check(d1.cards === 0, '  重开 ⇒ 上次结果不残留（卡片数 = ' + d1.cards + '）');
    check(/输入关键词开始搜索/.test(d1.idle || ''), '  重开 ⇒ 不自动搜索，空态提示出现（' + JSON.stringify(d1.idle) + '）');

    // D2 点输入框 ⇒ 历史面板：含「桩词」chip；× 单删
    await evalJs(`(() => { const i = document.querySelector('.ss-bar .kw'); i.focus(); i.click(); return 'ok'; })()`);
    await sleep(400);
    const d2 = await evalJs(`(() => {
      const p = document.querySelector('.hist-panel');
      if (!p) return null;
      return { chips: [...p.querySelectorAll('.hist-chip')].map((c) => (c.textContent || '').replace('×', '').trim()), hasClear: !!p.querySelector('.hist-clear') };
    })()`);
    check(!!d2 && d2.chips.includes('桩词') && d2.hasClear === true,
      '★ 点输入框 ⇒ 历史面板弹出，含「桩词」chip + 「清空历史」（' + JSON.stringify(d2 && d2.chips) + '）');
    await evalJs(`(() => { const x = document.querySelector('.hist-chip .hist-x'); if (x) x.click(); return 'ok'; })()`);
    await sleep(300);
    const d2b = await evalJs(`({ chips: [...document.querySelectorAll('.hist-chip')].map((c) => (c.textContent || '').replace('×', '').trim()), ls: localStorage.getItem('yuedu.srcSearchHistory') })`);
    check(!!d2b && d2b.chips.length === 0 && (d2b.ls === '[]' || d2b.ls === null),
      '★ chip 的 × 单删 ⇒ 面板与 localStorage 同步删（' + JSON.stringify(d2b && d2b.ls) + '）');

    // D3 再搜一次 → 「清空历史」⇒ 全空
    await evalJs(`(() => {
      const i = document.querySelector('.ss-bar .kw');
      i.value = '桩词';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      const b = [...document.querySelectorAll('.ss-bar button')].find((x) => (x.textContent || '').includes('搜索'));
      if (b) b.click();
      return 'ok';
    })()`);
    await waitFor(() => evalJs(`document.querySelectorAll('.mask .pcard').length >= 10`), 15000);
    await evalJs(`(() => { const i = document.querySelector('.ss-bar .kw'); i.focus(); i.click(); return 'ok'; })()`);
    await sleep(300);
    await evalJs(`(() => { const c = document.querySelector('.hist-clear'); if (c) c.click(); return 'ok'; })()`);
    await sleep(300);
    const d3 = await evalJs(`({ chips: document.querySelectorAll('.hist-chip').length, ls: localStorage.getItem('yuedu.srcSearchHistory') })`);
    check(!!d3 && d3.chips === 0 && (d3.ls === null || d3.ls === '[]'),
      '★ 「清空历史」⇒ 面板 chips 与 localStorage 一起清（' + JSON.stringify(d3) + '）');

    // D4 滚动到底自动翻页：page1 已 12 卡；滚 dlg-body 到底 ⇒ page2 +3 卡
    const d4a = await evalJs(`document.querySelectorAll('.mask .pcard').length`);
    await evalJs(`(() => {
      const b = document.querySelector('.mask .dlg-body');
      b.scrollTop = b.scrollHeight;
      b.dispatchEvent(new Event('scroll', { passive: true }));
      return 'ok';
    })()`);
    const d4 = await waitFor(() => evalJs(`(() => {
      const n = document.querySelectorAll('.mask .pcard').length;
      return n > ${d4a} ? n : null;
    })()`), 12000);
    check((d4 ?? 0) > d1cards, '★ 滚到底 ⇒ 自动加载下一页（' + d1cards + ' → ' + d4 + ' 卡，桩 page2 = +3 条）');

    // D5 再滚 ⇒ page3 空轮 ⇒ 「已到底」+ 兜底按钮消失
    await evalJs(`(() => {
      const b = document.querySelector('.mask .dlg-body');
      b.scrollTop = b.scrollHeight;
      b.dispatchEvent(new Event('scroll', { passive: true }));
      return 'ok';
    })()`);
    const d5 = await waitFor(() => evalJs(`(() => {
      const txt = [...document.querySelectorAll('.mask .dlg-body .hint')].map((h) => h.textContent.trim()).join('|');
        return /已到底/.test(txt) ? txt : null;
    })()`), 12000);
    check(!!d5, '★ 空轮 ⇒ 「已到底」提示出现、加载按钮消失（' + JSON.stringify(d5) + '）');

    console.log('\n===== 结果：' + pass + ' 过 / ' + fail + ' 败 =====');
    process.exitCode = fail ? 1 : 0;
  } finally {
    try { server.kill(); } catch {}
    try { chrome.kill(); } catch {}
  }
}

main().catch((e) => { console.error('探针异常：', e); process.exit(2); });
