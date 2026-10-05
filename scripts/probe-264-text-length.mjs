/**
 * `#264`（用户 2026-10-04 Add）`{正文字数}` 的真浏览器端到端探针。
 *
 * ## 用户原话与解读
 * 「读界面-更多->样式->信息：可用占位符：增加一个：{正文字数}，并在上方默认模板区域
 *   增加「正文字数」模板，供点击应用」
 * 「如：左侧内容：有：不显示/书名/章节名/时间等默认模板，加在该区域。页眉有：左侧内容/
 *   中侧内容/右侧内容；页脚同；这些区域都应该添加：正文字数」
 * ⇒ 用户说的「默认模板区域」= **「XX侧内容」那个下拉**（选了它就套用该信息位的默认模板）
 *   ⇒ 本条的交付是加一个**新信息位** `READ_TIP.textLength = 12`，
 *   于是页眉/页脚各三处共 6 个下拉都会多出「正文字数」。
 *
 * ## 本探针要证明的四件事（缺一条这条 Add 就等于没做）
 *  A 下拉里**真的出现**了「正文字数」（6 处都有，且追加在末尾）＋ 底部「可用占位符」清单里有它；
 *  B 选中它之后，**页眉那一段真的显示了本章字数**，且数字与「这一章正文有多少字」对得上；
 *  C 自定义模板 `共{正文字数}字` 也能渲染 —— 证明它确实是**占位符**而不只是个下拉项；
 *  D ★ 防空转：改回「不显示」后那段**真的变空**（否则 B 的「显示出来了」可能只是原来就有的东西）。
 *
 * ## 纪律
 * 临时实例 + 独立数据目录（不碰 3000）；`{正文字数}` 是**全局偏好**（信息 Tab 只对全局生效，
 * 与「样式预设」那个共用布局开关无关）⇒ 收尾回读 `/api/user/prefs` 需要**轮询等落盘**。
 *
 * 跑法：node scripts/probe-264-text-length.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3561);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9471);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-264');
let pass = 0, fail = 0;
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
  await sleep(350);
}

/**
 * 点信息位下拉里的第 index 个「文本 === text」的按钮（**真实鼠标**）。
 * ⚠️ 不能用 `el.click()`：这一整块在 `.rsp` 浮层里，合成点击会绕过命中测试
 *   （`#251` 就是这么被骗过去的）。
 */
async function clickTipBtn(text, index = 0) {
  const pos = await evalJs(`(() => {
    const btns = [...document.querySelectorAll('[data-read-style-panel] .rsp-btn')]
      .filter((b) => (b.textContent || '').trim() === ${JSON.stringify(text)});
    const b = btns[${index}];
    if (!b) return { err: 'no-btn', n: btns.length };
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, n: btns.length, disabled: b.disabled, on: (b.className || '').includes('on') };
  })()`);
  if (pos?.err) return pos.err + '(' + pos.n + ')';
  if (pos?.disabled) return 'disabled';
  await clickAt(pos.x, pos.y);
  return pos?.on ? 'already' : 'ok';
}

/** 读页眉 / 页脚三段的**渲染结果** */
const readBar = (zone) => evalJs(`(() => {
  const bar = document.querySelector('[data-tip-zone="' + ${JSON.stringify(zone)} + '"]');
  if (!bar) return { has: false };
  const t = (sel) => { const e = bar.querySelector(sel); return e ? (e.textContent || '') : null; };
  return { has: true, l: t('.rd-tip-l'), m: t('.rd-tip-m'), r: t('.rd-tip-r') };
})()`);

