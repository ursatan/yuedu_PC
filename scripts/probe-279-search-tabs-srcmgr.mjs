/**
 * `#279` 聚合搜索页四处 + 源管理筛选行改造 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3611 SMOKE_CDP=9521 node scripts/probe-279-search-tabs-srcmgr.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  A4-a ★ 输入关键词但**未点搜索** ⇒ 空态仍是「输入关键词开始聚合搜索…」，
 *         不出现「没有命中「kw」（成功 0/0）」误报（旧判据 `!!ss.keyword` 的缺陷）；
 *  A4-b ★ 真正搜索后 ⇒ 统计行出现「…「我的」」；
 *  A1-a ★ 结果区出现类型 tab：单类型（书籍）场景 = 1 个 tab，带「N 组 · M 条」；
 *  A1-b ★ 注入 1 条 video 结果 ⇒ 出现第二个 tab「影视」，点击切换后分组头/卡片跟着换；
 *  A2-a ★ 分类条**无「全部」chip**（`#279` a2 移除）；
 *  A2-b ★ 点源 chip 进单源 ⇒ 工具条「返回聚合结果」回聚合（替代原「全部」chip 的导航职责）；
 *  A3  ★ 单源工具条 sticky：滚动内容后 .single-head 仍钉在滚动容器顶部；
 *  B1  ★ 源管理页：原「源分类」chips 行消失，引擎下拉存在（全部引擎/Legado 书源/CMS 影视）；
 *  B2  ★ 类型下拉跟随引擎：全部引擎时隐藏，legado 时出现（含「全部类型」），maccms 时隐藏；
 *  B3  ★ 引擎/分组/筛选框/排序/仅启用/仅失败标记 同一行（y 偏差 < 12px）；
 *  B4  ★ 选 maccms 引擎 ⇒ 列表只剩 maccms 源。
 *
 * ## 造数
 *  - 2 个本地 mock legado 书源（独立端口，分组 mock279 隔离真实池）：1 页 × 4 本后到底。
 *  - video 结果直接注入 perSrc（maccms 源要真 CMS API，mock 成本高；tab 逻辑是视图层，注入即可验）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3611);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9521);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-279');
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

/** mock 书源：1 页 × 4 本后到底（空页 ⇒ noMore，聚合视图不会自动翻页干扰断言） */
function startMock(tag) {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const page = Number(u.searchParams.get('p') || '1');
    const q = u.searchParams.get('q') || '';
    const list = page <= 1
      ? Array.from({ length: 4 }, (_, i) => ({
          name: `${q}·${tag}源·书${i + 1}`, author: 'mock作者', cover: '', url: `mock://${encodeURIComponent(tag + i)}`,
        }))
      : [];
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ list }));
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port })));
}

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

  const mocks = {};
  for (const tag of ['a', 'b']) {
    const { srv, port } = await startMock(tag);
    mocks[tag] = { srv, port };
  }
  console.log('  (mock 书源端口 ' + ['a', 'b'].map((t) => mocks[t].port).join('/') + ')');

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

  try {
    let up = false;
    for (let i = 0; i < 300; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来');
    check(true, '临时实例已启动（端口 ' + PORT + '，不碰 3000）');

    const mkSource = (tag, name, mport) => ({
      bookSourceName: name, bookSourceUrl: `http://127.0.0.1:${mport}`,
      bookSourceGroup: 'mock279',
      searchUrl: '/search?q={{key}}&p={{page}}',
      ruleSearch: { bookList: '$.list[*]', name: '$.name', author: '$.author', bookUrl: '$.url', checkKeyWord: '我的' },
    });
    const imp = await (await fetch(APP + '/api/sources?preferred=legado', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify([mkSource('a', '甲书源', mocks.a.port), mkSource('b', '乙书源', mocks.b.port)]),
    })).json();
    check((imp.imported ?? 0) >= 2, '注册 2 个 mock 源（分组 mock279）');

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

    /* ===== A4-a：输入关键词未点搜索 ⇒ 空态不误报「没有命中」 ===== */
    await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      ss.keyword = '我的';
      return 'typed';
    })()`);
    await sleep(500);
    const a4a = await evalJs(`(() => {
      const el = document.querySelector('.result-scroll .card.empty');
      const t = el ? el.textContent.replace(/\\s+/g, ' ') : '';
      return { has: !!el, noHit: t.includes('没有命中'), hint: t.includes('输入关键词开始聚合搜索'), text: t.slice(0, 70) };
    })()`);
    check(!!a4a && a4a.has && !a4a.noHit && a4a.hint,
      '★ A4-a 未点搜索：空态是引导文案、无「没有命中」误报（' + JSON.stringify(a4a) + '）');

    /* ===== 真搜索（mock 分组隔离，2 源 × 4 本 = 8 组 · 8 条） ===== */
    await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      ss.scopeGroup = 'mock279';
      ss.initialPoolSize = 2;
      return 'set';
    })()`);
    await evalJs(`(() => { return window.__pinia._s.get('search').doSearch(); })()`);
    const r1 = await waitFor(async () => {
      const j = await evalJs(`(() => {
        const ss = window.__pinia._s.get('search');
        return { searching: ss.searching, merged: ss.mergedHits.length, raw: ss.rawHitCount };
      })()`);
      return j && !j.searching && j.merged >= 1 ? j : null;
    }, 25000);
    check(!!r1 && r1.merged === 8 && r1.raw === 8,
      '★ R1 搜索基线：2 mock 源 × 4 本 = 8 组 · 8 条（' + JSON.stringify(r1) + '）');

    /* ===== A4-b：搜索后统计行出现，且带搜索词 ===== */
    const a4b = await evalJs(`(() => {
      const el = document.querySelector('.sr-meta .live-stats');
      const t = el ? el.textContent.replace(/\\s+/g, ' ') : '';
      return { has: !!el, text: t.slice(0, 90) };
    })()`);
    check(!!a4b && a4b.has && a4b.text.includes('「我的」'),
      '★ A4-b 搜索后统计行出现且带搜索词（' + JSON.stringify(a4b) + '）');

    /* ===== A1-a：单类型（书籍）= 1 个 tab，带 组数·条数 ===== */
    const a1a = await evalJs(`(() => {
      const tabs = [...document.querySelectorAll('.kind-tabs .ktab')];
      return { n: tabs.length, texts: tabs.map((x) => x.textContent.replace(/\\s+/g, ' ').trim()) };
    })()`);
    check(!!a1a && a1a.n === 1 && (a1a.texts[0] || '').includes('书籍') && (a1a.texts[0] || '').includes('8 组 · 8 条'),
      '★ A1-a 单类型只出 1 个 tab「书籍 8 组 · 8 条」（' + JSON.stringify(a1a) + '）');

    /* ===== A1-b：注入 1 条 video 结果 ⇒ 第二个 tab「影视」，点击切换 ===== */
    await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const vid = 'inject-video-src';
      ss.perSrc[vid] = { pages: [[{ sourceId: vid, kind: 'video', title: '测试影片A', cover: '', payload: { id: 1 } }]], totalCount: 1, noMore: true, cursor: 1, failCount: 0 };
      ss.sourceStatus[vid] = { name: '注入影视源', kind: 'maccms', status: 'ok', count: 1 };
      return 'injected';
    })()`);
    const a1bTabs = await waitFor(() => evalJs(`(() => {
      const tabs = [...document.querySelectorAll('.kind-tabs .ktab')];
      return tabs.length >= 2 ? { n: tabs.length, texts: tabs.map((x) => x.textContent.replace(/\\s+/g, ' ').trim()) } : null;
    })()`), 8000);
    check(!!a1bTabs && a1bTabs.n === 2 && (a1bTabs.texts[1] || '').includes('影视'),
      '★ A1-b 注入 video ⇒ 出现「影视」tab（' + JSON.stringify(a1bTabs) + '）');
    await evalJs(`(() => {
      const t = [...document.querySelectorAll('.kind-tabs .ktab')].find((x) => (x.textContent || '').includes('影视'));
      if (t) t.click();
      return 'clicked';
    })()`);
    await sleep(450);
    const a1c = await evalJs(`(() => {
      const head = document.querySelector('.grp-head');
      const cards = document.querySelectorAll('.item-card').length;
      return { head: head ? head.textContent.replace(/\\s+/g, ' ').trim().slice(0, 50) : '', cards };
    })()`);
    check(!!a1c && (a1c.head || '').includes('影视') && (a1c.head || '').includes('1 组 · 1 条') && a1c.cards === 1,
      '★ A1-c 点「影视」tab ⇒ 只显示该类（分组头 + 1 张卡）（' + JSON.stringify(a1c) + '）');
    // 切回书籍
    await evalJs(`(() => {
      const t = [...document.querySelectorAll('.kind-tabs .ktab')].find((x) => (x.textContent || '').includes('书籍'));
      if (t) t.click();
      return 'ok';
    })()`);
    await sleep(400);

    /* ===== A2-a：分类条无「全部」chip ===== */
    const a2a = await evalJs(`(() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      return { n: chips.length, hasAll: chips.some((x) => (x.textContent || '').trim() === '全部') };
    })()`);
    check(!!a2a && !a2a.hasAll && a2a.n >= 2,
      '★ A2-a 分类条无「全部」chip、只有源 chips（' + JSON.stringify(a2a) + '）');

    /* ===== A2-b：点源 chip 进单源 ⇒「返回聚合结果」回聚合 ===== */
    await evalJs(`(() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const t = chips.find((x) => (x.textContent || '').includes('甲书源'));
      if (t) t.click();
      return 'ok';
    })()`);
    await sleep(900);
    const inSingle = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      return { view: ss.viewSourceId, hasHead: !!document.querySelector('.single-head') };
    })()`);
    await evalJs(`(() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })()`);
    await sleep(400);
    const back = await evalJs(`(() => window.__pinia._s.get('search').viewSourceId)()`);
    check(!!inSingle && !!inSingle.view && inSingle.hasHead && back === null,
      '★ A2-b 源 chip 进单源 + 返回聚合按钮回聚合（' + JSON.stringify(inSingle) + ' → view=' + back + '）');

    /* ===== A3：单源工具条 sticky 固定 ===== */
    await evalJs(`(() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const t = chips.find((x) => (x.textContent || '').includes('乙书源'));
      if (t) t.click();
      return 'ok';
    })()`);
    await sleep(900);
    const a3 = await evalJs(`(() => {
      const head = document.querySelector('.single-head');
      const sc = document.querySelector('.result-scroll');
      if (!head || !sc) return null;
      const pos = getComputedStyle(head).position;
      sc.scrollTop = 600; // 造出滚动状态
      const top1 = head.getBoundingClientRect().top - sc.getBoundingClientRect().top;
      return { pos, topAfterScroll: Math.round(top1) };
    })()`);
    check(!!a3 && a3.pos === 'sticky' && Math.abs(a3.topAfterScroll) <= 4,
      '★ A3 单源工具条 sticky：滚动 600px 后仍钉在容器顶（' + JSON.stringify(a3) + '）');

    /* ===== B：源管理页筛选行 ===== */
    // ⚠️ Page.navigate 对同文档 hash 变更不触发路由（B 段第一版查的还是搜索页 DOM）⇒ 用 location.hash
    await evalJs(`(() => { location.hash = '#/source-mgr'; return 'ok'; })()`);
    const srcPage = await waitFor(() => evalJs(`(() => (document.querySelector('.src-count') ? 'sources' : null))()`), 10000);
    if (srcPage !== 'sources') {
      const dg = await evalJs(`(() => ({
        hash: location.hash,
        body: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 220),
        toolbars: document.querySelectorAll('.toolbar').length,
      }))()`);
      console.log('  [diag B0] ' + JSON.stringify(dg));
    }
    check(srcPage === 'sources', '★ B0 已切到源管理页（.src-count 就绪门）');
    // `#280` 起引擎/类型下拉是 FilterDropdown（.fd-btn 按钮 + .fd-menu 弹层），不再是原生 select
    const b1 = await evalJs(`(() => {
      const catbar = document.querySelector('.catbar');
      const btns = [...document.querySelectorAll('.toolbar .fd-btn')];
      const eng = btns[0];
      return {
        catbarGone: !catbar,
        engFound: !!eng,
        text: eng ? eng.textContent.replace(/\\s+/g, ' ').trim() : '',
      };
    })()`);
    check(!!b1 && b1.catbarGone && b1.engFound && b1.text.includes('全部引擎'),
      '★ B1 源分类 chips 已改引擎下拉（FilterDropdown，' + JSON.stringify(b1) + '）');
    // 点开引擎下拉看选项（弹层统一断言：Legado / CMS 都在）
    await evalJs(`(() => { document.querySelector('.toolbar .fd-btn').click(); return 'ok'; })()`);
    await sleep(300);
    const b1b = await evalJs(`(() => {
      const lis = [...document.querySelectorAll('.fd-menu li')].map((x) => (x.textContent || '').replace(/\\s+/g, ' ').trim());
      return { opts: lis.slice(0, 4) };
    })()`);
    check(!!b1b && b1b.opts.some((o) => o.includes('Legado')) && b1b.opts.some((o) => o.includes('CMS')),
      '★ B1-b 引擎下拉弹层含 Legado/CMS（' + JSON.stringify(b1b) + '）');
    await evalJs(`(() => { document.body.click(); return 'ok'; })()`);
    await sleep(200);

    const b2a = await evalJs(`(() => ({ fdCount: document.querySelectorAll('.toolbar .fd-btn').length }))()`);
    check(!!b2a && b2a.fdCount === 1, '★ B2-a 全部引擎下不显示类型下拉（fd-btn 只有引擎 1 个）');
    await evalJs(`(() => { window.__pinia._s.get('sources').srcKind = 'legado'; return 'ok'; })()`);
    await sleep(500);
    const b2b = await evalJs(`(() => {
      const btns = [...document.querySelectorAll('.toolbar .fd-btn')];
      const typeBtn = btns.find((x) => (x.textContent || '').includes('类型'));
      if (!typeBtn) return { typeVisible: false };
      typeBtn.click();
      return { typeVisible: true, pending: true };
    })()`);
    await sleep(300);
    const b2bOpts = await evalJs(`(() => ({
      opts: [...document.querySelectorAll('.fd-menu li')].map((x) => (x.textContent || '').replace(/\\s+/g, ' ').trim()).slice(0, 3),
    }))()`);
    check(!!b2b && b2b.typeVisible && b2bOpts.opts.some((o) => o.includes('全部类型')),
      '★ B2-b 选 legado ⇒ 类型下拉出现（含「全部类型」）（' + JSON.stringify(b2bOpts) + '）');
    await evalJs(`(() => { document.body.click(); return 'ok'; })()`);
    await sleep(200);

    /* ===== B4：选 maccms ⇒ 列表只剩 maccms 源 + 类型下拉隐藏 ===== */
    await evalJs(`(() => { window.__pinia._s.get('sources').srcKind = 'maccms'; return 'ok'; })()`);
    await sleep(500);
    const b4 = await evalJs(`(() => {
      const st = window.__pinia._s.get('sources');
      return {
        fdCount: document.querySelectorAll('.toolbar .fd-btn').length,
        shown: st.shownSources.length,
        allMaccms: st.shownSources.every((s) => s.kind === 'maccms'),
      };
    })()`);
    check(!!b4 && b4.fdCount === 1 && b4.shown >= 1 && b4.allMaccms,
      '★ B4 选 maccms ⇒ 类型下拉隐藏、列表只剩 maccms 源（' + JSON.stringify(b4) + '）');
    await evalJs(`(() => { window.__pinia._s.get('sources').srcKind = 'all'; return 'ok'; })()`);
    await sleep(400);

    /* ===== B3：引擎/分组/筛选框/排序/复选 同一行（y 偏差 < 12px；`#280` 高度统一 32px） ===== */
    const b3 = await evalJs(`(() => {
      // 页面有两个 .toolbar（顶部按钮行 + 筛选行）⇒ 取含筛选框的那个
      const row = [...document.querySelectorAll('.toolbar')].find((r) => r.querySelector('input[placeholder*="搜索"]'));
      if (!row) return null;
      const eng = row.querySelector('.fd-btn');
      const input = row.querySelector('input[placeholder*="搜索"]');
      const group = row.querySelector('.src-group-filter');
      const chks = [...row.querySelectorAll('.chk')];
      const els = [eng, input, group, ...chks].filter(Boolean);
      const ys = els.map((x) => Math.round(x.getBoundingClientRect().top));
      const hs = els.map((x) => Math.round(x.getBoundingClientRect().height));
      if (ys.length < 5) return { ys, n: ys.length };
      return { n: ys.length, spread: Math.max(...ys) - Math.min(...ys), heights: [...new Set(hs)] };
    })()`);
    check(!!b3 && b3.n >= 5 && b3.spread < 12,
      '★ B3 引擎/分组/筛选框/仅启用/仅失败标记 同一行（' + JSON.stringify(b3) + '）');

    console.log('\n===== 结果：通过 ' + pass + ' / 失败 ' + fail + ' =====');
  } finally {
    for (const t of ['a', 'b']) mocks[t].srv.close();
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
