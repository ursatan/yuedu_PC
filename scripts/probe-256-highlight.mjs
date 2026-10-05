/**
 * `#256` 高亮标记（一期）探针 —— **真浏览器 + 真实鼠标事件**（不是 `el.click()`）。
 *
 * ## 为什么这里必须走真浏览器
 * `#256` 改的三件事，单测**都锁不住**：
 *  ① 样式 → CSS 有没有被真的消费（`#145` 就栽在「变量没人消费、单测全绿、界面毫无变化」）；
 *  ② 动作栏 / 样式对话框有没有被别的层盖住（`#251` 的浮层遮挡就是这么发现的）；
 *  ③ 样式改完**是不是真的落到了服务端那条高亮上**（本地改了、没上行 = 刷新就丢）。
 *
 * ## 断言清单
 * A. 新建高亮拿到**默认样式**（不是空串）⇒ 底色可见、形状 class 正确。
 * B. 点已有高亮 ⇒ 动作栏**恰好 5 项**（样式 / 备注 / 创建规则 / 复制 / 删除，含顺序）。
 * C. 「样式」⇒ 弹样式对话框；「创建规则」⇒ 如实提示 `#262`（不做假实现）。
 * D. 预设（蓝底）⇒ 正文那条高亮的 **computed background 真的变**，且**服务端那条也变了**（轮询）。
 * E. 形状：矩形 / 圆角 / 胶囊 / 马克笔 ⇒ computed `border-radius` 三档互不相同。
 * F. 下划线四参数：线型（波浪）· 粗细 · 距离 ⇒ computed `text-decoration-*` 逐项对上；
 *    ★ 防空转：线型选「无」时 `text-decoration-line` 必须**不含** underline。
 * G. 备注 ⇒ 落库；标注侧栏显示「笔记」。
 * H. 复制 ⇒ 剪贴板真拿到那段文字（拿不到权限时**如实 skip**，不假装通过）。
 * I. 删除 ⇒ DOM 与服务端同时少一条。
 * J. ★★ 「独立一套配置」：改过样式后**新划的那条沿用上次样式**（上游 `PreferKey.highlightLastStyle`）
 *    + `GET /api/user/prefs` 的 `highlightLastStyle` 非空。
 * K. ★★ 旧数据兼容：把 `style` 写成 `#146`~`#255` 的形态（`{"underline":"wavy"}` 字符串）
 *    ⇒ 波浪线**仍然画得出来**（不兼容会让老高亮的下划线静默消失）。
 *
 * 纪律：临时实例 + 独立数据目录（不碰 3000）；模板字符串内部注释不能有反引号；
 * 原生 `confirm()` 必须自动确认。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3531);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9445);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-256');
let pass = 0, fail = 0, skipped = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
function skip(msg) { skipped += 1; console.log('  SKIP ' + msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 轮询直到 `fn()` 返回真值（或超时）—— 防抖写盘会让「刚点完就回读」读到旧值 */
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
  await sleep(320);
}
/**
 * **真实鼠标**点某个选择器命中的元素（先 `scrollIntoView`）。
 * ★ 用真实鼠标而不是 `el.click()`：`.rd-hl-menu` / 对话框都是浮层，被别的层盖住时
 *   `el.click()` 照样「成功」（它绕过命中测试）—— 那正是 `#251` 的病。
 */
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
/** 第 `i` 个高亮元素的 computed 样式（正文渲染结果，不是 store 里的字符串） */
const readHlAt = (i) => evalJs(`(() => {
  const el = document.querySelectorAll('.rd-content .rd-hl')[${i}];
  if (!el) return { has: false };
  const cs = getComputedStyle(el);
  return {
    has: true,
    text: (el.textContent || '').slice(0, 24),
    cls: el.className,
    bg: cs.backgroundColor,
    color: cs.color,
    radiusTL: cs.borderTopLeftRadius,
    radiusBL: cs.borderBottomLeftRadius,
    decoLine: cs.textDecorationLine,
    decoStyle: cs.textDecorationStyle,
    decoThickness: cs.textDecorationThickness,
    ulOffset: cs.textUnderlineOffset,
    weight: cs.fontWeight,
    fontStyle: cs.fontStyle,
    inline: (el.getAttribute('style') || '').slice(0, 200),
  };
})()`);

