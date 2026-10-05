/**
 * `#273` 跨源搜索 · 结果归并 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3590 SMOKE_CDP=9500 node scripts/probe-273-aggregate-search.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  A1 ★ 首层归并：多个 demo 源同名结果合并为一张「N 源」卡（sources 数 = 命中源数）；
 *  A2 不同 kind 不合并（book 卡与 video 卡分开）；
 *  A3 scopeEngine=demo 过滤后候选全为 demo 源（`#275` 三级筛选）；
 *  B1 ★ 初始池：initialPoolSize=1 时其余源置 idle（count=0、状态 idle）；
 *  B2 ★ idle 懒加载：候选源面板点 idle 源 ⇒ 自动搜索 + 切单源视图（`#275` 点一次即搜）；
 *  C1 单源视图：面板点 ok 源平铺该源原始条目；
 *  C2 ★ 滚动到底自动翻页：sentinel 触发 loadMore ⇒ cursor 推进、页数增加（`#275`）；
 *  C3 回聚合视图按钮。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3590);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9500);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-273');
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

    // 额外注册 2 个 demo 源 ⇒ 多源归并场景（demo 源同关键词返回同标题）
    const imp = await (await fetch(APP + '/api/sources?preferred=demo', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify([{ bookSourceName: '演示源B' }, { bookSourceName: '演示源C' }]),
    })).json();
    check(imp.imported === 2, '额外注册 2 个 demo 源（' + JSON.stringify(imp.results?.map((r) => r.id)) + '）');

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

    /* ===== 初始池 = 1 ⇒ 其余源 idle ===== */
    const ss0 = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      ss.initialPoolSize = 1;
      // #282 起服务端源列表按 customOrder 排序 ⇒ 候选第一不再恒为内置 demo 源（可能是无网
      // 真实源，沙箱里必失败）—— 显式限定 demo 引擎，候选池恒为可离线出数的 demo 源。
      ss.scopeEngine = 'demo';
      ss.keyword = '测试';
      return 'set';
    })()`);
    check(ss0 === 'set', 'store 就绪：initialPoolSize=1，关键词=测试');
    await evalJs(`window.__pinia._s.get('search').doSearch()`);
    const st1 = await waitFor(async () => {
      const j = await evalJs(`(() => {
        const ss = window.__pinia._s.get('search');
        return { searching: ss.searching, cand: ss.candidates.length, idle: ss.idleSourceIds.length, merged: ss.mergedHits.length };
      })()`);
      return j && !j.searching ? j : null;
    }, 25000);
    check(!!st1 && st1.cand >= 3, '★ 防空转：候选源 ≥3（' + JSON.stringify(st1) + '）');
    check(st1?.idle === st1.cand - 1, '★ B1 初始池：initialPoolSize=1 ⇒ 其余 ' + st1?.idle + ' 个源置 idle');
    check(st1?.merged >= 2, '★ A1 归并发生：聚合卡 ≥2 张（' + st1?.merged + ' 张）');

    // A1：合并卡 sources 数 = 命中源数（book 卡：demo 预置源 + B/C 若在初始池……初始池只有 1 个源）
    const cardBook = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const hit = ss.mergedHits.find((h) => h.kind === 'book' && h.title.includes('测试'));
      return hit ? { sources: hit.sources.length, title: hit.title } : null;
    })()`);
    check(!!cardBook && cardBook.sources === 1, 'A1 前置：初始池 1 源 ⇒ book 卡 sources=1（' + JSON.stringify(cardBook) + '）');

    /* ===== B2：分类条点 idle 源 chip ⇒ 自动搜索 + 切单源视图（#275 点一次即搜） ===== */
    // ⚠️ 定点点「演示源B」（demo 源不依赖外网）—— 候选里其余是真实网络源，沙箱无网必死
    // `#277` 起「源列表」下拉点行=选中定搜（不直接搜）⇒ 即点即搜的入口在分类条 chip
    const b2click = await evalJs(`(() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const target = chips.find((x) => (x.textContent || '').includes('演示源B'));
      if (!target) return 'no-chip:' + chips.length;
      target.click();
      return 'ok';
    })()`);
    check(b2click === 'ok', 'B2 前置：分类条点「演示源B」chip（' + b2click + '）');
    const b2 = await waitFor(async () => {
      const j = await evalJs(`(() => {
        const ss = window.__pinia._s.get('search');
        const hit = ss.mergedHits.find((h) => h.kind === 'book' && h.title.includes('测试'));
        return { idle: ss.idleSourceIds.length, sources: hit ? hit.sources.length : 0, view: !!ss.viewSourceId };
      })()`);
      return j && j.sources >= 2 && j.view ? j : null;
    }, 20000);
    check(!!b2, '★ B2 idle 懒加载：点一次即自动搜索并切到该源视图（book 卡 sources=2，' + JSON.stringify(b2) + '）');
    check(b2?.idle === st1.idle - 1, '★ B2-b 该源移出 idle（剩 ' + b2?.idle + ' 个）');

    /* ===== C1：单源视图（分类条点 ok 状态源 chip —— 预设 demo 源名不固定，按 store 状态匹配） ===== */
    const c1click = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const okNames = Object.values(ss.sourceStatus).filter((s) => s.status === 'ok').map((s) => s.name);
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const target = chips.find((x) => {
        const t = (x.textContent || '').trim();
        return !(t.includes('演示源B')) && okNames.some((n) => t.startsWith(n));
      });
      if (!target) return 'no-chip:ok=' + okNames.length;
      target.click();
      return 'ok';
    })()`);
    check(c1click === 'ok', 'C1 前置：分类条点 ok 状态源 chip（' + c1click + '）');
    const c1 = await waitFor(() => evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      if (!ss.viewSourceId) return null;
      return { cards: document.querySelectorAll('.single-grid .item-card').length };
    })()`), 10000);
    check(!!c1 && c1.cards >= 2, '★ C1 单源视图平铺该源原始条目（' + JSON.stringify(c1) + '）');

    /* ===== C2：滚动到底自动翻页（#275 sentinel ⇒ loadMore；demo 每页恒 2 条） ===== */
    const c2 = await waitFor(() => evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const scope = ss.perSrc[ss.viewSourceId];
      return scope && scope.cursor >= 2 ? { cursor: scope.cursor, cards: document.querySelectorAll('.single-grid .item-card').length } : null;
    })()`), 20000);
    check(!!c2 && c2.cursor >= 2, '★ C2 滚动到底自动翻页：cursor 推进到 ' + c2?.cursor + '（无需点按钮）');
    check(!!c2 && c2.cards >= 4, '★ C2-b 页内原始条目不合并：第 2 页已渲染（' + c2?.cards + ' 张卡）');

    /* ===== C3：回聚合视图（`#279` a2：分类条「全部」chip 已移除 ⇒ 走单源工具条「返回聚合结果」按钮） ===== */
    await evalJs(`(() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })()`);
    const c3 = await evalJs(`window.__pinia._s.get('search').viewSourceId`);
    check(c3 === null, '★ C3 回聚合视图（单源工具条「返回聚合结果」⇒ viewSourceId=null）');

    /* ===== A2/A3：kind 语义 ===== */
    const a2 = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const book = ss.mergedHits.filter((h) => h.kind === 'book');
      const video = ss.mergedHits.filter((h) => h.kind === 'video');
      return { book: book.length, video: video.length, bookTitles: book.map((h) => h.title), videoTitles: video.map((h) => h.title) };
    })()`);
    check(a2.book >= 1 && a2.video >= 1, '★ A2 book 与 video 各自成卡（book ' + a2.book + ' / video ' + a2.video + '）');

    /* ===== A3：scopeEngine 引擎筛选（#275 三级筛选） ===== */
    await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      ss.scopeEngine = 'demo';
      ss.initialPoolSize = 9;
      return 'ok';
    })()`);
    await evalJs(`(() => { const ss = window.__pinia._s.get('search'); return ss.doSearch(); })()`);
    const a3 = await waitFor(async () => {
      const j = await evalJs(`(() => {
        const ss = window.__pinia._s.get('search');
        return { searching: ss.searching, cand: ss.candidates.length, allDemo: ss.candidates.every((c) => c.kind === 'demo') };
      })()`);
      return j && !j.searching ? j : null;
    }, 20000);
    check(!!a3 && a3.allDemo && a3.cand >= 3, '★ A3 scopeEngine=demo ⇒ 候选全为 demo 源（' + JSON.stringify(a3) + '）');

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
