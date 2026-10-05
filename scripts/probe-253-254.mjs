/**
 * `#253` + `#254` + `#255` + `#260` 探针（真浏览器 + **真实鼠标事件**，不是 `el.click()`）。
 *
 * ## `#253` 净化设置页
 * A. 【全选】是**复选框**：第一次点全选、再点取消全部选中（用户原话）；半选态 `indeterminate` 生效。
 * B. 选中多条后【反选】【清空选择】**仍然可见**（旧版一选中就把这俩藏起来了 —— 正是用户报的现象），
 *    且批量操作按钮此时展开。
 * ★ 防空转：先证明「确实选中了 N 条」（否则「按钮在」没意义），再证明「再点一次全变未选」。
 *
 * ## `#254` → `#260` 阅读界面「更多」里的替换净化开关（**`#260` 起改为本书级**）
 * C. 菜单里有「替换净化」且显示当前状态（开/关）+ **作用域**（跟随全局 / 本书）；
 * ★ 防空转①：翻转后**全局默认 `replaceEnableDefault` 没被动过** —— 证明它真是**本书级**，
 *   而不是 `#254` 那版写全局的实现（那条断言是本轮最要紧的一条）；
 * ★ 防空转②：本书覆盖真的落库（`GET /api/user/books` 的 `readConfig.useReplaceRule`，**轮询**等防抖）。
 *
 * ## `#260` 起效替换 + 三处共用编辑对话框
 * D. 起效替换列表：用**真实正文**造一条必然命中的规则 ⇒ 它进入 `effectiveReplaceIds` ⇒
 *    列表里出现；点条目开**共用**编辑对话框（含全部字段）；点 ✕ ⇒ 服务端该规则被停用 + 该行消失。
 * E. 选区工具条「替换」⇒ 打开**同一个**对话框（不是原来那个只有 4 个字段的简化弹窗）。
 * F. 设置 → 净化：点「编辑」⇒ 弹对话框，且**旧的就地展开编辑区（`.rr-edit`）已不存在**。
 *
 * ## `#255` 选区工具条一级 / 二级（用户 2026-10-04 第 2 项）
 * G. 一级**恰好**是 复制/书签/字典/高亮/笔记/更多（顺序也钉住）；
 *    ★ 防空转①：全选/替换/搜全书/本地字典**已不在**一级（只证明「一级有六枚」证明不了它们搬走了）；
 *    ★ 防空转②：二级下拉**默认收起**；
 *    H. 点「更多」（**真实鼠标**）⇒ 二级 = 全选/替换/搜全书/本地字典；下拉四边都在视口内，
 *    且**不盖住刚选中的文字**（方向跟随菜单本体 —— 菜单在上则下拉向上，在下则向下）。
 *
 * 纪律：临时实例 + 独立数据目录（不碰 3000）；模板字符串内部注释不能有反引号；
 * 原生 `confirm()` 必须自动确认（否则 CDP 下弹窗挂住、`Runtime.evaluate` 永不返回）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3501);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = 9443;
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-253');
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK  ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 轮询直到 `fn()` 返回真值（或超时）。
 * ★ 为什么需要：书架写服务端走的是 `pushDiff`（**防抖**），刚点完立刻读服务端会读到旧值 ——
 *   那样的失败是**探针自己的时序问题**，不是被测代码的问题（会浪费一整轮去查错方向）。
 */
