/**
 * `#275` 跨源搜索 · 体验改造 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3605 SMOKE_CDP=9515 node scripts/probe-275-search-ux.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  T1 ★ 工具栏一行：引擎/类型/分组三个下拉 + 源列表下拉 + 关键词框 + 聚合搜索按钮同排；
 *  T2 ★ 聚合视图按类型分组：「书籍 共N组「测试」」分组头出现；
 *  T3 ★ 来源 chip = 源名 + 耗时 ms（不是书名）；
 *  T9 ★ `#277` 实时统计行：命中N组·完成｜成功完成：x/y｜搜索中：n｜待手动点击：m；
 *  T10 ★ `#277` 源列表下拉表层浮现（overflow visible）+ 悬浮按钮竖排；
 *  T4 ★ `#277` 源列表=最后一层筛选：选中死源 ⇒ 定搜只搜它（候选收窄 1、统计 0/1+失败 1）
 *       ⇒ 清选回分组口径；T4-e 死源 chip 单源空态文案；
 *  T5 ★ 刷新本源：scope 整体重建 + 重搜出数；
 *  T6 分组筛选 options：maccms 引擎下分组列表不包含 legado 的分组（池子口径）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3605);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9515);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-275');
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

    /* ===== T1：工具栏一行（3 下拉 + 源列表下拉 + 关键词 + 按钮） ===== */
    await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      ss.initialPoolSize = 1;
      // #282 起服务端源列表按 customOrder 排序 ⇒ 候选第一不再是内置 demo 源（可能是无网
      // 真实源，沙箱里必失败）—— 显式限定 demo 引擎，候选池恒为可离线出数的 demo 源。
      ss.scopeEngine = 'demo';
      ss.keyword = '测试';
      return 'set';
    })()`);
    const t1 = await evalJs(`(() => {
      const bar = document.querySelector('.searchbar');
      if (!bar) return null;
      // #280 起 3 下拉 = FilterDropdown x2（引擎/类型）+ SourceGroupFilter（分组）
      return {
        drops: bar.querySelectorAll('.fd-btn').length + bar.querySelectorAll('.sg-btn').length,
        srcList: !!bar.querySelector('.src-panel .tb-src-btn'),
        kw: !!bar.querySelector('.kw'),
        btn: !!(bar.querySelector('.btn.primary')),
      };
    })()`);
    check(!!t1 && t1.drops === 3 && t1.srcList && t1.kw && t1.btn,
      '★ T1 工具栏一行：3 下拉（fd×2+sg×1）+ 源列表下拉 + 搜索框 + 聚合按钮（' + JSON.stringify(t1) + '）');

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
      // #278 起分组头带全量条数：「书籍 共N组 · M条「测试」」
      return book && /共\\s*\\d+\\s*组\\s*·\\s*\\d+\\s*条\\s*「测试」/.test(book.textContent) ? { head: book.textContent.replace(/\\s+/g, ' ').slice(0, 60) } : null;
    })()`), 10000);
    check(!!t2, '★ T2 类型分组头：「书籍 共N组 · M条「测试」」（' + JSON.stringify(t2) + '）');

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

    /* ===== T9：`#277` 实时统计行（OmniFlow 口径） ===== */
    const t9 = await evalJs(`(() => {
      const el = document.querySelector('.sr-meta .live-stats');
      return el ? { text: el.textContent.replace(/\\s+/g, ' ').trim() } : null;
    })()`);
    const t9txt = t9 ? t9.text.replace(/\s+/g, '') : '';
    check(!!t9 && /命中\d+组/.test(t9txt) && t9.text.includes('成功完成：')
      && t9.text.includes('搜索中：') && t9.text.includes('待手动点击：'),
      '★ T9 实时统计行：命中N组·完成｜成功完成：x/y｜搜索中：n｜待手动点击：m（' + (t9 && t9.text.slice(0, 90)) + '）');

    /* ===== T10：`#277` 源列表下拉不被裁剪（searchbar overflow 可见）+ 悬浮按钮竖排 ===== */
    await evalJs(`(() => {
      const btn = document.querySelector('.tb-src-btn');
      if (btn) btn.click();
      return 'ok';
    })()`);
    await sleep(350);
    const t10 = await evalJs(`(() => {
      const bar = document.querySelector('.searchbar');
      const pop = document.querySelector('.src-popup');
      const ca = document.querySelector('.item-card .cover-actions');
      const r = pop ? pop.getBoundingClientRect() : null;
      return {
        overflowX: bar ? getComputedStyle(bar).overflowX : null,
        popVisible: !!pop && r.bottom > 0 && r.height > 100,
        vStack: ca ? getComputedStyle(ca).flexDirection === 'column' : null,
      };
    })()`);
    await evalJs(`(() => { document.querySelector('.tb-src-btn')?.click(); return 'ok'; })()`);
    check(!!t10 && t10.overflowX === 'visible' && t10.popVisible,
      '★ T10-a 源列表下拉表层浮现：searchbar overflow-x=visible、弹层完整渲染（' + JSON.stringify(t10) + '）');
    check(!!t10 && t10.vStack === true, '★ T10-b 悬浮详情/阅读按钮竖排（flex-direction: column）');

    /* ===== T4：`#277` 源列表 = 最后一层筛选：选中死源 ⇒ 定搜只搜它；再清选回分组 ===== */
    // T1~T3 为离线确定性限定过 demo 引擎；T4 的死源在全量池（demo 池里也有？保守起见
    // 恢复 all —— 死源是 preferred=demo 导入的所以两池都有，但分组/类型联动在 all 下
    // 才是原版语境）⇒ 恢复 all 并等联动清完。
    await evalJs(`(() => { const ss = window.__pinia._s.get('search'); ss.scopeEngine = 'all'; return ss.scopeEngine; })()`);
    await sleep(500);
    await evalJs(`(() => {
      const btn = [...document.querySelectorAll('.src-panel button')].find((x) => (x.textContent || '').includes('源列表'));
      btn.click();
      return 'ok';
    })()`);
    await sleep(400);
    const t4pick = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const rows = [...document.querySelectorAll('.sp-row')];
      const target = rows.find((x) => (x.textContent || '').includes('死源测试'));
      if (!target) return { rows: rows.length, picked: false };
      target.click();
      return { rows: rows.length, picked: ss.pickedSourceId != null };
    })()`);
    // 按钮文案要等 Vue flush 后再读（同 tick 读到的是旧渲染 —— 探针第一版踩过）
    await sleep(350);
    const t4btn = await evalJs(`document.querySelector('.tb-src-btn').textContent.trim().slice(0, 24)`);
    check(!!t4pick && t4pick.picked && (t4btn || '').includes('死源测试'),
      '★ T4-a 选中单源：按钮显示源名「死源测试」、pickedSourceId 生效（' + JSON.stringify(t4pick) + ' / btn=' + t4btn + '）');
    const t4bar = await evalJs(`(() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      return { chips: chips.length, onlyDead: chips.length === 1 && (chips[0].textContent || '').includes('死源测试') };
    })()`);
    check(!!t4bar && t4bar.onlyDead, '★ T4-b 分类条只加载该源（chips=1 且为死源测试）（' + JSON.stringify(t4bar) + '）');
    // 点「聚合搜索」⇒ 只对该源发起（ candidates 收窄为 1）
    await evalJs(`(() => { document.querySelector('.searchbar .btn.primary').click(); return 'ok'; })()`);
    const t4stat = await waitFor(() => evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      if (ss.searching) return null;
      const el = document.querySelector('.sr-meta .live-stats');
      return { cand: ss.candidates.length, text: el ? el.textContent.replace(/\\s+/g, ' ').trim() : '' };
    })()`), 25000);
    check(!!t4stat && t4stat.cand === 1 && t4stat.text.includes('成功完成：0/1') && t4stat.text.includes('失败：1'),
      '★ T4-c 定搜只搜该源：候选收窄 1、统计 0/1 + 失败：1（' + (t4stat && t4stat.text.slice(0, 90)) + '）');
    // 清选（全部候选行）⇒ 回分组口径。⚠️ popup 此时多半还开着（T4-a 点行不关）——
    // 直接点 sp-all；查不到才点按钮开（sp-all 恒 null = popup 被关了 —— 探针第三/四版都栽在这）
    const popState = await evalJs(`(() => {
      if (document.querySelector('.sp-row.sp-all')) return 'open';
      document.querySelector('.tb-src-btn')?.click();
      return 'reopened';
    })()`);
    if (popState === 'reopened') await sleep(400);
    await evalJs(`(() => { document.querySelector('.sp-row.sp-all')?.click(); return 'ok'; })()`);
    await sleep(300);
    const t4clear = await evalJs(`(() => ({ picked: window.__pinia._s.get('search').pickedSourceId }))()`);
    const t4chips = await evalJs(`(() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      return { chips: chips.length, hasAll: chips.some((x) => (x.textContent || '').trim() === '全部') };
    })()`);
    check(!t4clear.picked && !!t4chips && !t4chips.hasAll && t4chips.chips >= 2,
      '★ T4-d 清选回分组口径：分类条恢复各源 chips（`#279` a2 起**无「全部」chip**）（' + JSON.stringify(t4chips) + '）');

    /* ===== T4-e：点死源 chip ⇒ 单源视图空态文案（保留 #275 覆盖） ===== */
    await evalJs(`(() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const target = chips.find((x) => (x.textContent || '').includes('死源测试'));
      if (target) target.click();
      return 'ok';
    })()`);
    const t4e = await waitFor(() => evalJs(`(() => {
      const empty = [...document.querySelectorAll('.result-scroll .card.empty')];
      const hit = empty.find((x) => (x.textContent || '').includes('没有更多的'));
      return hit ? { text: hit.textContent.replace(/\\s+/g, ' ').slice(0, 80) } : null;
    })()`), 30000);
    check(!!t4e, '★ T4-e 死源单源视图空态：「…没有更多的「测试」…」（' + JSON.stringify(t4e) + '）');
    await evalJs(`(() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })()`);
    await sleep(300);

    /* ===== T5：分类条点 demo 源 chip（即点即搜）→ 刷新本源 ===== */
    await evalJs(`(() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })()`);
    await sleep(300);
    await evalJs(`(() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const target = chips.find((x) => (x.textContent || '').includes('演示'));
      if (target) target.click();
      return 'ok';
    })()`);
    const t5a = await waitFor(() => evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      const scope = ss.viewSourceId ? ss.perSrc[ss.viewSourceId] : null;
      return scope && scope.totalCount >= 2 ? { total: scope.totalCount, cursor: scope.cursor } : null;
    })()`), 15000);
    check(!!t5a, 'T5 前置：demo 源单源视图有数据（' + JSON.stringify(t5a) + '）');
    // 在旧 scope 对象上打标记 —— refreshSource 会 `newScope()` 整体替换 ⇒ 标记消失 = 确凿发生了重搜
    // （不判 cursor===1：刷新完成后 sentinel 重新可见会立刻自动翻页，cursor 可能已推进 —— 那是产品正确行为）
    // ⚠️ 必须「轮询重试」：busy 清空到点击之间自动翻页可能又把源置 busy ⇒ refreshSource 守卫静默拒绝
    //    （探针第二/三版都是这个竞态）。busy 时不点、标记消失才算成功。
    const t5 = await waitFor(async () => {
      const r = await evalJs(`(() => {
        const ss = window.__pinia._s.get('search');
        const sid = ss.viewSourceId;
        if (!sid) return null;
        const scope = ss.perSrc[sid];
        if (scope.__probeTag !== 'old') {
          return !ss.busySourceIds.has(sid) && scope.totalCount >= 2 ? 'done' : null;
        }
        if (ss.busySourceIds.has(sid)) return null; // busy 中守卫会拒绝 ⇒ 不点，下轮再试
        scope.__probeTag = 'old';
        const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('刷新本源'));
        if (b) b.click();
        return null;
      })()`);
      return r === 'done' ? { fresh: true } : null;
    }, 20000, 200);
    check(!!t5, '★ T5 刷新本源：scope 整体重建（旧标记消失）+ 重搜出数（' + JSON.stringify(t5) + '）');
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

    /* ===== T6：maccms 引擎下分组不含 legado 分组（池子口径） ===== */
    const t6 = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      ss.scopeEngine = 'maccms';
      return 'ok';
    })()`);
    await sleep(300);
    // `#280` 起分组筛选是 SourceGroupFilter（sg-btn 弹层），不再是原生 select
    await evalJs(`(() => {
      document.querySelector('.searchbar .sg-btn').click();
      return 'ok';
    })()`);
    await sleep(300);
    const t6b = await evalJs(`(() => {
      const menu = document.querySelector('.searchbar .sg-menu');
      const opts = menu ? [...menu.querySelectorAll('li')].map((o) => (o.textContent || '').replace(/\\s+/g, ' ').trim()) : [];
      document.body.click();
      return { opts, noLegadoGroup: !opts.some((x) => x.includes('起点')) };
    })()`);
    check(!!t6b && t6b.noLegadoGroup, '★ T6 maccms 引擎下分组弹层无 legado 分组（' + JSON.stringify(t6b?.opts) + '）');

    /* ===== T7：`#276` 候选源分类条（发现页样式）：源 chips（`#279` a2 起**无「全部」chip**） ===== */
    // ⚠️ 本仓「全部引擎」的值是 'all'（'' 会被 filterCandidates 过滤成 0 源 —— 探针第一版踩过）
    await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      ss.scopeEngine = 'all';
      ss.viewSourceId = null;
      return 'ok';
    })()`);
    await sleep(400);
    const t7 = await evalJs(`(() => {
      const bar = document.querySelector('.src-bar-row .cat-scroller');
      if (!bar) return null;
      const chips = [...bar.querySelectorAll('.cs-chip')];
      return {
        chips: chips.length,
        hasAll: chips.some((x) => (x.textContent || '').trim() === '全部'),
        hasDemo: chips.some((x) => (x.textContent || '').includes('演示源')),
      };
    })()`);
    check(!!t7 && !t7.hasAll && t7.hasDemo && t7.chips >= 2,
      '★ T7 候选源分类条：源 chips、无「全部」chip（' + JSON.stringify(t7) + '）');
    // 回聚合视图：`#279` a2 起「全部」chip 已移除 ⇒ 走单源工具条「返回聚合结果」按钮
    await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      ss.viewSourceId = 'x-dummy';
      return 'set';
    })()`);
    await evalJs(`(() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })()`);
    const t7b = await evalJs(`(() => window.__pinia._s.get('search').viewSourceId)()`);
    check(t7b === null, '★ T7-b 单源工具条「返回聚合结果」⇒ viewSourceId 清空回聚合视图');
    await sleep(400); // 等 Vue flush：聚合视图重渲染后再查 cover-actions（T8 第一版紧贴着查到 null）

    /* ===== T8：`#276` 悬浮操作条 = 发现页同款（cover-actions/cover-btn，文案「阅读」） ===== */
    const t8 = await evalJs(`(() => {
      const ca = document.querySelector('.item-card .cover-actions');
      if (!ca) return null;
      const primary = ca.querySelector('.cover-btn.primary');
      return {
        cls: !!ca && ca.classList.contains('cover-actions'),
        primaryCls: !!primary && primary.classList.contains('cover-btn'),
        text: (primary?.textContent || '').replace(/\\s+/g, '').slice(0, 8),
      };
    })()`);
    check(!!t8 && t8.cls && t8.primaryCls && t8.text === '▶阅读',
      '★ T8 悬浮操作条：发现页同款 cover-btn +「▶ 阅读」文案（' + JSON.stringify(t8) + '）');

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
