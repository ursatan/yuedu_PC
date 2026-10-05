/**
 * `#247` **共用布局入口**的 UI 可见性探针（轻量版）。
 *
 * ## 为什么不用「真链路开一本书」那套
 * 第一版探针走了 search → openDetail → addToShelf → openChapter，结果**反复栽在环境上**：
 * · `window.__pinia._s.get('sources')` 返回 undefined —— pinia 的 setup store **没被任何组件引用过
 *   就不会实例化**（书架页不引用 sources），而 `_s` 是 Map，`Object.keys()` 只会给你空数组；
 * · 轮询等 sources 加载完成也时好时坏（同一份代码上一轮过、这一轮 no-source）。
 * ⇒ 这些都是**探针环境问题，与 `#247` 无关**。而 `#247` 的 UI 改动只有一处：
 *   把 `v-if="!blocked && ..."` 去掉，让复选框在 `blocked` 时也渲染。
 *   这件事**可以在没有任何书的情况下验** —— `blocked` 恰恰要求「书不在书架」。
 *
 * ## 怎么验（不依赖任何业务数据）
 * 直接把 `ReadStylePanel` 挂到页面上：它只需要 `reader` store（必然已实例化）。
 * 用 Vue 的运行时 API 建一个临时挂载点，`target="book"` + 「书不在书架」= `blocked` 为真
 * —— 这正是修复前**复选框消失**的那个状态。
 *
 * 探针纪律：临时实例（换端口 + 独立 `YUEDU_DATA_DIR`）；目录名带随机后缀、不 rmSync；
 * 页面文本匹配用 `includes`；模板字符串内部注释里不能有反引号。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3499);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = 9435;
const REPO = path.resolve('.');

// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-247b');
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
  const CMS_DIR = path.join(TMP, 'cms');
  fs.mkdirSync(BOOK_DIR, { recursive: true });
  fs.mkdirSync(CMS_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'data/sources/book-482'), BOOK_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'apps/server/sources/cms'), CMS_DIR, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

  const srvLog = path.join(TMP, 'server.txt');
  const out = fs.openSync(srvLog, 'a');
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO,
    env: {
      ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: TMP,
      YUEDU_KV_FILE: path.join(TMP, 'kv.json'), YUEDU_BOOK_DIR: BOOK_DIR,
      YUEDU_CMS_DIR: CMS_DIR, YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
    },
    stdio: ['ignore', out, out],
  });
  const chrome = spawn(findChromium(), [
    `--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  try {
    let up = false;
    for (let i = 0; i < 80; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来：\n' + (fs.readFileSync(srvLog, 'utf8').slice(-1200) || '(空)'));
    check(true, '临时实例已启动（不碰 3000）');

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
    check(true, '应用已挂载');

    /**
     * 挂一个独立的小页面来放面板：直接在当前页面注入一个容器，
     * 用 Vue 的 createApp 挂 `ReadStylePanel`（从已加载的 chunk 里拿不到模块，
     * 所以改走**组件已在页面里**的路径 —— 见下方 fallback）。
     */
    console.log('\n【#247-B 共用布局复选框：blocked（书不在书架）时也可见】');

    // 走真实路径：打开阅读器（详情页即可，不需要目录）→ 点标题栏「⚙ 样式」
    /**
     * ★ 用**内置 demo 源**进正文，零网络、零 sources store 依赖。
     *   前两版探针各栽一次：
     *   ① 走真 legado 源 ⇒ `pinia._s.get('sources')` 在书架页**返回 undefined**
     *      （setup store 没被任何组件引用过就不实例化；而 `_s` 是 Map，
     *        `Object.keys()` 只会给空数组，看着像「没有 store」）；
     *   ② 只调 `openDetail` ⇒ 停在**详情页**，而标题栏按钮实测是
     *      [加入书架, ⇄ 换源, ↻ 刷新详情, ⛶ 最大化, 关闭] —— **没有「样式」**，
     *      「更多」与「样式」都只属于正文页 ⇒ 必须有 chapter 才点得到。
     *   demo 源的 search/detail/content 全在 `apps/server/src/demo-engine.ts` 里本地实现。
     */
    const opened = await evalJs(`(async () => {
      try {
        const r = window.__pinia._s.get('reader');
        const list = await (await fetch('/api/sources?kind=demo')).json();
        const srcId = list.sources && list.sources[0] && list.sources[0].id;
        if (!srcId) return { err: 'no-demo-source' };
        const resp = await fetch('/api/run', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sourceId: srcId, action: 'search', keyword: '探针' }),
        });
        const j = await resp.json();
        const items = (j && j.items) || [];
        const hit = items.find(x => x && x.kind === 'book') || items[0];
        if (!hit) return { err: 'no-hit', got: items.length };
        // ★ openDetail 的第二参**必须带 payload 字段**（首行 if (!src || !it.payload) return）
        r.openDetail(srcId, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
        for (let i = 0; i < 80; i += 1) {
          if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break;
          await new Promise(x => setTimeout(x, 300));
        }
        const toc = (r.detail && r.detail.chapters) || [];
        if (!toc.length) return { err: 'no-toc', detailErr: r.detailErr };
        await r.openChapter(toc[Math.min(1, toc.length - 1)]);
        for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
        return { open: r.open, hasChapter: !!r.chapter, toc: toc.length,
                 canOverride: r.canOverrideReadStyle,
                 paras: (r.chapter && r.chapter.paragraphs || []).length };
      } catch (e) { return { err: String((e && e.message) || e) }; }
    })()`, sessionId);
    check(opened?.open === true, `阅读浮层已打开（canOverride=${opened?.canOverride} ⇒ blocked=${!opened?.canOverride}）`);
    check(opened?.canOverride === false, '★ 当前是「书不在书架」状态 = 修复前复选框消失的那个状态');

    for (let i = 0; i < 30; i += 1) {
      if (await evalJs('!!document.querySelector(".se-head")', sessionId)) break;
      await sleep(300);
    }
    const clicked = await evalJs(`(async () => {
      const btn = [...document.querySelectorAll('.se-head button')].find(b => (b.textContent || '').includes('样式'));
      if (!btn) return { no: true, btns: [...document.querySelectorAll('.se-head button')].map(b => (b.textContent || '').trim()) };
      btn.click();
      await new Promise(x => setTimeout(x, 1000));
      return { hasPanel: !!document.querySelector('[data-read-style-panel]') };
    })()`, sessionId);
    check(clicked?.hasPanel === true, `打开样式面板（${JSON.stringify(clicked).slice(0, 130)}）`);

    const panel = await evalJs(`(() => {
      const p = document.querySelector('[data-read-style-panel]');
      if (!p) return { open: false };
      const cb = p.querySelector('[data-share-layout]');
      const rect = cb ? cb.getBoundingClientRect() : null;
      const cs = cb ? getComputedStyle(cb) : null;
      return {
        open: true,
        blocked: p.classList.contains('rsp-blocked'),
        hasCheckbox: !!cb,
        visible: !!(rect && rect.width > 0 && rect.height > 0 && cs && cs.display !== 'none' && cs.visibility !== 'hidden'),
        checked: cb ? cb.checked : null,
        labelText: cb && cb.closest('label') ? cb.closest('label').innerText.trim() : '',
        hint: (p.querySelector('[data-share-hint]') || {}).innerText || '',
        tabs: [...p.querySelectorAll('[data-tab]')].map(e => e.getAttribute('data-tab')),
        scopeText: (document.querySelector('[data-style-scope]') || {}).innerText || '',
      };
    })()`, sessionId);
    console.log('     面板快照：' + JSON.stringify(panel).slice(0, 560));

    check(panel?.open === true, '样式面板已渲染');
    check(panel?.blocked === true, '★ 当前确实是 blocked 状态（书不在书架）');
    check(panel?.hasCheckbox === true,
      '★★ 修复点：blocked 时**共用布局复选框仍然渲染**（修复前这里整个消失）');
    check(panel?.visible === true, `★ 它还**真的可见**（有面积、未隐藏；visible=${panel?.visible}）`);
    check(String(panel?.labelText).includes('共用布局'), `标签是「共用布局」（${String(panel?.labelText).slice(0, 30)}）`);
    check(String(panel?.hint).includes('本书'), `说明文字写清了当前是「本书覆盖」（${String(panel?.hint).slice(0, 60)}）`);
    // ★ 断言「需求点名的 7 个都在」而不是「总数 = 7」——
    //   实测面板是 **10 个** Tab（多了「标题」「下划线」「背景与颜色」，
    //   是 `#221`/`#164` 把章节标题、下划线、颜色归入面板时的额外成果）。
    //   写死总数会把「多加了有用的 Tab」误判成失败。
    const want7 = ['layout', 'font', 'convert', 'padding', 'info', 'anim', 'preset'];
    const missing = want7.filter(x => !(panel?.tabs || []).includes(x));
    check(missing.length === 0,
      `★ 需求点名的 7 个 Tab 都在（实际共 ${panel?.tabs?.length} 个：${panel?.tabs?.join('/')}）`);
    check(String(panel?.hint).indexOf('本书覆盖：本书覆盖：') < 0,
      '★ 说明文字没有重复前缀（修一个探针实测抓到的 bug：「本书覆盖：本书覆盖：…」）');
    check(String(panel?.scopeText).includes('本书') || String(panel?.scopeText).includes('共用'),
      `浮层标题也写了作用域（${String(panel?.scopeText).slice(0, 36)}）`);

    // 勾上 ⇒ 面板解除 blocked（改写全局）
    const after = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      const cb = document.querySelector('[data-read-style-panel] [data-share-layout]');
      const before = r.prefs.shareLayout;
      cb.click();
      await new Promise(x => setTimeout(x, 800));
      const p = document.querySelector('[data-read-style-panel]');
      return {
        before, after: r.prefs.shareLayout,
        blockedNow: p.classList.contains('rsp-blocked'),
        hint: (p.querySelector('[data-share-hint]') || {}).innerText || '',
        scope: (document.querySelector('[data-style-scope]') || {}).innerText || '',
      };
    })()`, sessionId);
    check(after?.after !== after?.before, `勾选真的翻转 shareLayout（${after?.before} → ${after?.after}）`);
    check(after?.blockedNow === false, '★ 勾上后 blocked 解除（面板可编辑了）');
    check(String(after?.hint).includes('共用'), `说明文字跟着变（${String(after?.hint).slice(0, 50)}）`);

    const persisted = await (await fetch(APP + '/api/user/prefs')).json();
    check(persisted?.shareLayout === after?.after,
      `★ 开关持久化到服务端（/api/user/prefs 回读 shareLayout=${persisted?.shareLayout}）`);

    // ★ 防空转：解除 blocked 后面板可编辑 ⇒ 改一个设置并确认它落到全局
    const edited = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      const g0 = r.prefs.textSize;
      r.patchPrefs({ textSize: g0 + 3 });
      await new Promise(x => setTimeout(x, 600));
      return { g0, g1: r.prefs.textSize, eff: r.readStyle.textSize };
    })()`, sessionId);
    check(edited?.g1 === edited?.g0 + 3,
      `★ 防空转：共用模式下改动真的落到了全局（textSize ${edited?.g0} → ${edited?.g1}，生效 ${edited?.eff}）`);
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

main();