async function waitFor(fn, ms = 8000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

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
 * 打开「更多」菜单并**真实点击**其中某一项（按文案正则匹配）。
 * 用真实鼠标而不是 `el.click()`：菜单可能被别的层盖住（`#251` 那个 bug 就是这么发现的）。
 */
async function clickMoreItem(labelRe, sessionId) {
  await evalJs(`(async () => {
    const btn = document.querySelector('.rd-more-wrap > button');
    if (btn && !document.querySelector('.rd-more')) btn.click();
    await new Promise(x => requestAnimationFrame(() => x()));
    return !!document.querySelector('.rd-more');
  })()`, sessionId);
  const pos = await evalJs(`(() => {
    const re = new RegExp(${JSON.stringify(labelRe)});
    const it = Array.from(document.querySelectorAll('.rd-more-item')).find(el => re.test(el.textContent || ''));
    if (!it) return null;
    const r = it.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`, sessionId);
  if (!pos) return false;
  await clickAt(pos.x, pos.y, sessionId);
  await sleep(800);
  return true;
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
      } else if (m.method === 'Page.javascriptDialogOpening') {
        /**
         * ★ 必须**自动确认**原生 `confirm()`：CDP 下没有处理器时对话框会**一直挂着**
         *   ⇒ `Runtime.evaluate` 永不返回 ⇒ 探针卡死（「关闭起效」那步就用了 `confirm`）。
         */
        send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {});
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

    /* ============ #254 → #260 更多菜单：替换净化（**本书级**开关） ============ */
    console.log('\n【#254 → #260 更多菜单：替换净化（本书级开关）】');
    const openedBook = await evalJs(OPEN_DEMO_BOOK, sessionId);
    check(openedBook?.hasChapter === true, 'demo 源进正文成功（替换开关只在正文页）');

    /** 点之前：**全局默认**（#260 起不该被这个开关改动）与**本书生效值** */
    const prefsBefore = await evalJs('window.__pinia._s.get("reader").prefs.replaceEnableDefault', sessionId);
    const effBefore = await evalJs('window.__pinia._s.get("reader").replaceEnabled', sessionId);
    const titleNow = await evalJs('(window.__pinia._s.get("reader").detail || {}).title || ""', sessionId);

    const menuOpen = await evalJs(`(async () => {
      const btn = document.querySelector('.rd-more-wrap > button');
      if (!btn) return { err: 'no-btn' };
      btn.click();
      await new Promise(x => requestAnimationFrame(() => x()));
      const items = Array.from(document.querySelectorAll('.rd-more-item'));
      const rep = items.find(el => /替换净化/.test(el.textContent || ''));
      const st = rep ? rep.querySelector('[data-replace-state]') : null;
      return {
        count: items.length,
        hasReplace: !!rep,
        hasEffective: items.some(el => /起效替换/.test(el.textContent || '')),
        state: st ? (st.textContent || '').trim() : null,
        attr: st ? st.getAttribute('data-replace-state') : null,
        scope: st ? st.getAttribute('data-replace-scope') : null,
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(menuOpen));
    check(menuOpen?.hasReplace === true, '★ 「更多」菜单里出现了「替换净化」');
    check(menuOpen?.hasEffective === true, '★ 「更多」菜单里出现了「起效替换」（#260 新增入口）');
    check(menuOpen?.attr === 'on' || menuOpen?.attr === 'off', `★ 菜单里显示了当前状态（${menuOpen?.state}）`);
    check(menuOpen?.scope === 'global' || menuOpen?.scope === 'book',
      `★ 状态明确标注作用域（data-replace-scope=${menuOpen?.scope}）`);

    await clickMoreItem('替换净化', sessionId);

    const effAfter = await evalJs('window.__pinia._s.get("reader").replaceEnabled', sessionId);
    check(effAfter === !effBefore, `★ 点一次生效值翻转（${String(effBefore)} → ${String(effAfter)}）`);

    // ★ 防空转①：**全局默认不得被改** —— 证明它真是「本书级」，不是 #254 那个写全局的实现
    const prefsRemote = await (await fetch(APP + '/api/user/prefs')).json();
    const remoteGlobal = prefsRemote?.prefs?.replaceEnableDefault ?? prefsRemote?.replaceEnableDefault;
    check(remoteGlobal === prefsBefore,
      `★ 防空转：全局默认没被动过（replaceEnableDefault 仍是 ${String(remoteGlobal)}）⇒ 确实是本书级`);

    // ★ 防空转②：本书覆盖**真的落库**（服务端 books 表的 readConfig.useReplaceRule）
    // ⚠️ 书架写服务端走防抖 `pushDiff` ⇒ 必须**轮询**（立刻读会读到旧值，那是探针自己的时序问题）
    const booksRow = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/user/books')).json();
      const list = j?.books ?? j ?? [];
      const found = (Array.isArray(list) ? list : []).find((b) => b && b.name === titleNow);
      return found && found.readConfig?.useReplaceRule === effAfter ? found : null;
    });
    check(booksRow?.readConfig?.useReplaceRule === effAfter,
      `★ 防空转：本书覆盖已落库（readConfig.useReplaceRule=${String(booksRow?.readConfig?.useReplaceRule)}，应为 ${String(effAfter)}）`);

    // 再点一次能切回去（不是单向开关）
    await clickMoreItem('替换净化', sessionId);
    const effBack = await evalJs('window.__pinia._s.get("reader").replaceEnabled', sessionId);
    check(effBack === effBefore, `★ 再点一次切回原状态（${String(effAfter)} → ${String(effBack)}）—— 不是单向开关`);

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
        state: window.__pinia._s.get('reader').replaceEnabled,
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(pinned));
    check(pinned?.err === undefined, '★ 钉到标题栏后按钮存在（data-tool=replace）');
    check(pinned?.err === undefined && pinned?.on === pinned?.state,
      `★ 钉到标题栏的按钮高亮与实际开关一致（primary=${pinned?.on} / 开关=${pinned?.state}）`);
    check(pinned?.err === undefined && /已开启|已关闭/.test(pinned?.title || ''),
      `★ 按钮悬停提示写明当前状态（「${pinned?.title}」）`);
    check(pinned?.err === undefined && /本书/.test(pinned?.title || ''),
      `★ 悬停提示写明这是**本书级**开关（「${pinned?.title}」）—— 否则用户会以为改了全局`);

    /* ============ #260 起效替换列表（对齐上游 EffectiveReplacesDialog） ============ */
    console.log('\n【#260 起效替换：本书起效的规则列表】');
    // ① 用**真实正文**造一条必然命中的规则（不能凭猜：demo 源的内容我们不知道）
    const pat = await evalJs(`(() => {
      const r = window.__pinia._s.get('reader');
      const ps = r.displayParagraphs || (r.chapter && r.chapter.paragraphs) || [];
      for (const p of ps) {
        const t = String(p || '').trim();
        if (t.length >= 4) return t.slice(0, 2);
      }
      return '';
    })()`, sessionId);
    check(typeof pat === 'string' && pat.length >= 2, `★ 从真实正文取到 2 字样本「${pat}」`);

    const RID = 95001;
    const putRes = await fetch(APP + '/api/user/replace-rules', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: RID, name: '探针起效规则', group: null, pattern: pat, replacement: '【探针】',
        scope: null, scopeTitle: false, scopeSource: false, scopeContent: true, excludeScope: null,
        isEnabled: true, isRegex: false, timeoutMillisecond: 3000, order: 500,
      }),
    });
    check(putRes.ok, '已铺一条必然命中的规则（服务端）');
    // ★ 防空转：回读服务端（`res.ok` 不等于真存进去）
    const rulesBack = await (await fetch(APP + '/api/user/replace-rules')).json();
    check(!!((rulesBack?.rules ?? []).find((x) => x.id === RID)), '★ 防空转：服务端回读确认规则已存');

    // ② 让**页面里的 store** 拿到它（否则「起效」列表天然是空的，后面全在空转）
    const storeSync = await evalJs(`(async () => {
      const s = window.__pinia._s.get('replaceRules');
      if (!s) return { err: 'no-store' };
      if (typeof s.hydrate === 'function') await s.hydrate();
      return { count: s.rules.length, has: s.rules.some(x => x.id === ${RID}) };
    })()`, sessionId);
    check(storeSync?.has === true,
      `★ 脚手架自检：页面 store 已对齐到该规则（共 ${storeSync?.count} 条）—— 否则后面在「0 条」上虚假通过`);

    // ③ 重跑本章 ⇒ 「起效」列表应有它
    // ⚠️ 成员判断**必须在页面内做**：`effectiveReplaceIds` 是 Vue 的 reactive 数组（Proxy），
    //    经 CDP `returnByValue` 序列化回来会变成 `{"0":95001}`（不是数组）——
    //    拿回来的形状去 `Array.isArray` / `.includes` 会**误判**（第一版就这么红的）。
    const effIds = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      r.reloadCurrentChapter();
      for (let i = 0; i < 60 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 200));
      await new Promise(x => setTimeout(x, 400));
      return {
        has: Array.from(r.effectiveReplaceIds || []).includes(${RID}),
        count: (r.effectiveReplaceIds || []).length,
        first: (r.displayParagraphs || [])[0] || '',
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(effIds).slice(0, 200));
    check(effIds?.has === true,
      `★ 重跑本章后该规则进入「起效」集合（共 ${effIds?.count} 条起效）`);
    check(typeof effIds?.first === 'string' && effIds.first.includes('【探针】'),
      `★ 防空转：正文里真的出现了替换结果（首段含【探针】）—— 不是「记录说生效了、正文却没变」`);

    // ④ 打开「起效替换」列表（走「更多」菜单的真实鼠标）
    await clickMoreItem('起效替换', sessionId);
    const effDlg = await evalJs(`(() => {
      const dlg = document.querySelector('[data-eff-dlg]');
      const rowEl = document.querySelector('[data-eff-row="${RID}"]');
      return {
        hasDlg: !!dlg,
        hasRow: !!rowEl,
        name: rowEl ? (rowEl.querySelector('[data-eff-name]')?.textContent || '').trim() : null,
        rowCount: document.querySelectorAll('[data-eff-row]').length,
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(effDlg));
    check(effDlg?.hasDlg === true, '★ 「起效替换」弹出了列表');
    check(effDlg?.hasRow === true, `★ 列表里有那条真正起效的规则（${effDlg?.name}）`);

    // ⑤ 点条目 ⇒ 打开**共用**的编辑对话框（第三处接入），且 pattern 已预填
    await evalJs(`(() => {
      const el = document.querySelector('[data-eff-row="${RID}"]');
      if (el) el.click();
      return true;
    })()`, sessionId);
    await sleep(500);
    const fromEff = await evalJs(`(() => {
      const d = document.querySelector('[data-rr-dlg]');
      const p = document.querySelector('[data-rr-dlg-pattern]');
      const hasAll = ['name', 'group', 'pattern', 'replacement', 'scope', 'exclude', 'regex', 'enabled', 'timeout']
        .every((k) => !!document.querySelector('[data-rr-dlg-' + k + ']'));
      return { hasDlg: !!d, pattern: p ? p.value : null, hasAll };
    })()`, sessionId);
    check(fromEff?.hasDlg === true, '★ 点起效列表里的条目 ⇒ 打开**共用**编辑对话框');
    check(fromEff?.hasAll === true, '★ 共用对话框含**全部字段**（名称/分组/查找/替换/范围/排除/正则/启用/超时）');
    check(fromEff?.pattern === pat, `★ pattern 已预填被点的那条规则（${fromEff?.pattern}）`);
    await evalJs(`(() => { document.querySelector('[data-rr-dlg-cancel]')?.click(); return true; })()`, sessionId);
    await sleep(400);

    // ⑥ 点 ✕ 关闭起效 ⇒ 该规则被**停用**并落库（上游语义：停用那条全局规则）
    await evalJs(`(() => { document.querySelector('[data-eff-off="${RID}"]')?.click(); return true; })()`, sessionId);
    await sleep(900); // confirm() 是原生对话框，headless 下默认确认
    const afterOff = await (await fetch(APP + '/api/user/replace-rules')).json();
    const offRule = (afterOff?.rules ?? []).find((x) => x.id === RID);
    check(offRule?.isEnabled === false,
      `★ 点「关闭起效」⇒ 该规则在服务端被停用（isEnabled=${String(offRule?.isEnabled)}）`);
    const effRowGone = await evalJs(`!document.querySelector('[data-eff-row="${RID}"]')`, sessionId);
    check(effRowGone === true, '★ 关闭起效后该行从列表消失（不是留在那里但暗着）');
    await evalJs(`(() => { document.querySelector('[data-eff-close-btn]')?.click(); return true; })()`, sessionId);
    await sleep(400);

    /* ============ #255 选区工具条一级 / 二级 + #260 选区「替换」 ============ */
    console.log('\n【#255 / #260 选中文字 → 工具条（一级 / 二级）】');
    const selMenu = await evalJs(`(() => {
      const content = document.querySelector('.rd-content');
      if (!content) return { err: 'no-content' };
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      let node = null;
      while (walker.nextNode()) {
        const t = walker.currentNode.nodeValue || '';
        if (t.trim().length >= 4) { node = walker.currentNode; break; }
      }
      if (!node) return { err: 'no-text' };
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, Math.min(3, node.nodeValue.length));
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      // 菜单在 **mouseup** 后才弹（拖选过程中不弹）⇒ 必须真的派发一次
      node.parentElement.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return { text: sel.toString() };
    })()`, sessionId);
    await sleep(500);
    // 一级 = **直接子级** 的 button（二级下拉在 span 里，不会被这里算进来）
    const menuState = await evalJs(`(() => {
      const m = document.querySelector('.rd-selmenu');
      if (!m) return { has: false };
      const direct = (el) => Array.from(el.querySelectorAll(':scope > button')).map(b => (b.textContent || '').trim());
      return {
        has: true,
        primary: direct(m),
        subOpen: !!document.querySelector('[data-sel-more-menu]'),
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(menuState).slice(0, 300));
    check(menuState?.has === true, `★ 选中正文后工具条弹出（选中「${selMenu?.text}」）`);
    // ★★ `#255` 一级只留六枚（用户 2026-10-04 原话）—— 顺序也一起钉住
    const WANT_PRIMARY = ['复制', '书签', '字典', '高亮', '笔记', '更多 ▾'];
    check(JSON.stringify(menuState?.primary) === JSON.stringify(WANT_PRIMARY),
      `★ 一级恰好是 ${JSON.stringify(WANT_PRIMARY)}（实得 ${JSON.stringify(menuState?.primary)}）`);
    // 防空转：那几个必须**已经搬走**（只证明「一级有六枚」不足以证明「它们没留在一级」）
    const leaked = ['全选', '替换', '搜全书', '本地字典'].filter((t) => (menuState?.primary || []).includes(t));
    check(leaked.length === 0, `★ 防空转：${JSON.stringify(leaked)} 已不在平铺的一级里`);
    // 防空转：二级**默认收起**（一打开就挂着下拉 = 没做到「收进更多」）
    check(menuState?.subOpen === false, '★ 防空转：二级下拉默认是收起的');

    /* --- 点「更多」⇒ 二级下拉（**真实鼠标**：下拉有可能被别的东西盖住，或方向算错跑到视口外） --- */
    const morePos = await evalJs(`(() => {
      const b = document.querySelector('[data-sel-more]');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`, sessionId);
    check(!!morePos, '「更多」按钮存在（data-sel-more）');
    if (morePos) await clickAt(morePos.x, morePos.y, sessionId);
    await sleep(400);
    /**
     * ★ 几何断言（不只是「DOM 里有」）。三件事，**都要量**：
     *   ① 四边都在视口内（**硬要求** —— 第一版写死「菜单在上 ⇒ 下拉也向上」就在这里翻车，
     *      下拉顶边实测 **-15px**：菜单自身「在上/在下」用的是估计值 46px，于是
     *      `selTop ∈ [46, ~160]` 这一带里菜单在上、可上方只够放菜单、放不下下拉）；
     *   ② 朝向**优先背离选区**（不盖住刚选中的字）；
     *   ③ 真朝了选区那一侧时，**必须是因为背离方向放不下**（否则就是「没量就翻」）。
     */
    const subGeom = await evalJs(`(() => {
      const box = document.querySelector('[data-sel-more-menu]');
      const sel = window.getSelection();
      const menu = document.querySelector('.rd-selmenu');
      if (!box) return { has: false };
      const b = box.getBoundingClientRect();
      const s = (sel && sel.rangeCount) ? sel.getRangeAt(0).getBoundingClientRect() : null;
      const m = menu ? menu.getBoundingClientRect() : null;
      return {
        has: true,
        items: Array.from(box.querySelectorAll('button')).map(x => (x.textContent || '').trim()),
        dir: box.getAttribute('data-sel-more-dir'),
        box: { t: Math.round(b.top), b: Math.round(b.bottom), h: Math.round(b.height), l: Math.round(b.left), r: Math.round(b.right) },
        menu: m ? { t: Math.round(m.top), b: Math.round(m.bottom) } : null,
        selTop: s ? Math.round(s.top) : null,
        selBottom: s ? Math.round(s.bottom) : null,
        menuBelow: menu ? menu.classList.contains('below') : null,
        vh: window.innerHeight,
        inView: b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight,
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(subGeom));
    const WANT_SUB = ['全选', '替换', '搜全书', '本地字典'];
    check(JSON.stringify(subGeom?.items) === JSON.stringify(WANT_SUB),
      `★ 二级（更多）= ${JSON.stringify(WANT_SUB)}（实得 ${JSON.stringify(subGeom?.items)}）`);
    check(subGeom?.inView === true, `★ 二级下拉四边都在视口内（盒 ${JSON.stringify(subGeom?.box)}）`);
    // ② 背离选区（菜单在上 ⇒ 下拉朝上；菜单在下 ⇒ 下拉朝下）；③ 若没背离，则背离方向确实放不下
    const away = (subGeom?.menuBelow === false && subGeom?.dir === 'up')
      || (subGeom?.menuBelow === true && subGeom?.dir === 'down');
    const justified = subGeom?.menuBelow === false
      // 「菜单在选区上方」却没朝上 ⇒ 上方确实放不下：菜单顶边 - 6 - 下拉高 < 8
      ? (subGeom?.menu?.t - 6 - subGeom?.box?.h < 8)
      // 「菜单在选区下方」却没朝下 ⇒ 下方确实放不下
      : (subGeom?.menu?.b + 6 + subGeom?.box?.h > subGeom?.vh - 8);
    // ★ 防空转：允许「翻转」，但**必须翻转有据**（否则就是"没量就翻"，等于没做这一步）
    check(away === true || justified === true,
      `★ 下拉朝向合理（dir=${subGeom?.dir} / menuBelow=${subGeom?.menuBelow} / 背离选区=${away} / 翻转有据=${justified}）`);
    // 朝背离方向 ⇒ 不盖住选区（这条只在 away 成立时要求，理由同上）
    if (away) {
      const clear = subGeom?.menuBelow === false
        ? (subGeom?.box?.b <= subGeom?.selTop)
        : (subGeom?.box?.t >= subGeom?.selBottom);
      check(clear === true,
        `★ 下拉不盖住刚选中的文字（下拉 ${subGeom?.box?.t}~${subGeom?.box?.b} · 选区 ${subGeom?.selTop}~${subGeom?.selBottom}）`);
    }

    /* --- 点二级里的「替换」⇒ 共用对话框（`#260`） --- */
    const repPos = await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('[data-sel-more-menu] button'))
        .find(x => (x.textContent || '').trim() === '替换');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`, sessionId);
    check(!!repPos, '二级里有「替换」');
    if (repPos) await clickAt(repPos.x, repPos.y, sessionId);
    await sleep(500);
    const fromSel = await evalJs(`(() => {
      const d = document.querySelector('[data-rr-dlg]');
      const p = document.querySelector('[data-rr-dlg-pattern]');
      const s = document.querySelector('[data-rr-dlg-scope]');
      return { hasDlg: !!d, pattern: p ? p.value : null, scope: s ? s.value : null };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(fromSel));
    check(fromSel?.hasDlg === true, '★ 选区「替换」⇒ 打开**同一个**共用对话框（不是简化弹窗）');
    check(!!fromSel?.pattern && fromSel.pattern.length >= 2, `★ pattern 预填选中文字（${fromSel?.pattern}）`);
    check(!!fromSel?.scope, `★ 作用范围预填书名（${fromSel?.scope}）`);
    await evalJs(`(() => {
      const d = document.querySelector('[data-rr-dlg]');
      const c = d && d.querySelector('.rr-dlg-head button');
      if (c) c.click();
      return true;
    })()`, sessionId);
    await sleep(400);

    /* ============ #260 设置页「编辑」⇒ 对话框（不再是列表下方就地展开） ============ */
    console.log('\n【#260 设置 → 净化：点「编辑」弹对话框】');
    await evalJs(`(async () => {
      location.hash = '#/settings';
      await new Promise(x => setTimeout(x, 1500));
      const btn = Array.from(document.querySelectorAll('.settings-nav-item'))
        .find(e => (e.textContent || '').trim() === '净化');
      if (btn) btn.click();
      await new Promise(x => setTimeout(x, 900));
      return true;
    })()`, sessionId);
    const panelReady = await evalJs(`!!document.querySelector('.rr-panel')`, sessionId);
    check(panelReady === true, '净化面板已打开');
    await evalJs(`(() => {
      const b = document.querySelector('[data-rr-edit]');
      if (b) b.click();
      return true;
    })()`, sessionId);
    await sleep(500);
    const fromSettings = await evalJs(`(() => ({
      hasDlg: !!document.querySelector('[data-rr-dlg]'),
      hasInline: !!document.querySelector('.rr-edit'),
    }))()`, sessionId);
    check(fromSettings?.hasDlg === true, '★ 设置页点「编辑」⇒ 弹出共用对话框');
    check(fromSettings?.hasInline === false, '★ 旧的「列表下方就地展开编辑区」已移除（.rr-edit 不存在）');
    await evalJs(`(() => { document.querySelector('[data-rr-dlg-cancel]')?.click(); return true; })()`, sessionId);
    await sleep(300);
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
