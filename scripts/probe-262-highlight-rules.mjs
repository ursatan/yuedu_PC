/**
 * `#262` 高亮规则全链路探针 —— **A 段打真服务端 API + B 段真浏览器真实鼠标**。
 *
 * ## 为什么单测锁不住、必须上探针
 *  ① 规则命中是**渲染期**行为（不落 highlights 表）⇒ 只能看正文 DOM 有没有真的画出 `rd-hl`；
 *  ② 规则段 `h=null` ⇒ **点了不该弹动作栏** —— 这是行为差异，DOM 断言锁得住；
 *  ③ 服务端 PUT 的 uuid 冲突更新 / 非法正则 400 —— 走真 HTTP。
 *
 * ## 断言清单
 * A1 PUT 合法规则 ⇒ ok + GET 回读字段一致（含 order→sortOrder 列映射）。
 * A2 PUT 非法正则 ⇒ 400 `INVALID_RULE`（不静默收脏数据）。
 * A3 同 uuid 再 PUT（改 name）⇒ 列表**不增**、name 更新、**id 不变**（上游 merge 语义）。
 * A4 id<=0 的新规则 ⇒ 服务端 AUTOINCREMENT 分配正 id。
 * A5 DELETE ⇒ 列表减少（收尾清场，B 段从零开始）。
 * B1 更多 → 高亮规则 ⇒ 管理对话框打开（`#256` 留位的入口接真）。
 * B2 新建规则（pattern=章内真实存在的词）⇒ 试匹配预览命中 ≥1（预览与生效同一匹配器）→
 *    保存 ⇒ 管理列表出行 + 服务端真落库。
 * B3 正文自动高亮：该词在 `.rd-content` 里被包进 `rd-hl`（非透明底色）。
 * B4 ★ scope 语义（上游 instr(scope, 书名) 子串包含）：
 *    scope=不匹配书名 ⇒ 词**不**高亮；scope 改成书名 ⇒ 词**开始**高亮（防空转：证明路径本来通）。
 * B5 ★ 规则段**不可点**：真鼠标点规则高亮 ⇒ 不弹动作栏（手工高亮会弹 —— 对照在 B8）。
 * B6 导入预览：新规则 + 与本地相同规则 ⇒ 统计「新增 1 · 相同 1」；提交 ⇒ 服务端多一条。
 * B7 applyToTitle ⇒ 章标题元素真的挂上 `rd-hl` class。
 * B8 「创建规则」（`#256` 动作栏留位接真）：手工高亮 → 动作栏 → 创建规则 ⇒
 *    编辑框 pattern=高亮文字、scope=书名 预填；随后删掉这条手工高亮（清场）。
 *
 * 纪律：临时实例 + 独立数据目录（不碰 3000）；模板字符串内部注释不能有反引号。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3533);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9447);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-262');
let pass = 0, fail = 0, skipped = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
function skip(msg) { skipped += 1; console.log('  SKIP ' + msg); }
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
  await sleep(320);
}
/** 真实鼠标点选择器命中的元素（浮层被盖住时 el.click() 会假成功 —— `#251` 的教训） */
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

