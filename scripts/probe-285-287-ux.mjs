/**
 * `#285`/`#286`/`#287` 三合一验收探针（用户 2026-10-05 晚三条 Add）。
 *
 * ## 断言清单
 * A. **单源定搜展示统一**（`#285`）：源列表选中单源后点搜索 ⇒ 直接进单源视图
 *    （列表 1→3 列，与多源聚合点单源同款）；**无**「返回聚合结果」按钮（无聚合可回），
 *    但「刷新本源」在；防空转：多源聚合点源名进单源视图时「返回聚合结果」**仍在**。
 * B. **换源弹窗重构**（`#286`）：
 *    B1 修重叠：弹窗遮罩不在 `.se-scroll`（z-1 层叠上下文）里，弹窗头部不被标题栏盖住；
 *    B2 打开即自动搜索（不打任何按钮就有结果卡）；
 *    B3 源 chip 显示**源名称**（不是书名）+ 作者 + 最新章节；
 *    B4 控制行：分组筛选 + ☑校验作者 + ☑按响应时间 + ⟳刷新；底部**没有**「重新搜索」（去重）；
 *    B5 勾「校验作者」⇒ 同名不同作者拆卡（1 卡 → 2 卡）；
 *    B6 点其它源 chip ⇒ emit pick（弹窗关闭 → switchBookSource）。
 *    ★ B 段用 fetch 桩拦 `/api/aggregate/search` 注入合成 SSE（双源、作者不同）——
 *      沙箱里只有一个离线可出数的源（内置演示源），不桩就没有「其它源」可验；
 *      桩只拦这一条 URL，进 dialog 的真实代码路径（事件解析 / 归并 / 渲染）原样跑。
 * C. **搜索浮层 + 操作列**（`#287`，`#293` 起 🔍 收进 ⋯）：
 *    C1 源管理行内常驻按钮 = 编辑 / 置顶(SVG) / ⋯更多 共 3 个；
 *    C2 ⋯ 菜单「置底」是内联 SVG（与置顶组件同风格）；
 *    C3 点 ⋯ 菜单里的「🔍 搜索…」⇒ 搜索浮层打开（范围 = 源：演示源）；
 *    C4 输入关键词搜索 ⇒ 发现页同款封面卡片（.pcard）出现；⟳ 刷新按钮在且可点；
 *    C5 发现页右栏标题行有「⌕ 搜索」按钮，点开同一浮层。
 *
 * 纪律：临时实例 + 独立数据目录（不碰 3000）；模板字符串内注释不能有反引号
 *      （改完先跑 `pnpm check:probes`，50ms 就能发现这个错，别等跑两分钟）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3537);
const APP = 'http://127.0.0.1:' + PORT;
const CDP = Number(process.env.SMOKE_CDP ?? 9451);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-285');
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

/** 打开 demo 源一本书的**详情页**（不进正文 —— 换源按钮在详情视图，#256 的 OPEN_DEMO_BOOK 精简版） */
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