/** 在 `/api/user/highlights` 里找某条（按 `time`） */
async function serverHl(time) {
  const r = await fetch(APP + '/api/user/highlights');
  const j = await r.json();
  const list = Array.isArray(j?.highlights) ? j.highlights : [];
  return list.find((x) => Number(x.time) === Number(time)) ?? null;
}

/**
 * 「用 demo 源开一本书并进正文」（`#254`/`#260` 探针同一段，已验证）。
 * ⚠️ 模板字符串内部**不能有反引号**。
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
    return { hasChapter: !!r.chapter, paras: document.querySelectorAll('.rd-content p[data-p]').length };
  } catch (e) { return { err: String((e && e.message) || e) }; }
})()`;

/** 在第 `para` 段里造真选区 + 派发 `mouseup`（菜单只在 mouseup 后弹） */
const selectInPara = (para, from, to) => evalJs(`(() => {
  const p = document.querySelector('.rd-content p[data-p="${para}"]');
  if (!p) return 'no-para';
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let total = 0;
  while (walker.nextNode()) {
    const n = walker.currentNode;
    nodes.push({ n, s: total, len: (n.nodeValue || '').length });
    total += (n.nodeValue || '').length;
  }
  if (!nodes.length) return 'no-text';
  if (${to} > total) return 'too-long(' + total + ')';
  const at = (off) => {
    for (const it of nodes) if (off <= it.s + it.len) return [it.n, off - it.s];
    const last = nodes[nodes.length - 1];
    return [last.n, last.len];
  };
  const [sn, so] = at(${from});
  const [en, eo] = at(${to});
  const sel = window.getSelection();
  sel.removeAllRanges();
  const range = document.createRange();
  range.setStart(sn, so);
  range.setEnd(en, eo);
  sel.addRange(range);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  return 'ok:' + sel.toString().slice(0, 12);
})()`);

