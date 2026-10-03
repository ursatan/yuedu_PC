/**
 * `#253` + `#254` 探针（真浏览器 + **真实鼠标事件**，不是 `el.click()`）。
 *
 * ## `#253` 净化设置页
 * A. 【全选】是**复选框**：第一次点全选、再点取消全部选中（用户原话）；半选态 `indeterminate` 生效。
 * B. 选中多条后【反选】【清空选择】**仍然可见**（旧版一选中就把这俩藏起来了 —— 正是用户报的现象），
 *    且批量操作按钮此时展开。
 * ★ 防空转：先证明「确实选中了 N 条」（否则「按钮在」没意义），再证明「再点一次全变未选」。
 *
 * ## `#254` 标题栏「更多」里的替换开关
 * C. 菜单里有「替换净化」且显示当前状态（开/关）；点一次状态**翻转**；
 * ★ 防空转：翻转后**服务端 prefs 真的落盘**（`/api/user/prefs` 回读），
 *   而不是只改了界面上的字 —— 不然刷新就没了。
 *
 * 纪律：临时实例 + 独立数据目录（不碰 3000）；模板字符串内部注释不能有反引号。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3501);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = 9443;
const REPO = path.resolve('.');
const TMP = path.resolve('tmp/probe-253-' + String(Date.now() % 100000));
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK  ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws, msgId = 0;
const pending = new Map();
function send(method, params = {}, sessionId) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evalJs(expr, sessionId) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error('页面异常：' + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
/** 真实鼠标点击（走命中测试 —— 被别的层盖住就点不到，正是这类 bug 的检测手段） */
async function clickAt(x, y, sessionId) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(x), y: Math.round(y) }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, sessionId);
}

/**
 * 「用 demo 源打开一本书并进正文」的页面端表达式（`#254` 两处复用：首次进入 / 钉住后重载再进入）。
 * ⚠️ 模板字符串内部**不能出现反引号**（本仓探针反复踩的坑）。
 */
