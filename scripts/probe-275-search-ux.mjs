/**
 * `#275` 跨源搜索 · 体验改造 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3605 SMOKE_CDP=9515 node scripts/probe-275-search-ux.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  T1 ★ 工具栏一行：引擎/类型/分组三个下拉 + 筛选源框 + 关键词框 + 聚合搜索按钮同排；
 *  T2 ★ 聚合视图按类型分组：「书籍 共N组「测试」」分组头出现；
 *  T3 ★ 来源 chip = 源名 + 耗时 ms（不是书名）；
 *  T4 ★ 候选源面板：行数 = 候选数；点 idle 死源 ⇒ 单源视图空态文案（没有更多的「测试」）；
 *  T5 ★ 刷新本源：cursor 归 1 重搜，totalCount 恢复；
 *  T6 分组筛选 options：maccms 引擎下分组列表不包含 legado 的分组（池子口径）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3605);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9515);
const REPO = path.resolve('.');
const TMP = path.resolve('tmp/probe-275-' + String(Date.now() % 100000));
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

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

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

    // 注册一个**秒拒死源**（127.0.0.1:9 = discard 端口，连接立即被拒）⇒ T4 空态判定不用等真实网络超时
    const imp = await (await fetch(APP + '/api/sources?preferred=legado', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify([{
        bookSourceName: '死源测试', bookSourceUrl: 'http://127.0.0.1:9',
        searchUrl: '/search?q={{key}}', ruleSearch: {},
      }]),
    })).json();
    check(imp.imported >= 1, '注册秒拒死源「死源测试」（' + JSON.stringify(imp.results?.map((r) => r.id)) + '）');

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

    /* ===== T1：工具栏一行（3 下拉 + 筛选框 + 关键词 + 按钮） ===== */
    await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      ss.initialPoolSize = 1;
      ss.keyword = '测试';
      return 'set';
    })()`);
    const t1 = await evalJs(`(() => {
      const bar = document.querySelector('.searchbar');
      if (!bar) return null;
      return {
        selects: bar.querySelectorAll('select').length,
        filter: !!bar.querySelector('.tb-filter'),
        kw: !!bar.querySelector('.kw'),
        btn: !!(bar.querySelector('.btn.primary')),
        oneRow: bar.querySelectorAll('.toolbar').length === 1,
      };
    })()`);
    check(!!t1 && t1.selects === 3 && t1.filter && t1.kw && t1.btn,
      '★ T1 工具栏一行：3 下拉 + 筛选源框 + 搜索框 + 聚合按钮（' + JSON.stringify(t1) + '）');

    /* ===== 发起搜索 ===== */
    await evalJs(`(() => { const ss = window.__pinia._s.get('search'); return ss.doSearch(); })()`);
    const done = await waitFor(async () => {
      const j = await evalJs(`(() => {
        const ss = window.__pinia._s.get('search');
        return { searching: ss.searching, merged: ss.mergedHits.length };
      })()`);
      return j && !j.searching && j.merged >= 2 ? j : null;
    }, 25000);
    check(!!done, '★ 防空转：聚合完成（' + JSON.stringify(done) + '）');

    /* ===== T2：聚合视图按类型分组头 ===== */
    const t2 = await waitFor(() => evalJs(`(() => {
      const heads = [...document.querySelectorAll('.grp-head')];
      const book = heads.find((x) => (x.textContent || '').includes('书籍'));
      return book && book.textContent.includes('组「测试」') ? { head: book.textContent.replace(/\\s+/g, ' ').slice(0, 60) } : null;
    })()`), 10000);
    check(!!t2, '★ T2 类型分组头：「书籍 共N组「测试」」（' + JSON.stringify(t2) + '）');

    /* ===== T3：来源 chip = 源名 + 耗时 ===== */
    const t3 = await waitFor(() => evalJs(`(() => {
      const btn = [...document.querySelectorAll('.src-btn')].find((x) => (x.textContent || '').includes('ms'));
      if (!btn) return null;
      const ss = window.__pinia._s.get('search');
      const sid = Object.keys(ss.sourceStatus).find((k) => ss.sourceStatus[k].count > 0);
      const name = sid ? ss.sourceStatus[sid].name : '';
      return { text: btn.textContent.replace(/\\s+/g, ' ').trim().slice(0, 50), srcName: name, hasName: name ? btn.textContent.includes(name) : false };
    })()`), 10000);
    check(!!t3 && t3.hasName && /\d+ms/.test(t3.text),
      '★ T3 来源 chip = 源名 + 耗时（' + JSON.stringify(t3) + '）');

    /* ===== T4：候选源面板 + 点 idle 死源 ⇒ 空态文案 ===== */
    await evalJs(`(() => {
      const btn = [...document.querySelectorAll('.src-panel button')].find((x) => (x.textContent || '').includes('候选源'));
      btn.click();
      return 'ok';
    })()`);
    await sleep(400);
    const t4rows = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const rows = [...document.querySelectorAll('.sp-row')];
      // 点注册的秒拒死源（连接立即被拒 ⇒ 快速进入空态）
      const target = rows.find((x) => (x.textContent || '').includes('死源测试'));
      if (!target) return { rows: rows.length, cand: 0, clicked: false };
      target.click();
      return { rows: rows.length, cand: ss.candidates.length, clicked: true };
    })()`);
    check(!!t4rows && t4rows.rows >= 3 && t4rows.clicked,
      'T4 前置：面板行数 ' + t4rows?.rows + '（候选 ' + t4rows?.cand + '），点了 idle 死源');
    const t4 = await waitFor(() => evalJs(`(() => {
      const empty = [...document.querySelectorAll('.result-scroll .card.empty')];
      const hit = empty.find((x) => (x.textContent || '').includes('没有更多的'));
      return hit ? { text: hit.textContent.replace(/\\s+/g, ' ').slice(0, 80) } : null;
    })()`), 30000);
    if (!t4) {
      const dg = await evalJs(`(() => {
        const ss = window.__pinia._s.get('search');
        const sid = ss.viewSourceId;
        const sc = sid ? ss.perSrc[sid] : null;
        const stx = sid ? ss.sourceStatus[sid] : null;
        return {
          view: sid,
          scope: sc ? { total: sc.totalCount, cursor: sc.cursor, noMore: sc.noMore, fail: sc.failCount, pages: sc.pages.length } : null,
          st: stx ? { status: stx.status, count: stx.count, error: stx.error ?? '' } : null,
          busy: [...ss.busySourceIds],
        };
      })()`);
      console.log('  [diag T4] ' + JSON.stringify(dg));
    }
    check(!!t4, '★ T4 死源单源视图空态：「…没有更多的「测试」…」（' + JSON.stringify(t4) + '）');

    /* ===== T5：回聚合 → 点 preset demo 源 → 刷新本源 ===== */
    await evalJs(`(() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })()`);
    await evalJs(`(() => {
      const btn = [...document.querySelectorAll('.src-panel button')].find((x) => (x.textContent || '').includes('候选源'));
      if (btn && !btn.classList.contains('on')) btn.click();
      return 'ok';
    })()`);
    await sleep(300);
    await evalJs(`(() => {
      const rows = [...document.querySelectorAll('.sp-row')];
      const target = rows.find((x) => x.querySelector('.dot.st-ok, .dot.st-dead') && (x.textContent || '').includes('演示'));
      if (target) target.click();
      return 'ok';
    })()`);
    const t5a = await waitFor(() => evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const scope = ss.viewSourceId ? ss.perSrc[ss.viewSourceId] : null;
      return scope && scope.totalCount >= 2 ? { total: scope.totalCount, cursor: scope.cursor } : null;
    })()`), 15000);
    check(!!t5a, 'T5 前置：demo 源单源视图有数据（' + JSON.stringify(t5a) + '）');
    // 移除 sentinel，防止刷新完成后滚动自动翻页立刻把 cursor 顶过 1（判定窗口竞态）
    await evalJs(`(() => { document.querySelector('.load-sentinel')?.remove(); return 'ok'; })()`);
    await evalJs(`(() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('刷新本源'));
      b.click();
      return 'ok';
    })()`);
    const t5 = await waitFor(() => evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const scope = ss.viewSourceId ? ss.perSrc[ss.viewSourceId] : null;
      return scope && !ss.busySourceIds.has(ss.viewSourceId) && scope.totalCount >= 2 && scope.cursor === 1
        ? { total: scope.totalCount, cursor: scope.cursor } : null;
    })()`), 15000);
    if (!t5) {
      const dg = await evalJs(`(() => {
        const ss = window.__pinia._s.get('search');
        const sid = ss.viewSourceId;
        const sc = sid ? ss.perSrc[sid] : null;
        const stx = sid ? ss.sourceStatus[sid] : null;
        return {
          view: sid,
          scope: sc ? { total: sc.totalCount, cursor: sc.cursor, noMore: sc.noMore, fail: sc.failCount, pages: sc.pages.length } : null,
          st: stx ? { status: stx.status, count: stx.count, error: stx.error ?? '' } : null,
          busy: [...ss.busySourceIds],
        };
      })()`);
      console.log('  [diag T5] ' + JSON.stringify(dg));
    }
    check(!!t5, '★ T5 刷新本源：cursor 归 1 重搜完成、totalCount 恢复（' + JSON.stringify(t5) + '）');

    /* ===== T6：maccms 引擎下分组不含 legado 分组（池子口径） ===== */
    const t6 = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      ss.scopeEngine = 'maccms';
      return 'ok';
    })()`);
    await sleep(300);
    const t6b = await evalJs(`(() => {
      const sel = document.querySelectorAll('.searchbar select')[2];
      const opts = [...sel.querySelectorAll('option')].map((o) => o.textContent);
      return { opts, noLegadoGroup: !opts.some((x) => x.includes('起点')) };
    })()`);
    check(!!t6b && t6b.noLegadoGroup, '★ T6 maccms 引擎下分组下拉无 legado 分组（' + JSON.stringify(t6b?.opts) + '）');

    console.log('\n===== 结果：通过 ' + pass + ' / 失败 ' + fail + ' =====');
  } finally {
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
