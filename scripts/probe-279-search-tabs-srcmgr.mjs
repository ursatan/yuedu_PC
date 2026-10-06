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
import { pageSrc } from './_page.mjs';
import * as PG from './pages/probe-279-search-tabs-srcmgr.mjs';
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
    await evalJs(pageSrc(PG.frag));
    await sleep(500);
    const a4a = await evalJs(pageSrc(PG.frag2));
    check(!!a4a && a4a.has && !a4a.noHit && a4a.hint,
      '★ A4-a 未点搜索：空态是引导文案、无「没有命中」误报（' + JSON.stringify(a4a) + '）');

    /* ===== 真搜索（mock 分组隔离，2 源 × 4 本 = 8 组 · 8 条） ===== */
    await evalJs(pageSrc(PG.frag3));
    await evalJs(pageSrc(PG.frag4));
    const r1 = await waitFor(async () => {
      const j = await evalJs(pageSrc(PG.frag5));
      return j && !j.searching && j.merged >= 1 ? j : null;
    }, 25000);
    check(!!r1 && r1.merged === 8 && r1.raw === 8,
      '★ R1 搜索基线：2 mock 源 × 4 本 = 8 组 · 8 条（' + JSON.stringify(r1) + '）');

    /* ===== A4-b：搜索后统计行出现，且带搜索词 ===== */
    const a4b = await evalJs(pageSrc(PG.frag6));
    check(!!a4b && a4b.has && a4b.text.includes('「我的」'),
      '★ A4-b 搜索后统计行出现且带搜索词（' + JSON.stringify(a4b) + '）');

    /* ===== A1-a：单类型（书籍）= 1 个 tab，带 组数·条数 ===== */
    const a1a = await evalJs(pageSrc(PG.frag7));
    check(!!a1a && a1a.n === 1 && (a1a.texts[0] || '').includes('书籍') && (a1a.texts[0] || '').includes('8 组 · 8 条'),
      '★ A1-a 单类型只出 1 个 tab「书籍 8 组 · 8 条」（' + JSON.stringify(a1a) + '）');

    /* ===== A1-b：注入 1 条 video 结果 ⇒ 第二个 tab「影视」，点击切换 ===== */
    await evalJs(pageSrc(PG.frag8));
    const a1bTabs = await waitFor(() => evalJs(pageSrc(PG.frag9)), 8000);
    check(!!a1bTabs && a1bTabs.n === 2 && (a1bTabs.texts[1] || '').includes('影视'),
      '★ A1-b 注入 video ⇒ 出现「影视」tab（' + JSON.stringify(a1bTabs) + '）');
    await evalJs(pageSrc(PG.frag10));
    await sleep(450);
    const a1c = await evalJs(pageSrc(PG.frag11));
    check(!!a1c && (a1c.head || '').includes('影视') && (a1c.head || '').includes('1 组 · 1 条') && a1c.cards === 1,
      '★ A1-c 点「影视」tab ⇒ 只显示该类（分组头 + 1 张卡）（' + JSON.stringify(a1c) + '）');
    // 切回书籍
    await evalJs(pageSrc(PG.frag12));
    await sleep(400);

    /* ===== A2-a：分类条无「全部」chip ===== */
    const a2a = await evalJs(pageSrc(PG.frag13));
    check(!!a2a && !a2a.hasAll && a2a.n >= 2,
      '★ A2-a 分类条无「全部」chip、只有源 chips（' + JSON.stringify(a2a) + '）');

    /* ===== A2-b：点源 chip 进单源 ⇒「返回聚合结果」回聚合 ===== */
    await evalJs(pageSrc(PG.frag14));
    await sleep(900);
    const inSingle = await evalJs(pageSrc(PG.frag15));
    await evalJs(pageSrc(PG.frag16));
    await sleep(400);
    const back = await evalJs(pageSrc(PG.frag17));
    check(!!inSingle && !!inSingle.view && inSingle.hasHead && back === null,
      '★ A2-b 源 chip 进单源 + 返回聚合按钮回聚合（' + JSON.stringify(inSingle) + ' → view=' + back + '）');

    /* ===== A3：单源工具条 sticky 固定 ===== */
    await evalJs(pageSrc(PG.frag18));
    await sleep(900);
    const a3 = await evalJs(pageSrc(PG.frag19));
    check(!!a3 && a3.pos === 'sticky' && Math.abs(a3.topAfterScroll) <= 4,
      '★ A3 单源工具条 sticky：滚动 600px 后仍钉在容器顶（' + JSON.stringify(a3) + '）');

    /* ===== B：源管理页筛选行 ===== */
    // ⚠️ Page.navigate 对同文档 hash 变更不触发路由（B 段第一版查的还是搜索页 DOM）⇒ 用 location.hash
    await evalJs(pageSrc(PG.frag20));
    const srcPage = await waitFor(() => evalJs(pageSrc(PG.frag21)), 10000);
    if (srcPage !== 'sources') {
      const dg = await evalJs(pageSrc(PG.frag22));
      console.log('  [diag B0] ' + JSON.stringify(dg));
    }
    check(srcPage === 'sources', '★ B0 已切到源管理页（.src-count 就绪门）');
    // `#280` 起引擎/类型下拉是 FilterDropdown（.fd-btn 按钮 + .fd-menu 弹层），不再是原生 select
    const b1 = await evalJs(pageSrc(PG.frag23));
    check(!!b1 && b1.catbarGone && b1.engFound && b1.text.includes('全部引擎'),
      '★ B1 源分类 chips 已改引擎下拉（FilterDropdown，' + JSON.stringify(b1) + '）');
    // 点开引擎下拉看选项（弹层统一断言：Legado / CMS 都在）
    await evalJs(pageSrc(PG.frag24));
    await sleep(300);
    const b1b = await evalJs(pageSrc(PG.frag25));
    check(!!b1b && b1b.opts.some((o) => o.includes('Legado')) && b1b.opts.some((o) => o.includes('CMS')),
      '★ B1-b 引擎下拉弹层含 Legado/CMS（' + JSON.stringify(b1b) + '）');
    await evalJs(pageSrc(PG.frag26));
    await sleep(200);

    const b2a = await evalJs(pageSrc(PG.frag27));
    check(!!b2a && b2a.fdCount === 1, '★ B2-a 全部引擎下不显示类型下拉（fd-btn 只有引擎 1 个）');
    await evalJs(pageSrc(PG.frag28));
    await sleep(500);
    const b2b = await evalJs(pageSrc(PG.frag29));
    await sleep(300);
    const b2bOpts = await evalJs(pageSrc(PG.frag30));
    check(!!b2b && b2b.typeVisible && b2bOpts.opts.some((o) => o.includes('全部类型')),
      '★ B2-b 选 legado ⇒ 类型下拉出现（含「全部类型」）（' + JSON.stringify(b2bOpts) + '）');
    await evalJs(pageSrc(PG.frag31));
    await sleep(200);

    /* ===== B4：选 maccms ⇒ 列表只剩 maccms 源 + 类型下拉隐藏 ===== */
    await evalJs(pageSrc(PG.frag32));
    await sleep(500);
    const b4 = await evalJs(pageSrc(PG.frag33));
    check(!!b4 && b4.fdCount === 1 && b4.shown >= 1 && b4.allMaccms,
      '★ B4 选 maccms ⇒ 类型下拉隐藏、列表只剩 maccms 源（' + JSON.stringify(b4) + '）');
    await evalJs(pageSrc(PG.frag34));
    await sleep(400);

    /* ===== B3：引擎/分组/筛选框/排序/复选 同一行（y 偏差 < 12px；`#280` 高度统一 32px） ===== */
    const b3 = await evalJs(pageSrc(PG.frag35));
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
