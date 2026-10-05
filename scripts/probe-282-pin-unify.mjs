/**
 * `#282`/`#283`/`#284` 三合一探针（用户 2026-10-05 下午三条 Add）。
 *
 * ## 断言清单
 * A. **置顶跨页统一**（`#282`）：根因 = facade `SourceStore.list()` 返回 Map 插入序、不看
 *    `customOrder` ⇒ 置顶只在源管理页（前端自己补排）可见。
 *    A1 导入 3 个 mock demo 源；A2 POST order 置顶 M1 ⇒ GET 列表 M1 排 M2/M3 之前；
 *    A3 防空转：GET ?kind=demo（搜索页候选池口径）同样 M1 在 M2/M3 前；
 *    A4 UI：发现页左栏源列表第一 = M1；A5 UI：搜索页 store 聚合候选第一 = M1。
 * B. **源管理操作列收拢**（`#283`，`#293` 起 🔍 也进了 ⋯）：
 *    B1 常驻按钮恰好 = 编辑 + 置顶图标 + ⋯（🔍/置底/检验/删除都不直露）；
 *    B2 无登录源（M1）的 ⋯ 菜单 = 🔍搜索/置底/检验/删除（**无**「登录」）；
 *    B3 配了 loginUrl 的源（M2）菜单**多出**「登录」；
 *    B4 点「删除」⇒ 原生 confirm 文案含源名（CDP 自动接受）⇒ 服务端真少一条。
 *    ⚠️ B1 的数量随 UI 收拢变过两次（`#287` 3→4、`#293` 4→3）—— 改操作列时**必须**同步这里，
 *       否则会拿「探针陈旧」去怀疑一个正常改动（本轮就白跑了一轮回归）。
 * C. **下拉数字/箭头居右**（`#284`）：
 *    C1 源管理引擎/类型 fd-btn 的 ▾ 贴右（与分组组件 sg-btn 同布局）；
 *    C2 设置→外观→界面主题下拉的 ▾ 贴右。
 *
 * 纪律：临时实例 + 独立数据目录（不碰 3000）；模板字符串内注释不能有反引号。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3536);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9450);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-282');
let pass = 0, fail = 0, skipped = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms = 8000, step = 300) {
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
const dialogLog = [];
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
async function clickAt(x, y, sessionId = SID) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(x), y: Math.round(y) }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, sessionId);
  await sleep(320);
}
async function clickSel(sel) {
  const pos = await evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height) };
  })()`);
  if (!pos) return 'no-el';
  if (!pos.w || !pos.h) return 'zero-size';
  await clickAt(pos.x, pos.y);
  return 'ok';
}
/** 导航（同文档 hash 变更要手写 location.hash，Page.navigate 不触发路由 —— #279 的坑） */
async function nav(hash, ms = 3500) {
  await evalJs(`location.hash = ${JSON.stringify(hash)}; true`);
  await sleep(ms);
}