/* ---------------- 服务端 API 小封装 ---------------- */
async function apiRules() {
  const j = await (await fetch(APP + '/api/user/highlight-rules')).json();
  return Array.isArray(j?.rules) ? j.rules : [];
}
async function apiPut(rule) {
  const r = await fetch(APP + '/api/user/highlight-rules', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rule),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function apiDelete(id) {
  return fetch(APP + '/api/user/highlight-rules?id=' + id, { method: 'DELETE' });
}
/** 12 字段齐装的规则（契约 `HighlightRule`，上游 HighlightRule.kt:23-41） */
function makeRule(uuid, pattern, extra = {}) {
  return {
    id: 0, uuid, name: '', pattern, isRegex: false, scope: null, isEnabled: true,
    style: '', order: 0, timeoutMillisecond: 3000, applyToTitle: false, applyToBody: true,
    ...extra,
  };
}

/* ---------------- 页面侧脚本（模板字符串内不能有反引号） ---------------- */

/** 用 demo 源开一本书并进正文（`#254`/`#256`/`#260` 探针同一段，已验证） */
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

/** 选区菜单里点某个按钮（一级找不到就点开「更多」再找） */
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

/** Vue 受控输入要走红 setter + input 事件，否则组件状态不更新 */
async function setVal(sel, v) {
  return evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return 'no-el';
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`);
}

/** 正文里含某词的 `rd-hl` 元素个数（规则命中 / 手工高亮都走这个 class） */
const countHl = (word) => evalJs(
  `[...document.querySelectorAll('.rd-content .rd-hl')].filter((e) => (e.textContent || '').includes(${JSON.stringify(word)})).length`,
);
/** 含某词的第一条 `rd-hl` 的中心坐标（真实鼠标点击用） */
const posOfHlText = (word) => evalJs(`(() => {
  const el = [...document.querySelectorAll('.rd-content .rd-hl')].find((e) => (e.textContent || '').includes(${JSON.stringify(word)}));
  if (!el) return null;
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`);
/** 章标题元素（两处渲染模式各有一个，querySelector 取当前模式的那一个） */
const titleCls = () => evalJs(`(() => {
  const el = document.querySelector('.rd-chapter');
  return el ? el.className : null;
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

/** 打开「更多」下拉并点某个工具项（下拉与按钮同容器 ⇒ 鼠标路径不经过空隙） */
async function openMoreTool(id) {
  const r1 = await clickSel('.rd-more-wrap button');
  if (r1 !== 'ok') return 'no-more-btn:' + r1;
  return clickSel(`[data-more="${id}"]`);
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

    await send('Page.navigate', { url: APP + '/#/' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');

    /* ================= A. 服务端 API ================= */
    console.log('\n【A 服务端 API：CRUD + uuid 冲突更新 + 非法 400】');
    const U1 = 'a1aa2b3c-0001-4a1b-9c1d-000000000001';
    const U2 = 'a1aa2b3c-0002-4a1b-9c1d-000000000002';
    const put1 = await apiPut(makeRule(U1, '探针甲词', { name: '规则甲', order: 3, applyToTitle: true }));
    check(put1.status === 200 && put1.body.ok === true && put1.body.id > 0,
      'A1 PUT 合法规则 ⇒ ok（status=' + put1.status + ' body=' + JSON.stringify(put1.body) + '）');
    const got1 = (await apiRules()).find((x) => x.uuid === U1);
    check(!!got1 && got1.name === '规则甲' && got1.pattern === '探针甲词' && got1.order === 3
      && got1.applyToTitle === true && got1.applyToBody === true && got1.timeoutMillisecond === 3000
      && got1.isEnabled === true && got1.style === '',
      'A1 GET 回读字段一致（含 order→sortOrder 列映射）：' + JSON.stringify(got1 ?? null).slice(0, 160));
    const putBad = await apiPut(makeRule(U2, '([{', { isRegex: true }));
    check(putBad.status === 400 && putBad.body.error === 'INVALID_RULE',
      'A2 非法正则 ⇒ 400 INVALID_RULE（status=' + putBad.status + ' body=' + JSON.stringify(putBad.body) + '）');
    const put1b = await apiPut(makeRule(U1, '探针甲词', { name: '规则甲改', order: 5, id: 999999 }));
    const afterUpd = await apiRules();
    const got1b = afterUpd.find((x) => x.uuid === U1);
    check(afterUpd.filter((x) => x.uuid === U1).length === 1 && got1b?.name === '规则甲改'
      && got1b.id === got1.id && put1b.body.id === got1.id,
      'A3 同 uuid 再 PUT ⇒ 不增条、name 更新、id 沿用（库内 id=' + got1b?.id
      + '，请求带的 999999 不覆盖、响应回实际 id=' + put1b.body.id + '）');
    const put2 = await apiPut(makeRule(U2, '探针乙词', { id: 0 }));
    const got2 = (await apiRules()).find((x) => x.uuid === U2);
    check(put2.status === 200 && got2 && got2.id > 0,
      'A4 id<=0 ⇒ 服务端分配正 id（id=' + got2?.id + '）');
    await apiDelete(got2.id);
    await apiDelete(put1.body.id);
    const cleared = await apiRules();
    check(cleared.length === 0, 'A5 DELETE 清场 ⇒ 列表为空（B 段从零开始，剩余 ' + cleared.length + ' 条）');

    /* ================= B. 真浏览器 UI ================= */
    console.log('\n【B0 打开 demo 源进正文】');
    const opened = await evalJs(OPEN_DEMO_BOOK);
    check(opened?.hasChapter === true, '打开 demo 源第 2 章进入正文（' + JSON.stringify(opened) + '）');
    if (!opened?.hasChapter) throw new Error('没有正文，后续都无从验证');

    // 取章内真实存在的词：正文段落文本里挑 4 个互不相同的 3 字片段（word4 留给手工高亮，选 6 字）
    const paraTexts = await evalJs(`[...document.querySelectorAll('.rd-content p[data-p]')].map((p) => (p.textContent || ''))`);
    const pick = [];
    const usedW = new Set();
    outer: for (let pi = 0; pi < paraTexts.length; pi += 1) {
      for (const st of [2, 8, 14, 20, 26, 32]) {
        if (st + 6 > paraTexts[pi].length) continue;
        const w = paraTexts[pi].slice(st, st + 3);
        if (w.trim().length >= 2 && !usedW.has(w)) {
          usedW.add(w);
          pick.push({ para: pi, start: st, word: w });
          if (pick.length === 4) break outer;
        }
      }
    }
    if (pick.length < 4) throw new Error('章节太短，挑不出 4 个词：' + JSON.stringify(paraTexts).slice(0, 200));
    const [W1, W2, W3, W4] = pick;
    const bookTitle = await evalJs(`window.__pinia._s.get('reader').detail.title ?? ''`);
    console.log('     采词：' + JSON.stringify(pick) + ' · 书名=' + bookTitle);

    console.log('\n【B1 更多 → 高亮规则 ⇒ 管理对话框】');
    const toolClick = await openMoreTool('highlightRules');
    await sleep(500);
    const mgrOpen = await evalJs(`!!document.querySelector('[data-hr-mgr]')`);
    check(toolClick === 'ok' && mgrOpen, '更多菜单「高亮规则」点开管理对话框（' + toolClick + ' / mgr=' + mgrOpen + '）');

    console.log('\n【B2 新建规则：试匹配预览 + 保存落库】');
    const newClick = await clickSel('[data-hr-mgr-new]');
    await sleep(400);
    const dlgOpen = await evalJs(`!!document.querySelector('[data-hr-dlg]')`);
    check(newClick === 'ok' && dlgOpen, '「＋ 新建」⇒ 编辑对话框打开（' + newClick + ' / dlg=' + dlgOpen + '）');
    await setVal('[data-hr-dlg-name]', '规则甲');
    await setVal('[data-hr-dlg-pattern]', W1.word);
    // 试匹配预览：与生效同一匹配器 ⇒ 样本含该词 ⇒ 必须命中 ≥1
    await setVal('[data-hr-dlg-sample]', paraTexts[W1.para].slice(0, 600));
    await sleep(400);
    const preview = await evalJs(`(() => {
      const el = document.querySelector('[data-hr-dlg-preview]');
      return el ? { has: true, text: (el.textContent || '').slice(0, 40), marks: el.querySelectorAll('mark.hr-hit').length } : { has: false };
    })()`);
    check(preview.has && /命中\s*[1-9]/.test(preview.text) && preview.marks >= 1,
      '★ 试匹配预览命中 ≥1 且画了 mark（' + JSON.stringify(preview) + '）—— 预览与生效同一实现');
    const saveClick = await clickSel('[data-hr-dlg-save]');
    await sleep(600);
    const dlgGone = await evalJs(`!document.querySelector('[data-hr-dlg]')`);
    const rowThere = await evalJs(`!!document.querySelector('[data-hr-mgr] [data-hr-row]')`);
    check(saveClick === 'ok' && dlgGone && rowThere, '保存 ⇒ 编辑框收起、管理列表出行（' + saveClick + '）');
    const srvRule1 = await waitFor(async () => (await apiRules()).find((x) => x.name === '规则甲') ?? null);
    check(!!srvRule1 && srvRule1.pattern === W1.word,
      '★ 防空转：服务端真落库（pattern=' + srvRule1?.pattern + '）');
    const mgrClose1 = await clickSel('[data-hr-mgr-close]');
    await sleep(400);

    console.log('\n【B3 正文自动高亮（规则命中，不落 highlights 表）】');
    const hlCount1 = await waitFor(async () => (await countHl(W1.word)) > 0 ? await countHl(W1.word) : null);
    check(hlCount1 !== null, '★ 规则词「' + W1.word + '」在正文被包进 rd-hl（' + hlCount1 + ' 处）');
    const hlBg = await evalJs(`(() => {
      const el = [...document.querySelectorAll('.rd-content .rd-hl')].find((e) => (e.textContent || '').includes(${JSON.stringify(W1.word)}));
      if (!el) return null;
      return { bg: getComputedStyle(el).backgroundColor, cls: el.className };
    })()`);
    check(hlBg && /rgba?\([^)]/.test(hlBg.bg) && hlBg.bg !== 'rgba(0, 0, 0, 0)',
      '★ 规则高亮有可见样式（computed bg = ' + hlBg?.bg + '）');
    const ruleHlOnly = await evalJs(`window.__pinia._s.get('reader').currentChapterHighlights.length`);
    check(ruleHlOnly === 0, '★ 规则命中不写 highlights 表（store 手工高亮数 = ' + ruleHlOnly + '，与上游一致）');

    console.log('\n【B4 scope 语义：包含书名才生效（上游 instr(scope, 书名)）】');
    const U3 = 'b1aa2b3c-0003-4a1b-9c1d-000000000003';
    await apiPut(makeRule(U3, W2.word, { name: '规则乙-范围外', scope: '绝不匹配的书名XYZ' }));
    await openMoreTool('highlightRules'); // 管理对话框 onMounted ⇒ store.refresh() 拉到新规则
    await sleep(600);
    await clickSel('[data-hr-mgr-close]');
    await sleep(400);
    const scopedOut = await waitFor(async () => (await countHl(W2.word)) === 0 ? true : null, 6000);
    check(scopedOut === true, '★ scope=不匹配书名 ⇒ 词「' + W2.word + '」不高亮（不误伤别的书）');
    await apiPut(makeRule(U3, W2.word, { name: '规则乙-范围内', scope: bookTitle }));
    await openMoreTool('highlightRules');
    await sleep(600);
    await clickSel('[data-hr-mgr-close]');
    await sleep(400);
    const scopedIn = await waitFor(async () => (await countHl(W2.word)) > 0 ? await countHl(W2.word) : null, 6000);
    check(scopedIn !== null, '★★ 防空转：scope 改成书名 ⇒ 同一个词开始高亮（' + scopedIn + ' 处）—— 证明 scope 路径本来通');

    console.log('\n【B5 规则段不可点动作栏（h=null，与上游一致）】');
    const ruleHlPos = await posOfHlText(W1.word);
    if (!ruleHlPos) { skip('找不到规则高亮元素，B5 无法验证'); }
    else {
      await clickAt(ruleHlPos.x, ruleHlPos.y);
      await sleep(450);
      const menuAfterRule = await evalJs(`!!document.querySelector('[data-hl-menu]')`);
      check(menuAfterRule === false, '★ 真鼠标点规则高亮 ⇒ **不**弹动作栏（管理在规则对话框里）');
    }

    console.log('\n【B6 导入预览统计 + 提交】');
    await openMoreTool('highlightRules');
    await sleep(500);
    const impOpen = await clickSel('[data-hr-mgr-import]');
    await sleep(400);
    const localRules = await apiRules();
    const r1Full = localRules.find((x) => x.name === '规则甲');
    const importPayload = JSON.stringify({
      type: 'highlightRule',
      rules: [
        r1Full, // 与本地同 uuid 同内容 ⇒ 相同
        makeRule('c1aa2b3c-0004-4a1b-9c1d-000000000004', W3.word, { name: '规则丙-导入', order: 9 }), // ⇒ 新增
      ],
    });
    await setVal('[data-hr-imp-text]', importPayload);
    const parseClick = await clickSel('[data-hr-imp-parse]');
    await sleep(400);
    const stats = await evalJs(`(() => {
      const el = document.querySelector('[data-hr-imp-stats]');
      return el ? (el.textContent || '').replace(/\\s+/g, ' ').trim() : null;
    })()`);
    check(parseClick === 'ok' && /新增\s*1/.test(stats || '') && /相同\s*1/.test(stats || ''),
      '★ 导入预览三态统计 = ' + JSON.stringify(stats) + '（期望 新增 1 · 相同 1）');
    const beforeImport = localRules.length;
    const commitClick = await clickSel('[data-hr-imp-commit]');
    await sleep(800);
    const afterImport = await apiRules();
    check(commitClick === 'ok' && afterImport.length === beforeImport + 1
      && afterImport.some((x) => x.name === '规则丙-导入'),
      '★ 提交导入 ⇒ 服务端真多一条（' + beforeImport + ' → ' + afterImport.length + '）');
    await clickSel('[data-hr-mgr-close]');
    await sleep(400);

    console.log('\n【B7 applyToTitle ⇒ 章标题挂上规则样式】');
    const titleText = await evalJs(`window.__pinia._s.get('reader').displayTitle ?? ''`);
    const tWord = titleText.trim().slice(0, 2);
    if (tWord.trim().length < 2) { skip('标题太短，B7 无法验证（title=' + JSON.stringify(titleText) + '）'); }
    else {
      await apiPut(makeRule('d1aa2b3c-0005-4a1b-9c1d-000000000005', tWord, {
        name: '规则丁-标题', applyToTitle: true, applyToBody: false,
      }));
      await openMoreTool('highlightRules');
      await sleep(600);
      await clickSel('[data-hr-mgr-close]');
      await sleep(400);
      const tCls = await waitFor(async () => {
        const c = await titleCls();
        return c && c.includes('rd-hl') ? c : null;
      }, 6000);
      check(tCls !== null, '★ applyToTitle 的规则 ⇒ 标题元素 class 挂上 rd-hl（' + String(tCls).slice(0, 90) + '）');
    }

    console.log('\n【B8 动作栏「创建规则」预填（#256 留位接真）】');
    // 手工高亮第 4 个词所在段（6 个字，够短选区门槛）
    const selTxt = await selectInPara(W4.para, W4.start, W4.start + 6);
    check(String(selTxt).startsWith('ok'), '第 ' + W4.para + ' 段选中 6 字（' + selTxt + '）');
    const selText6 = String(selTxt).slice(3);
    const hlMenuClick = await clickSelMenuBtn('高亮');
    await sleep(700);
    check(hlMenuClick === 'ok', '选区菜单「高亮」可点（' + hlMenuClick + '）');
    // 点这条**手工**高亮 ⇒ 动作栏（与 B5 规则段对照）
    const manualPos = await posOfHlText(selText6.slice(0, 3));
    if (!manualPos) { skip('找不到手工高亮元素，B8 无法验证'); }
    else {
      await clickAt(manualPos.x, manualPos.y);
      await sleep(450);
      const barOpen = await evalJs(`!!document.querySelector('[data-hl-menu]')`);
      check(barOpen === true, '对照：点**手工**高亮 ⇒ 动作栏弹出（规则段不弹 —— B5/B8 成对证明）');
      const ruleBtn = await clickSel('[data-hl-action="rule"]');
      await sleep(500);
      const pre = await evalJs(`(() => {
        const dlg = document.querySelector('[data-hr-dlg]');
        if (!dlg) return { open: false };
        return {
          open: true,
          pattern: document.querySelector('[data-hr-dlg-pattern]')?.value ?? null,
          scope: document.querySelector('[data-hr-dlg-scope]')?.value ?? null,
          title: dlg.querySelector('.hr-dlg-head strong')?.textContent ?? '',
        };
      })()`);
      check(ruleBtn === 'ok' && pre.open === true, '「创建规则」⇒ 编辑对话框打开（' + ruleBtn + '）');
      check(pre.open && pre.pattern === selText6,
        '★ 预填 pattern = 高亮文字（期望 ' + JSON.stringify(selText6) + '，实得 ' + JSON.stringify(pre.pattern) + '）');
      check(pre.open && pre.scope === bookTitle,
        '★ 预填 scope = 当前书名（实得 ' + JSON.stringify(pre.scope) + '）');
      // 取消编辑框，删掉这条手工高亮（清场，不污染后续/回归探针的计数）
      await clickSel('[data-hr-dlg-cancel]');
      await sleep(400);
      const mPos2 = await posOfHlText(selText6.slice(0, 3));
      if (mPos2) {
        await clickAt(mPos2.x, mPos2.y);
        await sleep(400);
        await clickSel('[data-hl-action="delete"]');
        await sleep(500);
      }
      const manualGone = (await countHl(selText6.slice(0, 3))) === 0;
      check(manualGone, '清场：手工高亮已删（规则高亮不受影响：词「' + W1.word + '」还剩 '
        + (await countHl(W1.word)) + ' 处）');
    }
  } finally {
    try { chrome.kill(); } catch {}
    try { server.kill(); } catch {}
  }

  console.log('\n==================== #262 探针结果 ====================');
  console.log(`  pass=${pass}  fail=${fail}  skip=${skipped}`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('探针崩了：', e); process.exitCode = 1; });