/** fetch 桩：拦 /api/aggregate/search 注入合成 SSE（demo=当前源 / demo-b=另一源，同名书不同作者） */
const STUB_FETCH = `(function () {
  const events = [
    { type: 'items', sourceId: 'demo', items: [
      { kind: 'book', title: '夜无疆', cover: '', payload: { bookUrl: '/a', author: '作者甲', lastChapter: '第100章 大结局' } },
    ] },
    { type: 'items', sourceId: 'demo-b', items: [
      { kind: 'book', title: '夜无疆', cover: '', payload: { bookUrl: '/b', author: '作者乙', lastChapter: '第200章 终章' } },
    ] },
    { type: 'done', sourceId: 'demo', ok: true },
    { type: 'done', sourceId: 'demo-b', ok: true },
    { type: 'scan', scanned: ['demo', 'demo-b'], ok: ['demo', 'demo-b'], failed: {} },
  ];
  const body = events.map((e) => 'data: ' + JSON.stringify(e)).join('\\n\\n') + '\\n\\n';
  const real = window.fetch.bind(window);
  window.fetch = function (url, opts) {
    if (String(url).includes('/api/aggregate/search')) {
      return Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
    }
    return real(url, opts);
  };
  return 'stubbed';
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

    /* ================= A. 单源定搜展示统一（#285） ================= */
    console.log('\n【A 单源定搜展示统一（#285）】');
    // store 是惰性实例化 ⇒ 先进搜索页让 useSearchStore() 跑起来（#275 探针同款前置）
    await nav('#/search', 2500);
    // A1 store：选中单源（内置演示源）后 doSearch ⇒ 自动进单源视图
    const a1 = await evalJs(`(async () => {
      const ss = window.__pinia._s.get('search');
      // ⚠️ 时序：scopeEngine 的 watch 会清 pickedSourceId（flush 在 microtask）——
      // 同一 tick 里连写两个属性，watch 回调在 doSearch 的 await 点执行 ⇒ 选中被清掉。
      // 真实用户操作（先选引擎、再选源、再点搜索）之间有真实间隔 ⇒ 探针也分两拍写。
      ss.scopeEngine = 'demo';
      await new Promise((x) => setTimeout(x, 60));
      ss.pickedSourceId = 'demo';
      ss.keyword = '我的';
      await ss.doSearch();
      return { view: ss.viewSourceId, total: ss.perSrc['demo'] ? ss.perSrc['demo'].totalCount : 0 };
    })()`);
    check(!!a1 && a1.view === 'demo' && a1.total >= 2,
      '★ 单源定搜 ⇒ 自动进单源视图（viewSourceId=' + JSON.stringify(a1 && a1.view) + '，该源 ' + (a1 && a1.total) + ' 条）');

    // A2 UI：单源网格（1→3 列）而不是聚合分组
    const a2 = await waitFor(() => evalJs(`(() => ({
      grid: !!document.querySelector('.single-grid'),
      tabs: !!document.querySelector('.kind-tabs'),
    }))()`));
    check(!!a2 && a2.grid === true && a2.tabs === false,
      '★ 结果 = 单源列表网格（.single-grid 有 / .kind-tabs 无，与多源聚合点单源同款）');

    // A3：无「返回聚合结果」按钮（单源定搜没有聚合可回）
    const a3 = await evalJs(`[...document.querySelectorAll('.single-head button, .result-scroll button')].some((b) => (b.textContent || '').includes('返回聚合结果'))`);
    check(a3 === false, '★ 单源定搜视图**没有**「返回聚合结果」按钮');

    // A4：有「刷新本源」
    const a4 = await evalJs(`[...document.querySelectorAll('.single-head button')].some((b) => (b.textContent || '').includes('刷新本源'))`);
    check(a4 === true, '「⟳ 刷新本源」按钮在');

    // A5 防空转：多源聚合（pickedSourceId=null）点源名进单源视图 ⇒ 返回聚合按钮**在**
    await evalJs(`(async () => {
      const ss = window.__pinia._s.get('search');
      ss.pickedSourceId = null;
      await ss.doSearch();
      return true;
    })()`);
    const aggOk = await waitFor(() => evalJs(`!!document.querySelector('.item-card')`));
    check(!!aggOk, '防空转前置：多源聚合视图有结果卡');
    await clickSel('.src-bar-row .cs-chip'); // 第一枚 chip = 演示源（候选池按序）
    const a5 = await waitFor(() => evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const hasBack = [...document.querySelectorAll('.single-head button')].some((b) => (b.textContent || '').includes('返回聚合结果'));
      return ss.viewSourceId && hasBack ? ss.viewSourceId : null;
    })()`));
    check(a5 === 'demo', '★ 防空转：多源聚合点源名 ⇒ 单源视图且「返回聚合结果」仍在（view=' + JSON.stringify(a5) + '）');

    /* ================= B. 换源弹窗重构（#286） ================= */
    console.log('\n【B 换源弹窗重构（#286）】');
    const opened = await evalJs(OPEN_DEMO_DETAIL);
    check(!!opened && opened.hasToc === true, '打开 demo 源书详情（' + JSON.stringify(opened) + '）');
    await evalJs(STUB_FETCH);
    check(true, '注入 fetch 桩（/api/aggregate/search → 双源合成 SSE）');
    const swClick = await clickSel('[data-tool-detail="switch"]');
    check(swClick === 'ok', '点详情页「⇄ 换源」');
    const dlgUp = await waitFor(() => evalJs(`!!document.querySelector('.mask .dlg') && [...document.querySelectorAll('.mask .dlg-head b')].some((b) => (b.textContent || '').trim() === '换源')`));
    check(!!dlgUp, '换源弹窗打开');

    // B1 重叠修复：遮罩不在 .se-scroll 层叠上下文里 + 弹窗头部没被标题栏盖住
    const b1 = await evalJs(`(() => {
      const mask = document.querySelector('.mask');
      const dlg = mask && mask.querySelector('.dlg');
      if (!dlg) return { err: 'no-dlg' };
      const scroll = document.querySelector('.se-scroll');
      const inScroll = scroll ? scroll.contains(mask) : false;
      const hr = dlg.getBoundingClientRect();
      const el = document.elementFromPoint(hr.left + hr.width / 2, Math.max(2, hr.top + 10));
      return { inScroll, covered: el ? !dlg.contains(el) : true, top: Math.round(hr.top) };
    })()`);
    check(!!b1 && b1.inScroll === false && b1.covered === false,
      '★ 遮罩已脱离 .se-scroll 层叠上下文，弹窗头部不被标题栏盖住（' + JSON.stringify(b1) + '）');

    // B2 打开即自动搜索（没点任何按钮就有结果卡）
    const b2 = await waitFor(() => evalJs(`document.querySelectorAll('.sw-card').length`), 8000);
    check(b2 >= 1, '★ 弹窗打开即自动发起搜索并出结果（' + b2 + ' 张聚合卡）');

    // B3 源 chip = 源名称（≠ 书名）+ 作者 + 最新章节
    const b3 = await evalJs(`(() => {
      const out = [];
      for (const c of document.querySelectorAll('.sw-chip')) {
        out.push({
          nm: (c.querySelector('.sw-nm') && c.querySelector('.sw-nm').textContent.trim()) || '',
          lns: [...c.querySelectorAll('.sw-ln')].map((x) => x.textContent.trim()),
          cur: c.disabled,
        });
      }
      return out;
    })()`);
    const nmCur = (b3 || []).find((x) => x.cur), nmOther = (b3 || []).find((x) => !x.cur);
    check(!!nmCur && nmCur.nm.includes('演示源') && !nmCur.nm.includes('夜无疆')
      && !!nmOther && nmOther.nm === 'demo-b',
      '★ chip 第一行 = 源名称不是书名（' + (b3 || []).map((x) => x.nm).join(' | ') + '，卡标题=夜无疆）');
    check((b3 || []).some((x) => x.lns.some((l) => l.includes('作者甲')))
      && (b3 || []).some((x) => x.lns.some((l) => l.includes('最新：第100章'))),
      '★ chip 带作者行 + 最新章节行（' + JSON.stringify((b3 || []).map((x) => x.lns)) + '）');

    // B4 控制行：分组筛选 + 两个复选框 + 刷新；底部无「重新搜索」
    const b4 = await evalJs(`(() => {
      const dlg = document.querySelector('.mask .dlg');
      return {
        cks: [...dlg.querySelectorAll('.sw-ck')].map((x) => x.textContent.trim()),
        hasGroup: !!dlg.querySelector('.sg-btn'),
        refresh: [...dlg.querySelectorAll('button')].some((b) => (b.textContent || '').includes('重新搜索')),
        foot: [...dlg.querySelectorAll('.dlg-foot button')].map((b) => (b.textContent || '').trim()),
        // 实证用：控制行里到底有哪些按钮（探针自检，不进断言）
        ctrlBtns: [...dlg.querySelectorAll('.sw-ctrl button')].map((b) => (b.textContent || '').trim()),
      };
    })()`);
    check(!!b4 && b4.hasGroup === true, '★ 分组筛选组件在（换分组对该分组源重搜）');
    check(!!b4 && b4.cks.some((t) => t.includes('校验作者')) && b4.cks.some((t) => t.includes('按响应时间')),
      '★ ☑校验作者 / ☑按响应时间 复选框在（' + JSON.stringify(b4 && b4.cks) + '）');
    check(!!b4 && b4.refresh === true && b4.foot.length === 1 && b4.foot[0] === '关闭',
      '★ 控制行「⟳ 重新搜索」在（#289 改名：刷新 → 重新搜索）；底部「重新搜索」去重只留一处（ctrlBtns = ' + JSON.stringify(b4 && b4.ctrlBtns) + '，foot = ' + JSON.stringify(b4 && b4.foot) + '）');

    // B5 勾「校验作者」⇒ 同名不同作者拆卡。
    // ★ 判据说明：拆卡后「只含当前源(demo)」的那张会被 switchable 过滤掉（正确行为）——
    //   所以断言的不是「卡数 1→2」，而是**合并态与拆分态的卡结构变化**：
    //   关 = 一张卡含 2 枚 chip（作者甲+乙 并一张）；开 = 每卡 1 chip 且只剩作者乙卡（甲卡被滤）。
    const b5before = await evalJs(`(() => {
      const cards = [...document.querySelectorAll('.sw-card')];
      return cards.map((c) => [...c.querySelectorAll('.sw-chip .sw-ln')].map((x) => x.textContent.trim()));
    })()`);
    await evalJs(`(() => {
      const ck = [...document.querySelectorAll('.sw-ck')].find((x) => x.textContent.includes('校验作者'));
      ck.querySelector('input').click();
      window.__ckState = ck.querySelector('input').checked;
      return 'ok';
    })()`);
    await sleep(500);
    const b5 = await evalJs(`(() => {
      const cards = [...document.querySelectorAll('.sw-card')];
      return {
        ck: window.__ckState,
        cards: cards.map((c) => [...c.querySelectorAll('.sw-chip .sw-ln')].map((x) => x.textContent.trim())),
        chipCounts: cards.map((c) => c.querySelectorAll('.sw-chip').length),
      };
    })()`);
    const merged = (b5before || []).some((lns) => lns.some((l) => l.includes('作者甲')) && lns.some((l) => l.includes('作者乙')));
    const split = !!b5 && b5.ck === true && b5.cards.length >= 1
      && (b5.chipCounts || []).every((n) => n <= 1)
      && (b5.cards.flat().some((l) => l.includes('作者乙')) && !b5.cards.flat().some((l) => l.includes('作者甲')));
    check(merged && split,
      '★ 勾「校验作者」⇒ 同名不同作者拆卡（关：1 卡 2 chip → 开：每卡 1 chip，' + JSON.stringify(b5 && b5.cards) + '；只含当前源的甲卡按既有规则被滤出列表）');
    // 还原（保持后续场景口径一致）
    await evalJs(`(() => {
      const ck = [...document.querySelectorAll('.sw-ck')].find((x) => x.textContent.includes('校验作者'));
      ck.querySelector('input').click();
      return 'ok';
    })()`);
    await sleep(400);

    // B6 点其它源 chip ⇒ emit pick（弹窗关闭）
    const b6click = await evalJs(`(() => {
      const chip = [...document.querySelectorAll('.sw-chip')].find((c) => !c.disabled);
      if (!chip) return 'no-chip';
      chip.click();
      return 'ok';
    })()`);
    await sleep(600);
    const b6gone = await evalJs(`!document.querySelector('.mask .dlg')`);
    check(b6click === 'ok' && b6gone === true, '★ 点其它源 chip ⇒ pick 事件发出、弹窗关闭（进同名章节回落逻辑复用 #274）');

    /* ================= C. 搜索浮层 + 操作列（#287） ================= */
    console.log('\n【C 搜索浮层 + 操作列（#287）】');
    // 重载页面甩掉 B 段的 fetch 桩与阅读器状态
    await evalJs('location.reload(); true');
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia')) break; await sleep(400); }
    await sleep(1500);
    await nav('#/source-mgr', 2500);

    const rowSel = `(function () {
      const row = [...document.querySelectorAll('tbody tr')].find((r) => (r.textContent || '').includes('演示源'));
      if (!row) return null;
      const ops = row.querySelector('td.src-ops');
      if (!ops) return null;
      const btns = [...ops.querySelectorAll(':scope > button')];
      return btns.map((b) => ({
        t: (b.textContent || '').trim(),
        title: b.getAttribute('title') || '',
        svg: !!b.querySelector('svg'),
      }));
    })()`;
    const c1 = await evalJs(rowSel);
    // `#293` 起行内不再直露 🔍（收进 ⋯ 菜单）⇒ 常驻 = 编辑 / 置顶(SVG) / ⋯ 共 3 个
    check(Array.isArray(c1) && c1.length === 3
      && c1[0].t === '编辑' && c1[1].svg === true && c1[2].t === '⋯',
      '★ 行内常驻按钮 = 编辑 / 置顶(SVG) / ⋯更多 共 3 个（`#293` 起 🔍 收进 ⋯）（' + JSON.stringify(c1) + '）');

    // C2 ⋯ 菜单「置底」是内联 SVG
    await evalJs(`(() => {
      const row = [...document.querySelectorAll('tbody tr')].find((r) => (r.textContent || '').includes('演示源'));
      const more = [...(row ? row.querySelectorAll('td.src-ops > button') : [])].find((b) => (b.textContent || '').trim() === '⋯');
      if (more) more.click();
      return 'ok';
    })()`);
    await sleep(400);
    const c2 = await evalJs(`(() => {
      const item = [...document.querySelectorAll('.src-ops-menu .src-ops-mi')].find((b) => (b.textContent || '').includes('置底'));
      return item ? { hasSvg: !!item.querySelector('svg'), txt: item.textContent.trim() } : null;
    })()`);
    check(!!c2 && c2.hasSvg === true, '★ ⋯ 菜单「置底」= 内联 SVG（与置顶同风格，' + JSON.stringify(c2) + '）');
    await evalJs(`document.body.click(); 'ok'`); // 收菜单
    await sleep(300);

    // C3 ⋯ 菜单里的「🔍 搜索…」⇒ 搜索浮层（范围 = 该源）
    // ⚠️ `#293` 起行内不再有 🔍 按钮（收进 ⋯）——旧版这里直接 `td.src-ops > button[title*="搜索这个源"]`
    //    点不到任何东西（`btn` 为 null 却不报错），下一段的断言就只会看到「浮层没开」。
    await evalJs(`(() => {
      const row = [...document.querySelectorAll('tbody tr')].find((r) => (r.textContent || '').includes('演示源'));
      const more = row && [...row.querySelectorAll('td.src-ops > button')].find((b) => (b.textContent || '').trim() === '⋯');
      if (more) more.click();
      return 'ok';
    })()`);
    await sleep(350);
    await evalJs(`(() => {
      const item = [...document.querySelectorAll('.src-ops-menu .src-ops-mi')].find((b) => (b.textContent || '').includes('搜索'));
      if (item) item.click();
      return 'ok';
    })()`);
    await sleep(600);
    const c3 = await evalJs(`(() => {
      const heads = [...document.querySelectorAll('.mask .dlg-head')];
      const h = heads.find((x) => (x.textContent || '').includes('⌕ 搜索'));
      if (!h) return null;
      return { sub: (h.querySelector('.sub') && h.querySelector('.sub').textContent.trim()) || '' };
    })()`);
    check(!!c3 && c3.sub.includes('源：演示源'), '★ ⋯ 菜单「🔍 搜索…」⇒ 浮层打开，范围标注 = ' + JSON.stringify(c3 && c3.sub));

    // C4 搜索出发现页同款封面卡片 + 刷新可点
    await evalJs(`(() => {
      const i = document.querySelector('.ss-bar .kw');
      i.value = '我的';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })()`);
    await evalJs(`(() => {
      const b = [...document.querySelectorAll('.ss-bar button')].find((x) => (x.textContent || '').includes('搜索'));
      if (b) b.click();
      return 'ok';
    })()`);
    const c4 = await waitFor(() => evalJs(`document.querySelectorAll('.mask .pcard').length`), 20000);
    check((c4 ?? 0) >= 1, '★ 搜索出发现页同款封面卡片（.pcard × ' + c4 + '）');
    const c4b = await evalJs(`(() => {
      const b = [...document.querySelectorAll('.ss-bar button')].find((x) => (x.textContent || '').includes('刷新'));
      return b ? { has: true, disabled: b.disabled } : { has: false };
    })()`);
    check(!!c4b && c4b.has === true && c4b.disabled === false, '⟳ 刷新按钮在且可点（重拉搜索结果）');
    const c4c = await evalJs(`(() => {
      const card = document.querySelector('.mask .pcard');
      if (!card) return null;
      return {
        title: (card.querySelector('.pc-title') && card.querySelector('.pc-title').textContent.trim().slice(0, 18)) || '',
        lines: [2, 3].map((n) => (card.querySelector('.pc-line' + n) && card.querySelector('.pc-line' + n).textContent.trim().slice(0, 16)) || ''),
        actions: !!card.querySelector('.cover-actions'),
      };
    })()`);
    check(!!c4c && c4c.actions === true && c4c.lines.some((l) => l.includes('演示作者')),
      '★ 卡片 = 悬浮详情/阅读 + 三行信息（书名/作者/最新章节：' + JSON.stringify(c4c) + '）');
    // 关浮层
    await evalJs(`(() => {
      const masks = [...document.querySelectorAll('.mask')].filter((m) => m.querySelector('.dlg-head') && (m.querySelector('.dlg-head').textContent || '').includes('⌕ 搜索'));
      const x = masks[0] && masks[0].querySelector('.dlg-head .btn.ghost');
      if (x) x.click();
      return 'ok';
    })()`);
    await sleep(400);

    // C5 发现页右栏「⌕ 搜索」⇒ 同一浮层（★ 路由是 /discovery/books，不是 /discover）。
    // ★ 左栏池 = discoverableSources('legado')（kind 过滤）⇒ demo 源不在列表 ——
    //   断言改为「scope = 当前选中的那个源」，不挑特定源。
    await nav('#/discovery/books', 3000);
    const curSrc = await evalJs(`(() => {
      const b = window.__pinia._s.get('discover');
      const st = b && b.buckets && b.buckets['legado'];
      const stx = window.__pinia._s.get('sources');
      const s = st && stx ? stx.sources.find((x) => x.id === st.sourceId) : null;
      return s ? s.name || s.id : null;
    })()`);
    check(!!curSrc, '发现页当前已选中源（' + JSON.stringify(curSrc) + '）');
    const c5btn = await evalJs(`(() => {
      const head = document.querySelector('.right-head');
      if (!head) return 'no-head';
      const b = [...head.querySelectorAll('button')].find((x) => (x.textContent || '').includes('搜索'));
      if (!b) return 'no-btn';
      return { disabled: b.disabled };
    })()`);
    check(!!c5btn && typeof c5btn === 'object' && c5btn.disabled === false,
      '发现页右栏标题行有「⌕ 搜索」按钮（未禁用；' + JSON.stringify(c5btn) + '）');
    await evalJs(`(() => {
      const head = document.querySelector('.right-head');
      if (!head) return 'no-head';
      const b = [...head.querySelectorAll('button')].find((x) => (x.textContent || '').includes('搜索'));
      if (b) b.click();
      return 'ok';
    })()`);
    await sleep(600);
    const c5 = await evalJs(`(() => {
      const heads = [...document.querySelectorAll('.mask .dlg-head')];
      const h = heads.find((x) => (x.textContent || '').includes('⌕ 搜索'));
      return h ? ((h.querySelector('.sub') && h.querySelector('.sub').textContent.trim()) || '') : null;
    })()`);
    check(!!c5 && String(c5).startsWith('源：') && String(c5) === '源：' + curSrc,
      '★ 发现页点「⌕ 搜索」⇒ 同一浮层，范围 = 当前源（' + JSON.stringify(c5) + '）');

    console.log('\n===== 结果：' + pass + ' 过 / ' + fail + ' 败 =====');
    process.exitCode = fail ? 1 : 0;
  } finally {
    try { server.kill(); } catch {}
    try { chrome.kill(); } catch {}
  }
}

main().catch((e) => { console.error('探针异常：', e); process.exit(2); });