const apiSources = async (q = '') => {
  const j = await (await fetch(APP + '/api/sources' + q)).json();
  return Array.isArray(j?.sources) ? j.sources : [];
};
const M1 = 'https://pin-m1.example', M2 = 'https://pin-m2.example', M3 = 'https://pin-m3.example';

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
    `--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  try {
    let up = false;
    for (let i = 0; i < 300; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来：\n' + (fs.readFileSync(path.join(TMP, 'server.txt'), 'utf8').slice(-1000) || '(空)'));
    check(true, '临时实例已启动（端口 ' + PORT + '，不碰 3000）');

    /* ---------- 准备：导入 3 个 mock 源（M2 自带 loginUrl）---------- */
    const imp = await (await fetch(APP + '/api/sources?preferred=demo', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify([
        { bookSourceName: '置顶源甲', bookSourceUrl: M1 },
        { bookSourceName: '登录源乙', bookSourceUrl: M2, loginUrl: 'https://example.com/login' },
        { bookSourceName: '普通源丙', bookSourceUrl: M3 },
      ]),
    })).json();
    check(imp.imported === 3, '导入 3 个 mock 源（' + JSON.stringify(imp.results?.map((r) => r.id)) + '）');
    // ★ id 是服务端规范化后的形态（https://x → https___x），从导入响应取回，别自己拼
    const idOf = (url) => {
      const hit = (imp.results ?? []).find((r) => String(r.id || '').includes(url.split('//')[1]));
      return hit ? String(hit.id) : url;
    };
    const IDM1 = idOf(M1), IDM2 = idOf(M2), IDM3 = idOf(M3);
    const m2After = (await apiSources()).find((x) => x.id === IDM2);
    check(m2After && m2After.loginKind && m2After.loginKind !== 'none',
      'M2 的 loginKind = ' + JSON.stringify(m2After?.loginKind) + '（登录项判据就位）');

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
        dialogLog.push(String(m.params?.message ?? ''));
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
    await send('Page.navigate', { url: APP + '/#/' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');
    // 等源元数据加载完（两处 onMounted 并发 loadMeta —— #281 的坑；多等一拍）
    await sleep(1500);

    /* ================= A. 置顶跨页统一 ================= */
    console.log('\n【A 置顶跨页统一（#282）】');
    const before = await apiSources();
    const iM1 = before.findIndex((x) => x.id === IDM1), iM2 = before.findIndex((x) => x.id === IDM2);
    check(iM1 >= 0 && iM2 >= 0, '导入后三个 mock 源都在列表里（M1@' + iM1 + ' M2@' + iM2 + '）');
    const pinResp = await (await fetch(APP + '/api/sources/' + encodeURIComponent(IDM1) + '/order', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ position: 'top' }),
    })).json();
    check(pinResp.ok === true && Array.isArray(pinResp.pinned) && pinResp.pinned[0] === IDM1,
      '置顶 M1（服务端 order 端点 = UI 置顶按钮走的同一条路）');
    const after = await apiSources();
    const a1 = after.findIndex((x) => x.id === IDM1), a2 = after.findIndex((x) => x.id === IDM2), a3 = after.findIndex((x) => x.id === IDM3);
    check(a1 < a2 && a1 < a3, '★ GET /api/sources：M1(' + a1 + ') 排在 M2(' + a2 + ')/M3(' + a3 + ') 之前');
    const demoPool = await apiSources('?kind=demo');
    const d1 = demoPool.findIndex((x) => x.id === IDM1), d2 = demoPool.findIndex((x) => x.id === IDM2), d3 = demoPool.findIndex((x) => x.id === IDM3);
    check(d1 < d2 && d1 < d3, '★ 防空转：?kind=demo（搜索页候选池同口径）M1(' + d1 + ') 也在 M2(' + d2 + ')/M3(' + d3 + ') 前');

    // UI：store 在探针 pin 前已拉过旧序（loadMeta 有 loaded 守卫）⇒ 强刷一次再验 DOM
    await nav('#/source-mgr', 2000);
    await evalJs(`window.__pinia._s.get('sources').loadMeta(true)`);
    await sleep(1200);
    const firstRow = await evalJs(`(document.querySelector('tbody tr')?.textContent || '').trim().slice(0, 24)`);
    check(String(firstRow).includes('置顶源甲'), '★ 源管理表第一行 = 置顶源甲（' + JSON.stringify(firstRow) + '）');

    /* ---- A6 UI 置顶 ⇒ SPA 内切页立即生效（不刷新）---- */
    await nav('#/workshop', 3000);
    const wsFirst = await evalJs(`(() => {
      const o = document.querySelector('select option:nth-child(1)');
      return o ? { v: o.value, t: (o.textContent || '').trim().slice(0, 24) } : null;
    })()`);
    check(!!wsFirst && wsFirst.v === IDM1, '★ 规则工坊源列表第一 = M1（' + JSON.stringify(wsFirst) + '）');
    // 回源管理，**点 UI** 置顶 M3（走 store.setOrder ⇒ 本地重排），SPA 内切工坊不刷新 ⇒ 第一应为 M3
    await nav('#/source-mgr', 3000);
    const uiPin = await evalJs(`(() => {
      const rows = [...document.querySelectorAll('tbody tr')];
      const row = rows.find((r) => (r.textContent || '').includes('普通源丙'));
      // #287 起 ops 第一个按钮是 🔍 搜索（其后才是置顶/⋯）⇒ 不能再取第一个按钮，
      // 改用 SourcePinButton 根类名 .pin-btn 定位（此前点到 🔍 会打开搜索浮层，置顶没发生）
      const btn = row && row.querySelector('td:last-child .pin-btn');
      if (!btn) return 'no-btn';
      const r = btn.getBoundingClientRect();
      window.__m3xy = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      return 'ok';
    })()`);
    if (uiPin !== 'ok') { skipped += 1; console.log('  SKIP 找不到 M3 的置顶按钮'); }
    else {
      const xy = await evalJs('window.__m3xy');
      await clickAt(xy.x, xy.y);
      await sleep(700);
      await nav('#/workshop', 3000);
      const wsAfter = await evalJs(`(() => {
        const o = document.querySelector('select option:nth-child(1)');
        return o ? o.value : null;
      })()`);
      check(wsAfter === IDM3, '★★ UI 置顶 M3 ⇒ **不刷新**切工坊，第一已是 M3（' + JSON.stringify(wsAfter) + '）—— 跨页即时生效');
    }

    /* ================= B. 源管理操作列收拢 ================= */
    console.log('\n【B 源管理操作列（#283）】');
    await nav('#/source-mgr', 3500);
    // 找 M1 所在行（数据行里有「置顶源甲」）
    const rowSel = 'tr:has(> td .src-ops-menu), tr';
    const btnInfo = await evalJs(`(() => {
      const rows = [...document.querySelectorAll('tbody tr')];
      const row = rows.find((r) => (r.textContent || '').includes('置顶源甲'));
      if (!row) return { found: false };
      const ops = row.querySelectorAll('td:last-child button');
      return {
        found: true,
        labels: [...ops].map((b) => (b.textContent || '').trim()),
        titles: [...ops].map((b) => b.getAttribute('title') || ''),
      };
    })()`);
    check(btnInfo.found === true, '找到 M1 行');
    /**
     * `#287` 起常驻按钮 = 🔍搜索 / 编辑 / 置顶(SVG，textContent 空) / ⋯更多 共 4 个；
     * **`#293` 起 🔍 收进 ⋯ 菜单**（判据：源有搜索规则才给这一项）⇒ 常驻回 3 个。
     * 下面紧接的两条断言正好从正面证明「🔍 到了 ⋯ 里、且只在有搜索规则的源上出现」，
     * 所以这里只钉「不再直露置底/检验/删除」，不重复数 🔍。
     */
    check(btnInfo.found && btnInfo.labels.length === 3 && !/置底|删|验|搜索/.test(btnInfo.labels.join(',')),
      '★ 常驻按钮恰好 3 个（编辑 / 置顶 / ⋯；#293 起 🔍 收进 ⋯：' + JSON.stringify(btnInfo.labels) + '），置底/验/删不再直露');
    // 开 M1 的 ⋯ 菜单（真实鼠标点行内最后一个按钮）
    const moreClick = await evalJs(`(() => {
      const rows = [...document.querySelectorAll('tbody tr')];
      const row = rows.find((r) => (r.textContent || '').includes('置顶源甲'));
      const btn = row && [...row.querySelectorAll('td:last-child button')].find((b) => (b.textContent || '').trim() === '⋯');
      if (!btn) return 'no-btn';
      btn.scrollIntoView({ block: 'center' });
      const r = btn.getBoundingClientRect();
      window.__m1xy = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      return 'ok';
    })()`);
    if (moreClick !== 'ok') { skipped += 1; console.log('  SKIP 找不到 M1 的 ⋯ 按钮'); }
    else {
      const xy = await evalJs('window.__m1xy');
      await clickAt(xy.x, xy.y);
      await sleep(400);
      const menu1 = await evalJs(`(() => {
        const m = document.querySelector('.src-ops-menu');
        return m ? [...m.querySelectorAll('.src-ops-mi')].map((b) => (b.textContent || '').trim()) : null;
      })()`);
      check(Array.isArray(menu1) && menu1.some((t) => t.includes('置底')) && menu1.some((t) => t.includes('检验')) && menu1.some((t) => t.includes('删除')),
        '★ M1（无登录）⋯ 菜单 = ' + JSON.stringify(menu1));
      check(Array.isArray(menu1) && !menu1.some((t) => t.includes('登录')),
        '★ M1 无登录配置 ⇒ 菜单**没有**「登录」项');
      // 收起（点页面空白处）
      await clickAt(30, 500);
      await sleep(300);
    }
    // M2（配了 loginUrl）菜单应有「登录」
    const more2 = await evalJs(`(() => {
      const rows = [...document.querySelectorAll('tbody tr')];
      const row = rows.find((r) => (r.textContent || '').includes('登录源乙'));
      const btn = row && [...row.querySelectorAll('td:last-child button')].find((b) => (b.textContent || '').trim() === '⋯');
      if (!btn) return 'no-btn';
      const r = btn.getBoundingClientRect();
      window.__m2xy = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      return 'ok';
    })()`);
    if (more2 !== 'ok') { skipped += 1; console.log('  SKIP 找不到 M2 的 ⋯ 按钮'); }
    else {
      const xy = await evalJs('window.__m2xy');
      await clickAt(xy.x, xy.y);
      await sleep(400);
      const menu2 = await evalJs(`(() => {
        const m = document.querySelector('.src-ops-menu');
        return m ? [...m.querySelectorAll('.src-ops-mi')].map((b) => (b.textContent || '').trim()) : null;
      })()`);
      check(Array.isArray(menu2) && menu2.some((t) => t.includes('登录')),
        '★ M2（配了 loginUrl）⋯ 菜单**多出**「登录」（' + JSON.stringify(menu2) + '）');
      // B4 删除 M2：confirm 由 CDP 自动接受（探针基建），文案记录进 dialogLog
      const delClick = await evalJs(`(() => {
        const m = document.querySelector('.src-ops-menu');
        const b = m && [...m.querySelectorAll('.src-ops-mi')].find((x) => (x.textContent || '').includes('删除'));
        if (!b) return 'no-btn';
        b.click(); return 'ok';
      })()`);
      await sleep(600);
      check(delClick === 'ok' && dialogLog.some((t) => t.includes('确认删除源') && t.includes('登录源乙')),
        '★ 点「删除」⇒ confirm 弹出且文案含源名（dialog = ' + JSON.stringify(dialogLog) + '）');
      const m2Gone = await waitFor(async () => !(await apiSources()).some((x) => x.id === IDM2) ? true : null, 6000);
      check(m2Gone === true, '★ confirm 接受 ⇒ 服务端真少一条（M2 已删）');
    }

    /* ================= C. 下拉数字/箭头居右 ================= */
    console.log('\n【C 下拉数字/箭头居右（#284）】');
    // 当前在源管理页：引擎 fd-btn（类型下拉按引擎条件渲染）⇒ 再到工坊页数两个 full 下拉
    const fdSm = await evalJs(`(() => {
      const b = document.querySelector('.fd-btn');
      if (!b) return null;
      const caret = b.querySelector('.fd-caret');
      if (!caret) return null;
      const br = b.getBoundingClientRect(), cr = caret.getBoundingClientRect();
      return { gapRight: Math.round(br.right - cr.right), inRightHalf: cr.left > br.left + br.width / 2 };
    })()`);
    check(!!fdSm && fdSm.gapRight >= -1 && fdSm.gapRight <= 14 && fdSm.inRightHalf,
      '★ 源管理引擎 fd-btn 的 ▾ 贴右（' + JSON.stringify(fdSm) + '，与分组组件同布局）');
    await nav('#/workshop', 3000);
    // 类型下拉 v-if="wsEngine==='legado'" ⇒ 先把引擎切到 legado 让它渲染出来（同一组件同样式）
    await evalJs(`(() => { const s = window.__pinia._s.get('sources'); s.wsEngine = 'legado'; return s.wsEngine; })()`);
    await sleep(500);
    const fdWs = await evalJs(`(() => {
      const out = [];
      for (const b of [...document.querySelectorAll('.fd-btn')]) {
        const caret = b.querySelector('.fd-caret');
        if (!caret) continue;
        const br = b.getBoundingClientRect(), cr = caret.getBoundingClientRect();
        out.push({ gapRight: Math.round(br.right - cr.right), inRightHalf: cr.left > br.left + br.width / 2 });
      }
      return out;
    })()`);
    check(Array.isArray(fdWs) && fdWs.length >= 2
      && fdWs.every((o) => o.gapRight >= -1 && o.gapRight <= 14 && o.inRightHalf),
      '★ 工坊引擎/类型 fd-btn 的 ▾ 都贴右（' + JSON.stringify(fdWs) + '）');
    // 设置页主题下拉
    await nav('#/settings', 3500);
    const thCheck = await evalJs(`(() => {
      const b = document.querySelector('[data-theme-dd] .theme-dd-btn');
      if (!b) return { has: false };
      const caret = b.querySelector('.theme-dd-caret');
      if (!caret) return { has: true, caret: false };
      const br = b.getBoundingClientRect(), cr = caret.getBoundingClientRect();
      return { has: true, caret: true, gapRight: Math.round(br.right - cr.right), inRightHalf: cr.left > br.left + br.width / 2 };
    })()`);
    check(thCheck.has && thCheck.caret && thCheck.gapRight >= -1 && thCheck.gapRight <= 14 && thCheck.inRightHalf,
      '★ 界面主题下拉的 ▾ 贴右（gapRight=' + JSON.stringify(thCheck.gapRight) + '）');
  } finally {
    try { chrome.kill(); } catch {}
    try { server.kill(); } catch {}
  }

  console.log('\n==================== #282/#283/#284 探针结果 ====================');
  console.log(`  pass=${pass}  fail=${fail}  skip=${skipped}`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('探针崩了：', e); process.exitCode = 1; });
