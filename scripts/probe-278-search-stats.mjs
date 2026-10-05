/**
 * `#278` 聚合搜索 · 统计口径 + 工具栏纠偏 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3608 SMOKE_CDP=9518 node scripts/probe-278-search-stats.mjs
 * ```
 *
 * ## 背景（用户实测 #278）
 *  - 腾讯漫画单源命中 135 条，聚合「漫画 共26组」「命中176组」不动 —— 复现结论：
 *    归并链路本身是好的（点击单源动态加载即时并入 computed 链），差异来自**口径**：
 *    单源视图显示**原始条数**、聚合统计 **dedup 后组数** —— 漫画源的分话/重复数据
 *    （`第N话` 被 normalizeTitleForDedup 剥掉）135 条塌缩成极少新组。
 *    ⇒ 修法 = 组数 + **全量原始条数**并排展示（统计行 + 分组头）。
 *  - 位置1：选中单源后按钮显示原始 id（URL）而非原名称；按钮高度与两侧下拉不一致。
 *  - 位置2：分类条与候选数/首批/并发/统计挤一行 —— 应独占一行（1 个源也占整行）。
 *
 * ## 造数（本地 mock HTTP 书源 ×3 —— ⚠️ 每源**独立端口**：源唯一键 = bookSourceUrl 规范化，
 *          同端口三个源会 id 撞车只剩 1 个 —— 探针第一版踩过）
 *  - 甲/乙源：每页 5 条**不同**标题，3 页后空页。丙源：**每页都返回同样 5 条**（分话/重复型）。
 *  - initialPoolSize=3 ⇒ 三源都搜第 1 页：基线 15 组 · 15 条。
 *
 * ## 判据（★ = 防空转）
 *  R1 ★ 初始聚合 = 15 组 · 15 条（3 源 × 各 5 条第 1 页）；
 *  R2 ★ 点乙书源 chip ⇒ 单源自动翻页 15 条原始 ⇒ 返回聚合「命中 25 组 · 30 条」——动态加载并入全量；
 *  R3 ★ 点丙书源 chip（每页重复）⇒ 单源 100 条原始（20 页护栏）⇒ 归并 +0 组
 *       ⇒「命中 25 组 · 130 条」——dedup 语义 + 全量条数把「数据没丢」摆到明面上；
 *  U1 ★ 位置1：选中单源按钮显示**原名称**「甲书源」（不是 URL）；
 *  U2 ★ 位置1：按钮高度与两侧 select 一致；
 *  U3 ★ 位置2：分类条独占一行且占满整行（选中单源只剩 1 个 chip 时也占满）；
 *  U4 ★ 分组头带全量条数：「书籍 共 N 组 · M 条」。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3608);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9518);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-278');
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 20000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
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
  if (r.exceptionDetails) throw new Error('页面异常：' + JSON.stringify(r.exceptionDetails).slice(0, 260));
  return r.result?.value;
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

/**
 * 本地 mock 书源（每源一个独立端口 —— bookSourceUrl 撞车 = id 撞车，三个源只剩一个）。
 *  - tag 'a'/'b'：每页 5 条**不同**标题，3 页后空页（翻到底）；
 *  - tag 'c'：**每页都一样**的 5 条（分话/重复型源 —— #278 用户实测的口径塌缩样本）。
 */