const OPEN_DEMO_BOOK = `(async () => {
  try {
    const r = window.__pinia._s.get('reader');
    const list = await (await fetch('/api/sources?kind=demo')).json();
    const srcId = list.sources && list.sources[0] && list.sources[0].id;
    const resp = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceId: srcId, action: 'search', keyword: 'x' }) });
    const hit = ((await resp.json()).items || [])[0];
    if (!hit) return { err: 'no-hit' };
    r.openDetail(srcId, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
    for (let i = 0; i < 80; i += 1) {
      if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break;
      await new Promise(x => setTimeout(x, 300));
    }
    const toc = (r.detail && r.detail.chapters) || [];
    if (!toc.length) return { err: 'no-toc' };
    if (!r.inCurrentShelf) r.addToShelf();
    await new Promise(x => setTimeout(x, 400));
    await r.openChapter(toc[Math.min(1, toc.length - 1)]);
    for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
    return { hasChapter: !!r.chapter };
  } catch (e) { return { err: String((e && e.message) || e) }; }
})()`;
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
      }
    });
    const { targetInfos } = await send('Target.getTargets');
    const { sessionId } = await send('Target.attachToTarget', {
      targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true,
    });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send('Page.navigate', { url: APP + '/#/' }, sessionId);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', sessionId)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', sessionId))) throw new Error('应用没挂载');

    /* ============ #253 净化设置页：全选复选框 ============ */
    console.log('\n【#253 净化设置页：全选 / 反选 / 批量操作】');
    // ① 铺规则走**服务端接口**（`_s.get('replaceRules')` 在没组件用过时是 undefined ⇒ 不能直接调 store）
    let seeded = 0;
    for (let i = 0; i < 4; i += 1) {
      const res = await fetch(APP + '/api/user/replace-rules', {
        method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: 90000 + i, name: '探针规则' + i, group: null, pattern: '广告' + i, replacement: '',
          scope: null, scopeTitle: false, scopeSource: false, scopeContent: true, excludeScope: null,
          isEnabled: true, isRegex: false, timeoutMillisecond: 3000, order: 100 + i,
        }),
      });
      if (res.ok) seeded += 1;
    }
    check(seeded === 4, `已铺好 4 条规则（服务端写入 ${seeded} 条）—— 否则「全选」无从验证`);
    // ★ 防空转：PUT 回 ok **不等于**真的存进去了 ⇒ 立刻 GET 回读一次
    const seededBack = await (await fetch(APP + '/api/user/replace-rules')).json();
    check(Array.isArray(seededBack?.rules) && seededBack.rules.length >= 4,
      `★ 防空转：服务端回读确认已存 ${seededBack?.rules?.length ?? '?'} 条（不是只看了 res.ok）`);

    // ③ 面板 `onMounted` 走的是 `ensureLoaded()`（读本地缓存），服务端的规则要等 App 启动
    //    `hydrate()` 才拉下来 ⇒ 写完后**必须重载页面**，否则列表是空的（探针第一版就踩了这个）。
    // ★ 第二坑：`Page.navigate` 到**只有 hash 不同**的 URL 仍是一次**同文档导航**（文档不重载、
    //   `hydrate()` 不重跑）⇒ 列表仍空（且 localStorage 还留着上一轮的 `[]`，很有迷惑性）。
    //   cache-buster 必须放在 `#` **之前**（`?r=` 写在 `#` 之后只是改了 fragment，等于没换 URL）。
    await send('Page.navigate', { url: APP + '/?r=' + Date.now() + '#/' }, sessionId);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', sessionId)) break; await sleep(400); }
    await sleep(1200);
    // ★ 脚手架自检（防空转）：重载后 store 必须**已从服务端对齐**到这 4 条。
    //   否则「面板里 0 条」既可能是 #253 的 UI 坏了、也可能只是没对齐 —— 后者会让后面
    //   所有断言在「0 条」上虚假通过（第一版就是这么空转的）。
    const aligned = await evalJs(
      `(window.__pinia._s.get('replaceRules') || {}).rules?.length ?? -1`, sessionId);
    check(Number(aligned) >= 4, `★ 脚手架自检：重载后 store 已对齐到 ${aligned} 条（非同文档导航）`);

    // ② 打开设置页（hash 路由）并切到「净化」分区（默认停在「外观」⇒ 不切就看不到面板）
    await evalJs(`(async () => {
      location.hash = '#/settings';
      await new Promise(x => setTimeout(x, 1500));
      return location.hash;
    })()`, sessionId);
    const diag = await evalJs(`(() => {
      const btns = Array.from(document.querySelectorAll('button,a,[role=tab]'))
        .map(e => (e.textContent || '').trim()).filter(Boolean).slice(0, 40);
      return { href: location.href, hasPanel: !!document.querySelector('.rr-panel'), btns };
    })()`, sessionId);
    console.log('     诊断：' + JSON.stringify(diag).slice(0, 700));
    await evalJs(`(async () => {
      // 分区切换器是 .settings-nav-item（div，不是 button/a）⇒ 按类名找
      const btn = Array.from(document.querySelectorAll('.settings-nav-item'))
        .find(e => (e.textContent || '').trim() === '净化');
      if (btn) btn.click();
      await new Promise(x => setTimeout(x, 900));
      return !!document.querySelector('.rr-panel');
    })()`, sessionId);
    const hasPanel = await evalJs(`!!document.querySelector('.rr-panel')`, sessionId);
    check(hasPanel === true, '净化规则面板已打开');

    const geo = await evalJs(`(() => {
      const all = document.querySelector('[data-rr-all]');
      const rows = document.querySelectorAll('[data-rr-row]');
      return { hasAll: !!all, isCheckbox: all ? all.type === 'checkbox' : false, rows: rows.length };
    })()`, sessionId);
    check(geo?.hasAll === true && geo?.isCheckbox === true, `★ 【全选】是复选框（type=${geo?.isCheckbox ? 'checkbox' : '其它'}）`);
    check(Number(geo?.rows) >= 4, `列表里有 ${geo?.rows} 条规则可勾选`);

    // 第一次点击【全选】⇒ 全部选中
    const p1 = await evalJs(`(() => {
      const el = document.querySelector('[data-rr-all]');
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`, sessionId);
    await clickAt(p1.x, p1.y, sessionId);
    await sleep(350);
    const st1 = await evalJs(`(() => {
      const rows = document.querySelectorAll('[data-rr-row]');
      let sel = 0;
      rows.forEach(el => { if (el.classList.contains('sel')) sel += 1; });
      const info = document.querySelector('.rr-batch-info');
      return { sel, total: rows.length, info: info ? info.textContent.trim() : '', checked: document.querySelector('[data-rr-all]').checked };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(st1));
    check(Number(st1?.sel) === Number(st1?.total) && Number(st1?.total) > 0,
      `★ 第一次点【全选】⇒ ${st1?.sel}/${st1?.total} 条全部选中`);
    check(st1?.checked === true, '全选复选框自身呈「已勾选」');

    // 选中后【反选】【清空选择】必须还在（旧版把它们藏起来了）
    const vis = await evalJs(`(() => {
      const q = (s) => { const e = document.querySelector(s); return !!e && e.offsetParent !== null; };
      return { invert: q('[data-rr-invert]'), none: q('[data-rr-none]'), batch: q('[data-rr-en]'), dis: q('[data-rr-dis]') };
    })()`, sessionId);
    check(vis?.invert === true, '★ 选中后【反选】仍然可见（旧版一选中就把它藏了）');
    check(vis?.none === true, '★ 选中后【清空选择】仍然可见');
    check(vis?.batch === true && vis?.dis === true, '★ 选中后批量操作（启用/禁用所选）已展开 —— 已有批量实现保留');

    // 再点一次 ⇒ 全部取消
    await clickAt(p1.x, p1.y, sessionId);
    await sleep(350);
    const st2 = await evalJs(`(() => {
      const rows = document.querySelectorAll('[data-rr-row]');
      let sel = 0;
      rows.forEach(el => { if (el.classList.contains('sel')) sel += 1; });
      return { sel, total: rows.length, checked: document.querySelector('[data-rr-all]').checked };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(st2));
    check(Number(st2?.sel) === 0, `★ 再点一次【全选】⇒ 全部取消选中（${st2?.sel}/${st2?.total}）`);
    check(st2?.checked === false, '全选复选框自身回到未勾选');

    // 半选态：只勾一条 ⇒ indeterminate = true
    await evalJs(`(() => {
      const cb = document.querySelector('.rr-check:not([data-rr-all])');
      if (cb) cb.click();
      return true;
    })()`, sessionId);
    await sleep(300);
    const st3 = await evalJs(`(() => {
      const all = document.querySelector('[data-rr-all]');
      return { indeterminate: all.indeterminate, checked: all.checked };
    })()`, sessionId);
    check(st3?.indeterminate === true && st3?.checked === false, `★ 只勾一条时【全选】呈半选态（indeterminate=${st3?.indeterminate}）`);

    /* ============ #254 标题栏更多菜单里的替换开关 ============ */
    console.log('\n【#254 更多菜单：替换净化开关】');
    const openedBook = await evalJs(OPEN_DEMO_BOOK, sessionId);
    check(openedBook?.hasChapter === true, 'demo 源进正文成功（替换开关只在正文页）');

    const menuOpen = await evalJs(`(async () => {
      const btn = document.querySelector('.rd-more-wrap > button');
      if (!btn) return { err: 'no-btn' };
      btn.click();
      await new Promise(x => requestAnimationFrame(() => x()));
      const items = Array.from(document.querySelectorAll('.rd-more-item'));
      const rep = items.find(el => /替换净化/.test(el.textContent || ''));
      return {
        count: items.length,
        hasReplace: !!rep,
        state: rep ? (rep.querySelector('[data-replace-state]')?.textContent || '').trim() : null,
        attr: rep ? rep.querySelector('[data-replace-state]')?.getAttribute('data-replace-state') : null,
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(menuOpen));
    check(menuOpen?.hasReplace === true, '★ 「更多」菜单里出现了「替换净化」');
    check(menuOpen?.attr === 'on' || menuOpen?.attr === 'off', `★ 菜单里显示了当前状态（${menuOpen?.state}）`);

    const before = await evalJs('window.__pinia._s.get("reader").prefs.replaceEnableDefault', sessionId);
    // 真实鼠标点菜单里的「替换净化」
    const pos = await evalJs(`(() => {
      const items = Array.from(document.querySelectorAll('.rd-more-item'));
      const rep = items.find(el => /替换净化/.test(el.textContent || ''));
      const r = rep.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`, sessionId);
    await clickAt(pos.x, pos.y, sessionId);
    await sleep(800);

    const after = await evalJs('window.__pinia._s.get("reader").prefs.replaceEnableDefault', sessionId);
    check(after === !before, `★ 点一次状态翻转（${String(before)} → ${String(after)}）`);

    // ★ 防空转：不能只看界面上的字 ⇒ 回到**服务端**读一次，证明真的落盘了
    const remote = await fetch(APP + '/api/user/prefs');
    const remoteJson = await remote.json();
    const remoteVal = remoteJson?.prefs?.replaceEnableDefault ?? remoteJson?.replaceEnableDefault;
    check(remoteVal === after,
      `★ 防空转：服务端 prefs 已落盘（replaceEnableDefault=${String(remoteVal)}）⇒ 刷新后不会丢`);

    // 再点一次能切回去（不是单向开关）
    await evalJs(`(async () => {
      const btn = document.querySelector('.rd-more-wrap > button');
      if (btn) btn.click();
      await new Promise(x => requestAnimationFrame(() => x()));
      return true;
    })()`, sessionId);
    const pos2 = await evalJs(`(() => {
      const items = Array.from(document.querySelectorAll('.rd-more-item'));
      const rep = items.find(el => /替换净化/.test(el.textContent || ''));
      const r = rep.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`, sessionId);
    await clickAt(pos2.x, pos2.y, sessionId);
    await sleep(800);
    const back = await evalJs('window.__pinia._s.get("reader").prefs.replaceEnableDefault', sessionId);
    check(back === before, `★ 再点一次切回原状态（${String(after)} → ${String(back)}）—— 不是单向开关`);

    // ── 增强项：把「替换净化」**钉到标题栏**后，按钮本身也要能看出开/关 ──
    // 默认是收进「更多」，但用户可以在「按钮显示设置」里把它钉出来；钉出来后若没有状态标识，
    // 就等于「看不出自己点没点过」（与「开、关」都写进菜单状态的理由一致）。
    await evalJs(`(() => {
      const k = 'yuedu.reader.toolbar.pins';
      let v = {};
      try { v = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch { v = {}; }
      v.replace = true;
      localStorage.setItem(k, JSON.stringify(v));
      return true;
    })()`, sessionId);
    await send('Page.navigate', { url: APP + '/?r=' + Date.now() + '#/' }, sessionId);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', sessionId)) break; await sleep(400); }
    await sleep(1000);
    const reopened = await evalJs(OPEN_DEMO_BOOK, sessionId);
    check(reopened?.hasChapter === true, '钉住后重载再进正文成功');
    const pinned = await evalJs(`(() => {
      const b = document.querySelector('[data-tool="replace"]');
      if (!b) return { err: 'no-pinned-btn' };
      return {
        text: (b.textContent || '').trim(),
        on: b.classList.contains('primary'),
        title: b.getAttribute('title') || '',
        state: window.__pinia._s.get('reader').prefs.replaceEnableDefault,
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(pinned));
    check(pinned?.err === undefined, '★ 钉到标题栏后按钮存在（data-tool=replace）');
    check(pinned?.err === undefined && pinned?.on === pinned?.state,
      `★ 钉到标题栏的按钮高亮与实际开关一致（primary=${pinned?.on} / 开关=${pinned?.state}）`);
    check(pinned?.err === undefined && /已开启|已关闭/.test(pinned?.title || ''),
      `★ 按钮悬停提示写明当前状态（「${pinned?.title}」）`);
  } catch (e) {
    console.log('\n  探针自身异常：' + (e instanceof Error ? e.message : String(e)));
    fail += 1;
  } finally {
    try { server.kill(); } catch {}
    try { chrome.kill(); } catch {}
  }
  console.log(`\n—— 结果：${pass} 通过 / ${fail} 失败 ——`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