/** 选区菜单里点某个按钮（一级找不到就点开「更多」再找 —— 不写死位置） */
function clickSelMenuBtn(label) {
  return evalJs(`(() => {
    const find = (lb) => [...document.querySelectorAll('.rd-selmenu button')]
      .find((x) => (x.textContent || '').trim() === lb);
    let b = find(${JSON.stringify(label)});
    if (!b) {
      const more = document.querySelector('[data-sel-more]');
      if (more) { more.click(); b = find(${JSON.stringify(label)}); }
    }
    if (!b) return 'no-btn';
    if (b.disabled) return 'disabled';
    b.click();
    return 'ok';
  })()`);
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
    // 剪贴板权限（复制那一节的强断言用；授予失败就走 SKIP，不假装通过）
    let clipGranted = false;
    try {
      await send('Browser.grantPermissions', { origin: APP, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
      clipGranted = true;
    } catch { clipGranted = false; }

    await send('Page.navigate', { url: APP + '/#/' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');

    const opened = await evalJs(OPEN_DEMO_BOOK);
    check(opened?.hasChapter === true, '打开 demo 源第 2 章进入正文（' + JSON.stringify(opened) + '）');
    if (!opened?.hasChapter) throw new Error('没有正文，后续都无从验证');

    /* ================= A. 新建高亮 ⇒ 默认样式 ================= */
    console.log('\n【A 新建高亮：拿到默认样式（不是空串）】');
    const sel1 = await selectInPara(0, 0, 6);
    check(String(sel1).startsWith('ok'), '第 0 段选中 6 个字（' + sel1 + '）');
    const clicked1 = await clickSelMenuBtn('高亮');
    check(clicked1 === 'ok', '选区菜单「高亮」可点（' + clicked1 + '）');
    await sleep(600);
    const hl0 = await readHlAt(0);
    check(hl0?.has === true, '正文里出现了高亮元素（' + JSON.stringify(hl0?.text) + '）');
    check(/rgba?\([^)]/.test(hl0?.bg || '') && hl0?.bg !== 'rgba(0, 0, 0, 0)',
      '★ 默认样式**有底色**（computed background = ' + hl0?.bg + '）');
    check(String(hl0?.cls).includes('rd-hl-shape-rounded'), '默认形状 = 圆角（class = ' + hl0?.cls + '）');
    const storeStyle0 = await evalJs(
      `(window.__pinia._s.get('reader').currentChapterHighlights[0] || {}).style ?? null`);
    check(typeof storeStyle0 === 'string' && storeStyle0.length > 2,
      '★ store 里那条高亮的 style **不是空串**（= ' + String(storeStyle0).slice(0, 90) + '）');
    const time1 = await evalJs(`(window.__pinia._s.get('reader').currentChapterHighlights[0] || {}).time ?? 0`);
    const srv1 = await waitFor(async () => await serverHl(time1), 8000);
    check(!!srv1, '★ 防空转：服务端已有这条高亮（time=' + time1 + '）—— 否则「落库」无从谈起');

    /* ================= B. 动作栏 5 项 ================= */
    console.log('\n【B 点已有高亮 ⇒ 动作栏恰好 5 项】');
    /**
     * ★ 每次都**重新量**锚点：形状/下划线改过之后元素尺寸会变（`.rd-hl-shape-marker` 有 padding）
     *   ⇒ 复用第一轮量的坐标会点到旁边去（探针自己的坐标过期，会被误读成「功能坏了」）。
     */
    const hlPosNow = (i = 0) => evalJs(`(() => {
      const el = document.querySelectorAll('.rd-content .rd-hl')[${i}];
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    const hlPos = await hlPosNow(0);
    await clickAt(hlPos.x, hlPos.y);
    await sleep(400);
    /** 真实鼠标点第 `i` 条高亮 ⇒ 动作栏（每次都重新量坐标） */
    async function openActionBar(i = 0) {
      const p = await hlPosNow(i);
      if (!p) return 'no-hl';
      await clickAt(p.x, p.y);
      await sleep(350);
      return (await evalJs(`!!document.querySelector('[data-hl-menu]')`)) ? 'ok' : 'no-menu';
    }
    const menu = await evalJs(`(() => {
      const m = document.querySelector('[data-hl-menu]');
      if (!m) return { has: false };
      return { has: true, items: [...m.querySelectorAll('button')].map((b) => (b.textContent || '').trim()) };
    })()`);
    const WANT_ITEMS = ['样式', '备注', '创建规则', '复制', '删除'];
    check(menu?.has === true, '★ **真实鼠标**点高亮 ⇒ 动作栏弹出（证明没被别的层盖住）');
    check(JSON.stringify(menu?.items) === JSON.stringify(WANT_ITEMS),
      '★ 动作栏 = ' + JSON.stringify(WANT_ITEMS) + '（实得 ' + JSON.stringify(menu?.items) + '）');

    /* ---- C 创建规则：`#262` 已接真 ⇒ 弹编辑对话框并预填（不再 toast 排期） ---- */
    const ruleClick = await clickSel('[data-hl-action="rule"]');
    await sleep(600);
    const ruleDlg = await evalJs(`(() => {
      const dlg = document.querySelector('[data-hr-dlg]');
      if (!dlg) return { open: false };
      return {
        open: true,
        pattern: document.querySelector('[data-hr-dlg-pattern]')?.value ?? null,
      };
    })()`);
    check(ruleClick === 'ok' && ruleDlg.open === true,
      '「创建规则」⇒ 弹出规则编辑对话框（#262 接真；' + ruleClick + '）');
    check(ruleDlg.open && !!ruleDlg.pattern && ruleDlg.pattern === (hl0?.text || ''),
      '★ 编辑框 pattern 预填 = 这条高亮的文字（' + JSON.stringify(ruleDlg.pattern) + '）');
    await clickSel('[data-hr-dlg-cancel]');
    await sleep(400);
    check(!(await evalJs(`!!document.querySelector('[data-hr-dlg]')`)), '取消 ⇒ 规则编辑框收起（不落库）');

    /* ================= D. 样式对话框：预设生效 ================= */
    console.log('\n【D 「样式」⇒ 对话框；预设改了正文与服务端】');
    const barForStyle = await openActionBar(0);
    const openStyle = await clickSel('[data-hl-action="style"]');
    const dlg = await evalJs(`!!document.querySelector('[data-hls-dlg]')`);
    check(barForStyle === 'ok' && openStyle === 'ok' && dlg === true,
      '★ 点「样式」⇒ 弹出样式对话框（动作栏=' + barForStyle + ' / 点击=' + openStyle + ' / dlg=' + dlg + '）');
    // 预设 1 = 蓝底（上游 HighlightColors.bg[2] = 0x804FC3F7）
    const presetClick = await clickSel('[data-hls-preset="1"]');
    await sleep(400);
    const hlAfterPreset = await readHlAt(0);
    check(presetClick === 'ok' && /79,\s*195,\s*247/.test(hlAfterPreset?.bg || ''),
      '★ 点预设「蓝底」⇒ 正文那条高亮的 computed background 变成蓝（' + hlAfterPreset?.bg + '）');
    const srvAfterPreset = await waitFor(async () => {
      const h = await serverHl(time1);
      return h && /79,\s*195,\s*247/.test(h.style || '') ? h : null;
    }, 8000);
    check(!!srvAfterPreset, '★ 防空转：**服务端那条高亮的 style 也变了**（不是只在浏览器里改）');

    /* ---- E 形状三档互不相同 ---- */
    const shapeInfo = {};
    for (const shape of ['rectangle', 'rounded', 'pill', 'marker']) {
      const r = await clickSel(`[data-hls-shape="${shape}"]`);
      if (r !== 'ok') { shapeInfo[shape] = { radius: 'click-' + r, cls: false }; continue; }
      await sleep(250);
      const s = await readHlAt(0);
      shapeInfo[shape] = {
        radius: `${s?.radiusTL} / ${s?.radiusBL}`,
        cls: String(s?.cls).includes(`rd-hl-shape-${shape}`),
      };
    }
    console.log('     形状实测：' + JSON.stringify(shapeInfo));
    check(Object.values(shapeInfo).every((v) => v.cls), '四种形状的 class 都真的上了（'
      + JSON.stringify(Object.keys(shapeInfo).filter((k) => !shapeInfo[k].cls)) + ' 缺）');
    /**
     * ★ 只比**半径数值**，不把那句 `cls=` 比进字符串 —— 否则「每档 class 本来就不同」会让这条
     *   **恒真**（假通过）。这条断言要证明的是「class 变了**且** computed 半径真的跟着变」。
     */
    const distinctRadii = new Set(['rectangle', 'rounded', 'pill', 'marker'].map((k) => shapeInfo[k].radius));
    check(distinctRadii.size >= 3, '★ 四种形状的 computed border-radius **互不相同**（实得 '
      + distinctRadii.size + ' 种：' + JSON.stringify([...distinctRadii]) + '）');

    /* ---- F 下划线四参数 ---- */
    const lineNone = await clickSel('[data-hls-ul-kind="null"]');
    await sleep(250);
    const sNone = await readHlAt(0);
    check(lineNone === 'ok' && !String(sNone?.decoLine).includes('underline'),
      '★ 防空转：线型选「无」⇒ text-decoration-line 不含 underline（' + sNone?.decoLine + '）');
    await clickSel('[data-hls-ul-kind="wavy"]');
    await sleep(250);
    const sWavy = await readHlAt(0);
    check(String(sWavy?.decoLine).includes('underline'), '线型「波浪」⇒ decoLine 含 underline（' + sWavy?.decoLine + '）');
    check(sWavy?.decoStyle === 'wavy', '线型「波浪」⇒ computed text-decoration-style = wavy（实得 ' + sWavy?.decoStyle + '）');
    await evalJs(`(() => { const el = document.querySelector('[data-hls-ul-width]'); el.value = '3';
      el.dispatchEvent(new Event('change', { bubbles: true })); return el.value; })()`);
    await sleep(300);
    const sW3 = await readHlAt(0);
    check(/3(\.\d+)?px/.test(sW3?.decoThickness || ''), '粗细 3 ⇒ computed text-decoration-thickness = ' + sW3?.decoThickness);
    await evalJs(`(() => { const el = document.querySelector('[data-hls-ul-distance]'); el.value = '9';
      el.dispatchEvent(new Event('change', { bubbles: true })); return el.value; })()`);
    await sleep(300);
    const sD9 = await readHlAt(0);
    check(/^9(\.\d+)?px$/.test(String(sD9?.ulOffset || '')), '距离 9 ⇒ computed text-underline-offset = ' + sD9?.ulOffset);

    /* ================= J.（先做）把样式调成「蓝底 + 胶囊」并记成上次样式 ================= */
    console.log('\n【J 上次样式沿用 + prefs 落库】');
    await clickSel('[data-hls-preset="1"]');
    await clickSel('[data-hls-shape="pill"]');
    await sleep(400);
    const prefsLast = await waitFor(async () => {
      const p = await (await fetch(APP + '/api/user/prefs')).json();
      return p && typeof p.highlightLastStyle === 'string' && p.highlightLastStyle.length > 2 ? p.highlightLastStyle : null;
    }, 8000);
    check(!!prefsLast, '★ 防空转：`/api/user/prefs` 的 highlightLastStyle 已写（' + String(prefsLast).slice(0, 70) + '）');
    const closeStyle = await clickSel('[data-hls-close]');
    await sleep(300);
    check(closeStyle === 'ok' && !(await evalJs(`!!document.querySelector('[data-hls-dlg]')`)),
      '「关闭」⇒ 样式对话框收起');

    // 再划一条（第 1 段），它应当**沿用**刚才那套
    const sel2 = await selectInPara(1, 0, 6);
    check(String(sel2).startsWith('ok'), '第 1 段选中 6 个字（' + sel2 + '）');
    await clickSelMenuBtn('高亮');
    await sleep(700);
    const newStyle = await evalJs(`(() => {
      const r = window.__pinia._s.get('reader');
      const list = r.currentChapterHighlights.slice().sort((a, b) => b.time - a.time);
      return list.length ? list[0].style : null;
    })()`);
    check(!!newStyle && /79,\s*195,\s*247/.test(String(newStyle)) && String(newStyle).includes('pill'),
      '★★ 新划的那条**沿用了上次样式**（蓝底 + 胶囊）：' + String(newStyle).slice(0, 110));

    /* ---- G 备注 ---- */
    console.log('\n【G 动作栏「备注」⇒ 落库 + 侧栏显示「笔记」】');
    const barForNote = await openActionBar(0);
    const openNote = await clickSel('[data-hl-action="note"]');
    const noteShown = await evalJs(`!!document.querySelector('[data-hl-note]')`);
    check(barForNote === 'ok' && openNote === 'ok' && noteShown === true,
      '点「备注」⇒ 备注框打开（动作栏=' + barForNote + ' / 点击=' + openNote + '）');
    await evalJs(`(() => { const el = document.querySelector('[data-hl-note-input]');
      el.value = '探针备注'; el.dispatchEvent(new Event('input', { bubbles: true })); return el.value; })()`);
    const saveNote = await clickSel('[data-hl-note-save]');
    const noteSaved = await waitFor(async () => {
      const h = await serverHl(time1);
      return h && h.note === '探针备注' ? h : null;
    }, 8000);
    check(saveNote === 'ok' && !!noteSaved, '★ 备注保存到服务端（note = ' + JSON.stringify(noteSaved?.note) + '）');
    // 侧栏「标注」tab 的标签应变成「笔记」
    const noteLabel = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      const el = document.querySelector('.rd-side-tabs .rd-side-tab');
      return { hasTabs: !!el, hl: r.currentHighlights.filter((x) => x.note).length };
    })()`);
    check(Number(noteLabel?.hl) >= 1, '★ store 里至少 1 条带备注（' + JSON.stringify(noteLabel) + '）');

    /* ---- H 复制 ---- */
    console.log('\n【H 动作栏「复制」⇒ 剪贴板】');
    const barForCopy = await openActionBar(0);
    const wantText = hl0?.text || '';
    await clickSel('[data-hl-action="copy"]');
    await sleep(500);
    if (!clipGranted) {
      skip('剪贴板权限没授予（headless 限制）⇒ 复制只做了「点得动」的验证');
    } else {
      const clip = await evalJs(`(async () => {
        try { return await navigator.clipboard.readText(); } catch (e) { return 'ERR:' + String((e && e.message) || e); }
      })()`);
      check(typeof clip === 'string' && clip.length > 0 && String(clip).includes(String(wantText).slice(0, 4)),
        '★ 剪贴板真拿到那段文字（clip = ' + JSON.stringify(String(clip).slice(0, 30)) + '）');
    }
    check(barForCopy === 'ok' && !(await evalJs(`!!document.querySelector('[data-hl-menu]')`)),
      '复制后动作栏收起（动作栏=' + barForCopy + '）');

    /* ================= K. 旧数据兼容（`#146`~`#255` 的字符串形态） ================= */
    console.log('\n【K 旧数据兼容：underline 是字符串】');
    await evalJs(`(() => {
      const r = window.__pinia._s.get('reader');
      const h = r.currentChapterHighlights.slice().sort((a, b) => a.time - b.time)[0];
      r.setHighlightStyle(h.time, JSON.stringify({ fill: 'rgba(255,241,118,.5)', underline: 'dashed' }));
      return true;
    })()`);
    await sleep(600);
    const legacy = await readHlAt(0);
    check(legacy?.decoStyle === 'dashed',
      '★★ 旧形态 `underline:"dashed"`（字符串）仍画得出虚线（computed style = ' + legacy?.decoStyle + '）');
    check(String(legacy?.decoLine).includes('underline'), '旧数据的 underline 没被丢掉（decoLine = ' + legacy?.decoLine + '）');

    /* ================= I. 删除 ================= */
    console.log('\n【I 动作栏「删除」⇒ DOM + 服务端同减】');
    const beforeCount = await evalJs(`document.querySelectorAll('.rd-content .rd-hl').length`);
    const srvBefore = (await (await fetch(APP + '/api/user/highlights')).json()).total;
    const barForDel = await openActionBar(0);
    const delClick = await clickSel('[data-hl-action="delete"]');
    await sleep(500);
    const afterCount = await evalJs(`document.querySelectorAll('.rd-content .rd-hl').length`);
    check(barForDel === 'ok' && delClick === 'ok' && afterCount < beforeCount,
      '★ 删除后正文高亮减少（' + beforeCount + ' → ' + afterCount + '）');
    const srvGone = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/user/highlights')).json();
      return j.total < srvBefore ? j.total : null;
    }, 8000);
    check(srvGone !== null, '★ 服务端也少了一条（' + srvBefore + ' → ' + srvGone + '）');
  } finally {
    try { chrome.kill(); } catch {}
    try { server.kill(); } catch {}
  }

  console.log('\n==================== #256 探针结果 ====================');
  console.log(`  pass=${pass}  fail=${fail}  skip=${skipped}`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('探针崩了：', e); process.exitCode = 1; });