function startMock(tag) {
  const books = (mk) => Array.from({ length: 5 }, (_, i) => ({
    name: mk(i), author: 'mock作者',
    cover: '', url: `mock://${encodeURIComponent(mk(i))}`,
  }));
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const page = Number(u.searchParams.get('p') || '1');
    const q = u.searchParams.get('q') || '';
    let list = [];
    if (tag === 'a' || tag === 'b') {
      if (page <= 3) list = books((i) => `${q}·${tag}源·页${page}·书${i + 1}`);
    } else {
      list = books((i) => `${q}·丙源·重复书${i + 1}`);
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ list }));
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port })));
}

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

  const mocks = {};
  for (const tag of ['a', 'b', 'c']) {
    const { srv, port } = await startMock(tag);
    mocks[tag] = { srv, port };
  }
  console.log('  (mock 书源端口 ' + ['a', 'b', 'c'].map((t) => mocks[t].port).join('/') + ')');

  const log = fs.openSync(path.join(TMP, 'server.txt'), 'a');
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO,
    env: {
      ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: TMP,
      YUEDU_KV_FILE: path.join(TMP, 'kv.json'),
      YUEDU_CMS_DIR: path.join(REPO, 'apps/server/sources/cms'),
      YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
    },
    stdio: ['ignore', log, log],
  });
  const chrome = spawn(findChromium(), [
    `--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,1000', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true });

  /** 单源视图等待翻页收敛：滚动到底触发 sentinel 自动翻页（内容多时 sentinel 在视口外，
   *  不滚动永远不加载 —— 探针第二版卡 cursor=4 就是这个） */
  const waitSrcSettled = (ms) => waitFor(async () => {
    const j = await evalJs(`(() => {
      const el = document.querySelector('.result-scroll');
      if (el) el.scrollTop = el.scrollHeight;
      const ss = window.__pinia._s.get('search');
      const sid = ss.viewSourceId;
      const sc = sid ? ss.perSrc[sid] : null;
      if (!sid || !sc || ss.busySourceIds.has(sid)) return null;
      return { total: sc.totalCount, cursor: sc.cursor, noMore: sc.noMore };
    })()`);
    return j && j.noMore ? j : null;
  }, ms, 250);

  try {
    let up = false;
    for (let i = 0; i < 300; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来');
    check(true, '临时实例已启动（端口 ' + PORT + '，不碰 3000）');

    // 注册三个 mock 源（legado 引擎 + JSONPath 规则 + 独占分组隔离真实源池）
    const mkSource = (tag, name, mport) => ({
      bookSourceName: name, bookSourceUrl: `http://127.0.0.1:${mport}`,
      bookSourceGroup: 'mock278',
      searchUrl: '/search?q={{key}}&p={{page}}',
      ruleSearch: { bookList: '$.list[*]', name: '$.name', author: '$.author', bookUrl: '$.url', checkKeyWord: '我的' },
    });
    const imp = await (await fetch(APP + '/api/sources?preferred=legado', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify([
        mkSource('a', '甲书源', mocks.a.port),
        mkSource('b', '乙书源', mocks.b.port),
        mkSource('c', '丙书源', mocks.c.port),
      ]),
    })).json();
    check((imp.imported ?? 0) >= 3, '注册 3 个 mock 源（分组 mock278）');

    let wsUrl = '';
    for (let i = 0; i < 80; i += 1) {
      try { wsUrl = (await (await fetch(`http://127.0.0.1:${CDP}/json/version`, { signal: AbortSignal.timeout(800) })).json()).webSocketDebuggerUrl; if (wsUrl) break; } catch {}
      await sleep(300);
    }
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
      } else if (m.method === 'Page.javascriptDialogOpening') {
        send('Page.handleJavaScriptDialog', { accept: true }, SID).catch(() => {});
      }
    });
    const { targetInfos } = await send('Target.getTargets');
    const attached = await send('Target.attachToTarget', {
      targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true,
    });
    SID = attached.sessionId;
    await send('Page.enable', {}, SID);
    await send('Runtime.enable', {}, SID);
    await send('Page.navigate', { url: APP + '/#/search' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');
    await sleep(1200);

    /* ===== R1：分组筛选隔离出 3 个 mock 源，initialPoolSize=3 全搜第 1 页 ⇒ 15 组 · 15 条 ===== */
    await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      ss.scopeGroup = 'mock278';   // 分组筛选隔离真实源池（候选只剩 3 个 mock 源）
      ss.initialPoolSize = 3;
      ss.keyword = '我的';
      return 'set';
    })()`);
    await evalJs(`(() => { return window.__pinia._s.get('search').doSearch(); })()`);
    const r1 = await waitFor(async () => {
      const j = await evalJs(`(() => {
        const ss = window.__pinia._s.get('search');
        return { searching: ss.searching, merged: ss.mergedHits.length, raw: ss.rawHitCount, cand: ss.candidates.length };
      })()`);
      return j && !j.searching && j.merged >= 1 ? j : null;
    }, 25000);
    check(!!r1 && r1.merged === 15 && r1.raw === 15 && r1.cand === 3,
      '★ R1 初始聚合基线：3 源 × 第1页 5 条 = 15 组 · 15 条（' + JSON.stringify(r1) + '）');

    /* ===== U4：分组头带全量条数 ===== */
    const u4 = await waitFor(() => evalJs(`(() => {
      const h = [...document.querySelectorAll('.grp-head')].find((x) => (x.textContent || '').includes('书籍'));
      return h && /共\\s*15\\s*组\\s*·\\s*15\\s*条/.test(h.textContent) ? { text: h.textContent.replace(/\\s+/g, ' ').trim() } : null;
    })()`), 8000);
    check(!!u4, '★ U4 分组头全量条数：「书籍 共 15 组 · 15 条」（' + JSON.stringify(u4) + '）');

    /* ===== U1/U2/U3：位置1 原名称 + 高度一致；位置2 分类条独占整行 ===== */
    await evalJs(`(() => { document.querySelector('.tb-src-btn')?.click(); return 'ok'; })()`);
    await sleep(400);
    const u1pick = await evalJs(`(() => {
      const rows = [...document.querySelectorAll('.sp-row')];
      const t = rows.find((x) => (x.textContent || '').includes('甲书源'));
      if (!t) return { found: false, rows: rows.length };
      t.click();
      return { found: true };
    })()`);
    await sleep(400); // 等 Vue flush 后再读按钮文案（同 tick 读到旧渲染）
    const u1btn = await evalJs(`(() => {
      const b = document.querySelector('.tb-src-btn');
      return { text: b ? b.textContent.trim() : '', h: b ? b.offsetHeight : 0 };
    })()`);
    // `#280` 起两侧下拉是 FilterDropdown（.fd-btn），不再是原生 select
    const u2sel = await evalJs(`(() => {
      const s = document.querySelector('.searchbar .fd-btn');
      return { h: s ? s.offsetHeight : 0 };
    })()`);
    check(!!u1pick && u1pick.found && (u1btn.text || '').includes('甲书源') && !(u1btn.text || '').includes('http'),
      '★ U1 位置1 选中单源按钮显示原名称「甲书源」（' + JSON.stringify(u1pick) + ' / btn=' + u1btn.text + '）');
    check(u1btn.h > 0 && u2sel.h > 0 && Math.abs(u1btn.h - u2sel.h) <= 2,
      '★ U2 位置1 按钮高度与两侧下拉一致（btn=' + u1btn.h + 'px / sel=' + u2sel.h + 'px）');
    // 此时分类条只剩 1 个 chip（甲书源）⇒ 仍应占满整行
    const u3 = await evalJs(`(() => {
      const row = document.querySelector('.src-bar-row');
      const bar = document.querySelector('.src-bar-row .cat-scroller');
      if (!row || !bar) return null;
      const rw = row.getBoundingClientRect().width;
      const bw = bar.getBoundingClientRect().width;
      const chips = [...bar.querySelectorAll('.cs-chip')].map((x) => x.textContent.trim());
      const sameRow = row.querySelectorAll('.live-stats, .lim, .tag.acc').length;
      return { ratio: +(bw / rw).toFixed(2), chips, sameRow };
    })()`);
    check(!!u3 && u3.ratio > 0.95 && u3.chips.length === 1 && u3.chips[0].includes('甲书源') && u3.sameRow === 0,
      '★ U3 位置2 分类条独占一行、1 个源也占满整行（' + JSON.stringify(u3) + '）');
    // 清选回分组口径（popup 若已关先重开）
    await evalJs(`(() => {
      if (!document.querySelector('.sp-row.sp-all')) document.querySelector('.tb-src-btn')?.click();
      return 'ok';
    })()`);
    await sleep(350);
    await evalJs(`(() => { document.querySelector('.sp-row.sp-all')?.click(); return 'ok'; })()`);
    await sleep(300);

    /* ===== R2：点乙书源 chip ⇒ 单源自动翻页 15 条 ⇒ 返回聚合 25 组 · 30 条 ===== */
    await evalJs(`(() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cs-chip')];
      const t = chips.find((x) => (x.textContent || '').includes('乙书源'));
      if (t) t.click();
      return 'ok';
    })()`);
    const r2src = await waitSrcSettled(30000);
    check(!!r2src && r2src.total === 15, '★ R2-a 乙单源原始 15 条（3 页 × 5，' + JSON.stringify(r2src) + '）');
    await evalJs(`(() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })()`);
    await sleep(500);
    const r2 = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const el = document.querySelector('.sr-meta .live-stats');
      return { merged: ss.mergedHits.length, raw: ss.rawHitCount, stats: el ? el.textContent.replace(/\\s+/g, ' ').trim() : '' };
    })()`);
    // 乙第 1 页已计入初始池基线 ⇒ 新增只有第 2/3 页的 10 条：raw 15+10=25；新标题 10 个 ⇒ merged 15+10=25
    check(!!r2 && r2.merged === 25 && r2.raw === 25 && r2.stats.includes('命中 25 组 · 25 条'),
      '★ R2-b 返回聚合：命中 25 组 · 25 条（单源动态加载 10 条新数据并入）（' + JSON.stringify(r2) + '）');

    /* ===== R3：点丙书源（每页重复 5 条）⇒ 20 页护栏 100 条原始 ⇒ 归并 +0 ⇒ 25 组 · 130 条 ===== */
    await evalJs(`(() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cs-chip')];
      const t = chips.find((x) => (x.textContent || '').includes('丙书源'));
      if (t) t.click();
      return 'ok';
    })()`);
    const r3src = await waitSrcSettled(40000);
    check(!!r3src && r3src.total === 100, '★ R3-a 丙单源原始 100 条（每页重复 × 20 页护栏，' + JSON.stringify(r3src) + '）');
    await evalJs(`(() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })()`);
    await sleep(500);
    const r3 = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const el = document.querySelector('.sr-meta .live-stats');
      return { merged: ss.mergedHits.length, raw: ss.rawHitCount, stats: el ? el.textContent.replace(/\\s+/g, ' ').trim() : '' };
    })()`);
    // 丙第 1 页已计入基线 ⇒ 新增 19 页 × 5 = 95 条原始（全是重复 ⇒ merged +0）：raw 25+95=120
    check(!!r3 && r3.merged === 25 && r3.raw === 120 && r3.stats.includes('命中 25 组 · 120 条'),
      '★ R3-b 返回聚合：命中 25 组 · 120 条（重复数据 dedup +0 组、全量条数照计 +95）（' + JSON.stringify(r3) + '）');
    if (!r3 || r3.merged !== 25 || r3.raw !== 120) {
      const dg = await evalJs(`(() => {
        const ss = window.__pinia._s.get('search');
        return { perSrc: Object.fromEntries(Object.entries(ss.perSrc).map(([k, v]) => [k.slice(-14), { total: v.totalCount, cursor: v.cursor, noMore: v.noMore }])) };
      })()`);
      console.log('  [diag R3] ' + JSON.stringify(dg));
    }

    console.log('\n===== 结果：通过 ' + pass + ' / 失败 ' + fail + ' =====');
  } finally {
    for (const t of ['a', 'b', 'c']) mocks[t].srv.close();
    server.kill();
    chrome.kill();
    console.log('(临时实例已关闭；TMP=' + TMP + ')');
  }
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error('探针异常：', e);
  process.exit(1);
});