/** 按行的可见 label 文本找输入框，设值并派发 change（模板输入框的提交事件就是 change） */
const setInputByLabel = (label, value) => evalJs(`(() => {
  const row = [...document.querySelectorAll('[data-read-style-panel] .rsp-row')].find((r) => {
    const l = r.querySelector('.rsp-label');
    return l && (l.textContent || '').trim() === ${JSON.stringify(label)};
  });
  if (!row) return 'no-row';
  const el = row.querySelector('input');
  if (!el) return 'no-input';
  el.scrollIntoView({ block: 'center' });
  el.value = ${JSON.stringify(value)};
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return 'ok';
})()`);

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
    return { hasChapter: !!r.chapter, paras: document.querySelectorAll('.rd-content p[data-p]').length };
  } catch (e) { return { err: String((e && e.message) || e) }; }
})()`;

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
    if (!up) throw new Error('实例没起来：\n' + (fs.readFileSync(path.join(TMP, 'server.txt'), 'utf8').slice(-1200) || '(空)'));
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

    const opened = await evalJs(OPEN_DEMO_BOOK);
    check(opened?.hasChapter === true, '打开 demo 源第 2 章进入正文（' + JSON.stringify(opened) + '）');
    if (!opened?.hasChapter) throw new Error('没有正文，后续都无从验证');

    /* ================= 前置：打开「更多 → 样式 → 信息」================= */
    console.log('\n【前置 打开 更多 → 样式 → 信息】');
    const openedPanel = await evalJs(`(async () => {
      const moreBtn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('更多'));
      if (!moreBtn) return 'no-more-btn';
      moreBtn.click();
      await new Promise(x => setTimeout(x, 500));
      const item = document.querySelector('[data-more="style"]');
      if (!item) return 'no-style-item';
      item.click();
      await new Promise(x => setTimeout(x, 700));
      if (!document.querySelector('[data-read-style-panel]')) return 'no-panel';
      const tab = document.querySelector('[data-tab="info"]');
      if (!tab) return 'no-info-tab';
      tab.click();
      await new Promise(x => setTimeout(x, 600));
      return 'ok';
    })()`);
    check(openedPanel === 'ok', '样式面板「信息」Tab 已打开（' + openedPanel + '）');
    if (openedPanel !== 'ok') throw new Error('面板没打开，后面没法验');

    /* ================= A. 下拉里出现「正文字数」================= */
    console.log('\n【A 信息位下拉：6 处都有「正文字数」，且追加在末尾】');
    const a = await evalJs(`(() => {
      const panel = document.querySelector('[data-read-style-panel]');
      const btnsAll = [...panel.querySelectorAll('.rsp-btn')];
      const mine = btnsAll.filter((b) => (b.textContent || '').trim() === '正文字数');
      // 每组下拉（.rsp-btns）里它的位置 —— 必须是最后一个
      const groups = [...panel.querySelectorAll('.rsp-btns')].filter((g) =>
        [...g.querySelectorAll('.rsp-btn')].some((b) => (b.textContent || '').trim() === '正文字数'));
      const isLast = groups.map((g) => {
        const bs = [...g.querySelectorAll('.rsp-btn')];
        return (bs[bs.length - 1].textContent || '').trim() === '正文字数';
      });
      const ph = panel.querySelector('.rsp-ph');
      return {
        count: mine.length,
        groupCount: groups.length,
        allLast: isLast.length > 0 && isLast.every(Boolean),
        phText: ph ? (ph.innerText || '') : '(没有 .rsp-ph)',
      };
    })()`);
    check(a?.count === 6, '★ 「正文字数」在下拉里出现 **6** 次（页眉左/中/右 + 页脚左/中/右；实得 ' + a?.count + '）');
    check(a?.groupCount === 6, '★ 有 **6** 个下拉含它（实得 ' + a?.groupCount + '）');
    check(a?.allLast === true, '★ 它是每个下拉的**最后一项**（追加在末尾、不插队）');
    check(String(a?.phText).includes('{正文字数}'), '★ 底部「可用占位符」清单里有 {正文字数}（' + String(a?.phText).slice(0, 120) + '）');

    /* ================= B. 选它 ⇒ 页眉真的显示本章字数 ================= */
    console.log('\n【B 选中「正文字数」⇒ 页眉那一段显示本章字数】');
    const startBar = await readBar('header');
    check(startBar?.has === true && !!startBar?.l, '起点：页眉存在且左段有内容（' + JSON.stringify(startBar) + '）');

    /**
     * ★ 期望字数走**另一条路径**算：直接读 DOM 里**渲染出来的正文段落**的 textContent
     *   （实现读的是 store 的 `displayParagraphs`）。
     *   两条口径各自独立 ⇒ 若实现在计数上写错了（比如漏了段落、或含了标题），
     *   这里会红，而不是「跟着一起错」。
     */
    const domLen = await evalJs(`(() => {
      const ps = [...document.querySelectorAll('.rd-content p[data-p]')];
      const store = (window.__pinia._s.get('reader').displayParagraphs || []);
      const norm = (s) => (s || '').replace(/\\s+/gu, '').length;
      return {
        domParas: ps.length,
        storeParas: store.length,
        domLen: ps.reduce((n, p) => n + norm(p.textContent), 0),
        storeLen: store.reduce((n, p) => n + norm(p), 0),
      };
    })()`);
    check(domLen?.domParas === domLen?.storeParas, '正文段落数：DOM / store 一致（' + domLen?.domParas + ' / ' + domLen?.storeParas + '）');
    check(domLen?.domLen === domLen?.storeLen, '★ 两条口径算出的字数一致（' + domLen?.domLen + ' / ' + domLen?.storeLen + '）');
    const expectLen = String(domLen?.domLen);

    const clicked = await clickTipBtn('正文字数', 0);
    check(clicked === 'ok', '真实鼠标点第一组（页眉左侧内容）的「正文字数」（' + clicked + '）');
    await sleep(700);
    const bBar = await readBar('header');
    // ★ `#265`（用户 2026-10-04）：默认模板带「正文字数：」前缀 —— 光一个裸数字看不出是什么
    check(bBar?.l === '正文字数：' + expectLen,
      '★★ 页眉左段 = 「正文字数：」+ 本章字数（期望 正文字数：' + expectLen + '，实得 ' + JSON.stringify(bBar?.l) + '）');
    // ★ 防空转：必须与「起点那段文本」不同 —— 否则「显示出来了」可能只是原来就有的
    check(bBar?.l !== startBar?.l, '★ 防空转：页眉左段**确实换掉了**（原来 ' + JSON.stringify(startBar?.l) + '）');
    check(/^正文字数：\d+$/.test(String(bBar?.l || '')), '★ 形如「正文字数：1234」（不是模板原文、不是空串、前缀不能少）');

    const prefs1 = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/user/prefs')).json();
      return j?.tipHeaderLeft === 12 ? j : null;
    }, 9000);
    check(!!prefs1, '★ 服务端已落盘 tipHeaderLeft = 12（轮询等写盘，别睡固定时长就读）');
    check(Number(domLen?.domLen) > 0, '★ 防空转的根：这一章的字数 > 0（' + domLen?.domLen + '）—— 否则「等于 0」这种断言毫无意义');

    /* ================= C. 自定义模板里的 {正文字数} ================= */
    console.log('\n【C 手写模板 共{正文字数}字 ⇒ 也能渲染（证明它是占位符）】');
    const setTpl = await setInputByLabel('左侧模板', '共{正文字数}字');
    check(setTpl === 'ok', '把「左侧模板」设为 共{正文字数}字（' + setTpl + '）');
    await sleep(700);
    const cBar = await readBar('header');
    check(cBar?.l === '共' + expectLen + '字',
      '★★ 页眉左段 = 共' + expectLen + '字（实得 ' + JSON.stringify(cBar?.l) + '）');
    const prefs2 = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/user/prefs')).json();
      return j?.tipHeaderLeftTemplate === '共{正文字数}字' ? j : null;
    }, 9000);
    check(!!prefs2, '★ 服务端已落盘 tipHeaderLeftTemplate');

    /* ================= D. 防空转收尾：改回「不显示」 ================= */
    console.log('\n【D 收尾：改回「不显示」+ 清空模板 ⇒ 页眉左段变空】');
    const d1 = await clickTipBtn('不显示', 0);
    check(d1 === 'ok' || d1 === 'already', '点第一组（页眉左侧内容）的「不显示」（' + d1 + '）');
    const d2 = await setInputByLabel('左侧模板', '');
    check(d2 === 'ok', '清空「左侧模板」（' + d2 + '）');
    await sleep(700);
    const dBar = await readBar('header');
    check(dBar?.l === '', '★★ 防空转：页眉左段变空（实得 ' + JSON.stringify(dBar?.l) + '）—— 证明前面看到的字数确实由这两项控制');
    check(dBar?.has === true, '页眉整条还在（右段是章节名，没被一起关掉）');
    const prefs3 = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/user/prefs')).json();
      return (j?.tipHeaderLeft === 0 && (j?.tipHeaderLeftTemplate ?? '') === '') ? j : null;
    }, 9000);
    check(!!prefs3, '★ 服务端已落盘：tipHeaderLeft = 0 且模板清空');

    /* ================= E. 页脚同样有 ================= */
    console.log('\n【E 页脚那三处下拉同样有「正文字数」】');
    const e1 = await clickTipBtn('正文字数', 3); // 第 4 组 = 页脚左侧内容
    check(e1 === 'ok', '点第四组（页脚左侧内容）的「正文字数」（' + e1 + '）');
    await sleep(700);
    const eBar = await readBar('footer');
    // ★ `#265`：默认模板带前缀 ⇒ 页脚与页眉同形（「正文字数：819」）
    check(eBar?.l === '正文字数：' + expectLen,
      '★ 页脚左段 = 「正文字数：」+ ' + expectLen + '（实得 ' + JSON.stringify(eBar?.l) + '）');
  } finally {
    try { chrome.kill(); } catch {}
    try { server.kill(); } catch {}
    await sleep(700);
    console.log('\n===== 结果：通过 ' + pass + ' / 失败 ' + fail + ' =====');
    console.log('(临时实例已关闭；TMP=' + TMP + ')');
  }
  process.exitCode = fail > 0 ? 1 : 0;
}

main().catch((e) => { console.error('FAILED:', e.message); process.exitCode = 1; });
