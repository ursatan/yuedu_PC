/**
 * `#258` 高亮**高级样式**探针 —— **真浏览器 + 真实鼠标事件**（不是 `el.click()`）。
 *
 * ## 为什么必须走真浏览器
 * `#258` 补的四个通道，单测**都锁不住**「这条声明有没有被 CSS 真的消费」：
 *  ① `background-image` 叠了两层（删除线 + 底色带）时，**层序/层数对不上就整条 CSS 失效**；
 *  ② `text-emphasis-*` / `text-shadow` / `box-decoration-break` 这些长尾属性，
 *     浏览器认不认、我方拼的语法对不对，只有 computed 能回答（`#145` 的教训：单测全绿、界面毫无变化）；
 *  ③ 对话框新加的控件有没有被别的层盖住、`disabled` 是不是真的禁住了（`#251` 的病）。
 *
 * ## 断言清单
 * A. 对话框里**形状恰好 6 项**（含「下半 / 基线带」）· 预设**恰好 7 条**（上游 `HighlightStyles.presets`）。
 * B. ★★ `half` / `baseline`：底色改走 `background-image` 的**一条带**（`background-color` 必须为空）
 *    ⇒ 这是「`background-color` 做不到」的直接证据。
 *    ★ 防空转：切回「矩形」时 `background-image` 必须变 `none`、`background-color` 必须有值。
 * C. ★★ **删除线与下划线颜色不串**（`#258` 的核心解耦）：
 *    灰删除线 + 红波浪下划线并存 ⇒ 删除线的 gradient 是**灰**、`text-decoration-color` 是**红**，
 *    且 `text-decoration-line` **不含** `line-through`（删除线已不走 text-decoration）。
 * D. `box`：`border` = 1.5px solid（上游 `defaultStrokeWidth`）+ **`box-decoration-break: clone`**
 *    （跨行每行都画整框；默认 `slice` 只画首尾）。
 * E. ★★ `emphasis` **与下划线互斥**（上游 `TextColumn.kt:95`）：
 *    单独开着重号 ⇒ 正文 `text-emphasis-style` 有值；
 *    再把下划线打开 ⇒ ①正文 `text-emphasis-*` 消失 ②对话框里那个开关变 **disabled** 且给出说明。
 * F. `shadow`：开 + 点「外发光」⇒ `text-shadow` 的偏移是 `0px 0px`；改「模糊」数字 ⇒ 模糊值**真的跟着变**。
 *    ★ 防空转：关掉 ⇒ `text-shadow` = `none`。
 * G. `fontFamily`：选「楷体」⇒ 正文 `font-family` 含 Kaiti；
 *    ★ 防空转：选「跟随正文」⇒ 不再含 Kaiti（证明上一条不是「怎么点都变」）。
 * H. ★★ 落库：改动**真的写进服务端那条高亮**（轮询 `GET /api/user/highlights` 读 `style` JSON）。
 *
 * 纪律：临时实例 + 独立数据目录（不碰 3000）；模板字符串内部注释不能有反引号；
 * 原生 `confirm()` 必须自动确认。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3545);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9458);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-258');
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
 * ★ 用真实鼠标而不是 `el.click()`：对话框/动作栏都是浮层，被别的层盖住时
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
/**
 * 正文里那条高亮的 computed 样式（**渲染结果**，不是 store 里的字符串）。
 *
 * ⚠️ `background-image` / `text-shadow` 的 computed 值会被浏览器**规范化**
 *   （颜色转 `rgb(...)`、`currentColor` 解析成具体色、单位补齐）⇒ 断言一律用正则**宽容匹配**，
 *   不要把「我拼进去的字符串」当成 expected（那是探针自己骗自己）。
 */
const readHlAt = (i) => evalJs(`(() => {
  const el = document.querySelectorAll('.rd-content .rd-hl')[${i}];
  if (!el) return { has: false };
  const cs = getComputedStyle(el);
  return {
    has: true,
    text: (el.textContent || '').slice(0, 24),
    cls: el.className,
    bgColor: cs.backgroundColor,
    bgImage: cs.backgroundImage,
    bgSize: cs.backgroundSize,
    decoLine: cs.textDecorationLine,
    decoColor: cs.textDecorationColor,
    decoStyle: cs.textDecorationStyle,
    borderTop: cs.borderTopWidth + ' ' + cs.borderTopStyle + ' ' + cs.borderTopColor,
    boxDeco: cs.boxDecorationBreak || cs.webkitBoxDecorationBreak || '',
    emphasisStyle: cs.textEmphasisStyle,
    emphasisColor: cs.textEmphasisColor,
    emphasisPos: cs.textEmphasisPosition,
    textShadow: cs.textShadow,
    fontFamily: cs.fontFamily,
    inline: (el.getAttribute('style') || '').slice(0, 400),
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
 * 「用 demo 源开一本书并进正文」（`#254`/`#256`/`#260` 探针同一段，已验证）。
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

/** 设数字输入框的值并派发 `change`（`@change` 是原生事件；真实鼠标改数字不现实） */
const setNum = (sel, v) => evalJs(`(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return 'no-el';
  el.value = ${JSON.stringify(String(v))};
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return 'ok';
})()`);

/** 设下拉框的值并派发 `change`（`<select>` 的真实鼠标操作是「点开→选项」，这里直接驱动更稳） */
const setSelect = (sel, v) => evalJs(`(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return 'no-el';
  el.value = ${JSON.stringify(v)};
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

    /* ================= 前置：造一条高亮 ================= */
    console.log('\n【前置 造一条高亮并打开「样式」对话框】');
    const sel1 = await selectInPara(0, 0, 8);
    check(String(sel1).startsWith('ok'), '第 0 段选中 8 个字（' + sel1 + '）');
    check((await clickSelMenuBtn('高亮')) === 'ok', '选区菜单「高亮」可点');
    await sleep(700);
    const base = await readHlAt(0);
    check(base?.has === true, '正文里出现了高亮元素（' + JSON.stringify(base?.text) + '）');
    const time1 = await evalJs(`(window.__pinia._s.get('reader').currentChapterHighlights[0] || {}).time ?? 0`);
    check(!!(await waitFor(async () => await serverHl(time1), 8000)),
      '★ 防空转：服务端已有这条高亮（time=' + time1 + '）—— 否则「落库」无从谈起');

    /** 真实鼠标点第 `i` 条高亮（每次重新量坐标 —— 形状改过之后元素尺寸会变） */
    async function openActionBar(i = 0) {
      const p = await evalJs(`(() => {
        const el = document.querySelectorAll('.rd-content .rd-hl')[${i}];
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      if (!p) return 'no-hl';
      await clickAt(p.x, p.y);
      await sleep(350);
      return (await evalJs('!!document.querySelector("[data-hl-menu]")')) ? 'ok' : 'no-menu';
    }
    check((await openActionBar(0)) === 'ok', '★ **真实鼠标**点高亮 ⇒ 动作栏弹出');
    check((await clickSel('[data-hl-action="style"]')) === 'ok', '点动作栏「样式」');
    await sleep(600);
    check((await evalJs('!!document.querySelector("[data-hls-dlg]")')) === true, '样式对话框已打开');
    // 关掉可能挡路的 toast（4.2s 存活）；后面几步要点对话框底部的控件
    await sleep(4200);

    /* ================= A. 形状 6 项 + 预设 7 条 ================= */
    console.log('\n【A 形状恰好 6 项 · 预设恰好 7 条（对齐上游）】');
    const ui = await evalJs(`(() => {
      const shapes = [...document.querySelectorAll('[data-hls-shape]')].map((b) => (b.textContent || '').trim());
      const presets = document.querySelectorAll('[data-hls-preset]').length;
      const decos = ['strike', 'box', 'emphasis'].map((k) => !!document.querySelector('[data-hls-deco="' + k + '"]'));
      return { shapes, presets, decos, hasShadow: !!document.querySelector('[data-hls-shadow]'), hasFont: !!document.querySelector('[data-hls-font]') };
    })()`);
    check(ui?.shapes?.length === 6, '★ 形状恰好 6 项（实得 ' + JSON.stringify(ui?.shapes) + '）');
    check(JSON.stringify(ui?.shapes) === JSON.stringify(['矩形', '圆角', '胶囊', '马克笔', '下半', '基线带']),
      '★ 六项文案与顺序（实得 ' + JSON.stringify(ui?.shapes) + '）');
    check(ui?.presets === 7, '★ 预设恰好 7 条（上游 HighlightStyles.presets；实得 ' + ui?.presets + '）');
    check(JSON.stringify(ui?.decos) === JSON.stringify([true, true, true]), '删除线 / 方框 / 着重号 三个开关都在');
    check(ui?.hasShadow === true && ui?.hasFont === true, '阴影开关与字体下拉都在');

    /* ================= B. half / baseline：底色改走 background-image ================= */
    console.log('\n【B half / baseline：底色只能靠 background-image 的「一条带」】');
    const rect = await readHlAt(0); // 此刻是默认样式（rounded + 底色 ⇒ background-color 有值）
    check(/rgba?\(/.test(rect?.bgColor || '') && rect?.bgColor !== 'rgba(0, 0, 0, 0)',
      '起点：底色走 background-color（' + rect?.bgColor + '）');
    check(rect?.bgImage === 'none', '起点：没有 background-image（' + rect?.bgImage + '）');

    /**
     * ⚠️ **别拿「我拼进去的字符串」当 expected**：computed 会规范化 ——
     *   `to bottom` 被展开成显式停止点、`transparent` → `rgba(0, 0, 0, 0)`、
     *   双位置语法 `82% 96%` 被拆成两个停靠点。所以断言写成
     *   「第一个停靠点是全透明 + N% 处出现**某个**不透明色」这种**语义**形式
     *   （第一版把颜色写死成黄色 ⇒ 预设换成绿底后就误报 —— 探针自己骗自己）。
     */
    const isBandFrom = (img, pct) => new RegExp(
      'rgba\\(0,\\s*0,\\s*0,\\s*0\\)\\s*0px,\\s*rgba\\(0,\\s*0,\\s*0,\\s*0\\)\\s*' + pct + '%,'
      + '\\s*rgba\\(\\d+,\\s*\\d+,\\s*\\d+,\\s*[\\d.]+\\)\\s*' + pct + '%',
    ).test(img);

    /* ---- B-1 预设与形状联动：第 3 条预设就是「绿底下半」---- */
    check((await clickSel('[data-hls-preset="2"]')) === 'ok', '点第 3 条预设（绿底下半）');
    await sleep(600);
    const p3 = await readHlAt(0);
    check(/linear-gradient/.test(p3?.bgImage || '') && /105,\s*240,\s*174/.test(String(p3?.bgImage)),
      '★★ 预设里带的形状**真的生效**（绿底走 background-image 的带子；' + String(p3?.bgImage).slice(0, 80) + '）');
    check(String(p3?.cls).includes('rd-hl-shape-half'), '★ class 也是 half（' + p3?.cls + '）');

    /* ---- B-2 手动切 half ---- */
    check((await clickSel('[data-hls-shape="half"]')) === 'ok', '点「下半」形状');
    await sleep(500);
    const half = await readHlAt(0);
    check(String(half?.cls).includes('rd-hl-shape-half'), '★ class 变成 rd-hl-shape-half（' + half?.cls + '）');
    check(/linear-gradient/.test(half?.bgImage || ''),
      '★★ 底色改成 background-image 的 linear-gradient（' + half?.bgImage + '）');
    check(half?.bgColor === 'rgba(0, 0, 0, 0)', '★★ 且 background-color 为空 —— 否则会「铺满整块」把带子盖掉（' + half?.bgColor + '）');
    check(isBandFrom(String(half?.bgImage), 30), '★ 带子从 30% 起（上游 HALF = baseline - 0.5*textSize）');

    /* ---- B-3 baseline ---- */
    check((await clickSel('[data-hls-shape="baseline"]')) === 'ok', '点「基线带」形状');
    await sleep(500);
    const bl = await readHlAt(0);
    const blImg = String(bl?.bgImage || '');
    check(String(bl?.cls).includes('rd-hl-shape-baseline') && /82%/.test(blImg) && /96%/.test(blImg),
      '★★ 基线带 = 82%~96% 的一条细带（' + blImg.slice(0, 100) + '）');
    check(isBandFrom(blImg, 82), '★ 带子从 82% 起（上游 BASELINE = baseline + dp）');

    // ★ 防空转：切回矩形 ⇒ background-image 必须消失、background-color 必须回来
    check((await clickSel('[data-hls-shape="rectangle"]')) === 'ok', '切回「矩形」');
    await sleep(500);
    const back = await readHlAt(0);
    check(back?.bgImage === 'none' && /rgba?\(/.test(back?.bgColor || '') && back?.bgColor !== 'rgba(0, 0, 0, 0)',
      '★ 防空转：矩形时 background-image=none 且 background-color 有值（' + back?.bgImage + ' / ' + back?.bgColor + '）');

    /* ================= C. 删除线带色 + 与下划线解耦 ================= */
    console.log('\n【C ★★ 删除线带色，且与下划线颜色互不干扰】');
    check((await clickSel('[data-hls-deco="strike"]')) === 'ok', '开「删除线」');
    await sleep(400);
    check((await clickSel('[data-hls-deco-swatch="strike:#9e9e9e"]')) === 'ok', '给删除线选灰色 #9e9e9e');
    await sleep(500);
    const st = await readHlAt(0);
    check(/linear-gradient\(rgb\(158,\s*158,\s*158\)/.test(st?.bgImage || ''),
      '★ 删除线 = 一层灰色 gradient（' + String(st?.bgImage).slice(0, 70) + '）');
    check(!String(st?.decoLine).includes('line-through'), '★★ text-decoration-line **不含** line-through（删除线已不走 text-decoration）');

    // 再开一条红色波浪下划线 ⇒ 两色必须并存，不能互相盖
    await clickSel('[data-hls-ul-kind="wavy"]');
    await sleep(400);
    await clickSel('[data-hls-ul-color="#e53935"]');
    await sleep(600);
    const both = await readHlAt(0);
    const bothImg = String(both?.bgImage || '');
    check(/wavy/.test(String(both?.decoStyle)) && String(both?.decoLine || '').includes('underline'),
      '下划线是波浪（' + both?.decoStyle + ' / ' + both?.decoLine + '）');
    check(/rgb\(229,\s*57,\s*53\)/.test(String(both?.decoColor)), '★★ 下划线用自己的红 #e53935（' + both?.decoColor + '）');
    check(/rgb\(158,\s*158,\s*158\)/.test(bothImg), '★★ 删除线**仍然是灰**（' + bothImg.slice(0, 80) + '）');
    check(!/rgb\(229,\s*57,\s*53\)[\s\S]*rgb\(229,\s*57,\s*53\)[\s\S]*rgb\(158/.test(bothImg) && bothImg.split('linear-gradient').length === 2,
      '★ 两层各自只有一层 gradient（层数 = ' + (bothImg.split('linear-gradient').length - 1) + '）');
    // ★ 此刻「删除线 + 下划线」**同时**存在 ⇒ 顺手查一次服务端：两条通道不能互相覆盖
    const srvBoth = await waitFor(async () => {
      const x = await serverHl(time1);
      if (!x) return null;
      const st = JSON.parse(x.style || '{}');
      return (st.strike && st.underline) ? st : null;
    }, 10000);
    check(!!srvBoth, '★★ 服务端那条高亮里**删除线与下划线并存**（' + JSON.stringify(srvBoth && { strike: srvBoth.strike, underline: srvBoth.underline }) + '）');

    /* ================= D. 方框着重框 ================= */
    console.log('\n【D box：1.5px 实线框 + box-decoration-break: clone】');
    check((await clickSel('[data-hls-deco="box"]')) === 'ok', '开「方框」');
    await sleep(400);
    check((await clickSel('[data-hls-deco-swatch="box:#1e88e5"]')) === 'ok', '方框选蓝 #1e88e5');
    await sleep(500);
    const box = await readHlAt(0);
    /**
     * ★ 两层断言，因为**computed 的 border-width 会被取整**：
     *   ① inline style 里必须是 `1.5px solid #1e88e5`（我写进去的 = 上游 `defaultStrokeWidth`）；
     *   ② computed 必须真的画了实线框（DPR=1 下 Chrome 把 1.5px 取整成 1px ⇒ 不能拿它当「等于 1.5px」的证据）。
     */
    check(/border:\s*1\.5px solid/.test(String(box?.inline)),
      '★ inline 写的是 `border: 1.5px solid …`（上游 defaultStrokeWidth）');
    const dpr = await evalJs('window.devicePixelRatio');
    check(/^\d(\.\d+)?px solid rgb\(30,\s*136,\s*229\)$/.test(String(box?.borderTop)),
      '★ computed 真的画了实线蓝框（DPR=' + dpr + ' ⇒ 实得 ' + box?.borderTop + '）');
    check(String(box?.boxDeco) === 'clone', '★★ box-decoration-break = clone（跨行每行画整框；实得 ' + box?.boxDeco + '）');

    /* ================= E. 着重号与下划线互斥 ================= */
    console.log('\n【E ★★ emphasis 与 underline 互斥（上游 TextColumn.kt:95）】');
    // 此刻有下划线 ⇒ 对话框里着重号开关必须是 disabled，且正文没有 text-emphasis
    const emBlockedUi = await evalJs(`(() => {
      const cb = document.querySelector('[data-hls-deco="emphasis"]');
      return { disabled: !!cb && cb.disabled, hint: !!document.querySelector('[data-hls-emphasis-blocked]') };
    })()`);
    check(emBlockedUi?.disabled === true, '★ 有下划线时「着重号」开关被禁用（不是「点了没反应」）');
    check(emBlockedUi?.hint === true, '★ 且给出说明文案');
    const emWithUl = await readHlAt(0);
    check(String(emWithUl?.emphasisStyle) === 'none', '★ 正文 text-emphasis-style = none（' + emWithUl?.emphasisStyle + '）');

    // 关掉下划线 ⇒ 开关解禁、着重号可开且真的画出来
    check((await clickSel('[data-hls-ul-kind="null"]')) === 'ok', '下划线选「无」');
    await sleep(500);
    const emFree = await evalJs(`(() => {
      const cb = document.querySelector('[data-hls-deco="emphasis"]');
      return { disabled: !!cb && cb.disabled };
    })()`);
    check(emFree?.disabled === false, '★ 无下划线后开关解禁');
    check((await clickSel('[data-hls-deco="emphasis"]')) === 'ok', '开「着重号」');
    await sleep(400);
    check((await clickSel('[data-hls-deco-swatch="emphasis:#e53935"]')) === 'ok', '着重号选红 #e53935');
    await sleep(600);
    const em = await readHlAt(0);
    check(/dot/.test(String(em?.emphasisStyle)), '★★ 正文 text-emphasis-style 含 dot（' + em?.emphasisStyle + '）');
    check(/rgb\(229,\s*57,\s*53\)/.test(String(em?.emphasisColor)), '★ 着重号颜色用自己的红（' + em?.emphasisColor + '）');
    check(/under/.test(String(em?.emphasisPos)), '★ 位置在字下（中文着重号；' + em?.emphasisPos + '）');

    /* ================= F. 文字阴影 / 外发光 ================= */
    console.log('\n【F shadow：外发光 = 偏移归 0，且数值真的被消费】');
    const noShadow = await readHlAt(0);
    check(String(noShadow?.textShadow) === 'none', '起点：没有阴影（' + noShadow?.textShadow + '）');
    check((await clickSel('[data-hls-shadow]')) === 'ok', '开「文字阴影」');
    await sleep(500);
    const sh1 = await readHlAt(0);
    check(/[-\d.]+px [-\d.]+px [-\d.]+px/.test(String(sh1?.textShadow)),
      '★ 产出 text-shadow（默认 2/2/3；实得 ' + sh1?.textShadow + '）');
    check((await clickSel('[data-hls-shadow-glow]')) === 'ok', '点「外发光」（偏移归 0）');
    await sleep(500);
    const sh2 = await readHlAt(0);
    check(/^rgb\([^)]+\) 0px 0px /.test(String(sh2?.textShadow)) || / 0px 0px /.test(String(sh2?.textShadow)),
      '★★ 外发光 = 0px 0px（（实得 ' + sh2?.textShadow + '））');
    check((await setNum('[data-hls-shadow-radius]', 8)) === 'ok', '把「模糊」改成 8');
    await sleep(500);
    const sh3 = await readHlAt(0);
    check(/8px/.test(String(sh3?.textShadow)), '★ 模糊值真的跟着变（证明这条声明被 CSS 消费，不是死字符串；实得 ' + sh3?.textShadow + '）');
    // ★ 防空转：关掉 ⇒ none
    check((await clickSel('[data-hls-shadow]')) === 'ok', '关掉「文字阴影」');
    await sleep(500);
    check(String((await readHlAt(0))?.textShadow) === 'none', '★ 防空转：关掉后 text-shadow = none');

    /* ================= G. 字体 ================= */
    console.log('\n【G 字体：本仓是字体族（上游是字体文件）】');
    const font0 = await readHlAt(0);
    check((await setSelect('[data-hls-font]', '"Kaiti SC","KaiTi","STKaiti",serif')) === 'ok', '字体选「楷体」');
    await sleep(500);
    const font1 = await readHlAt(0);
    check(/Kaiti|KaiTi|STKaiti/i.test(String(font1?.fontFamily)), '★ 正文 font-family 含楷体族（' + font1?.fontFamily + '）');
    check(String(font1?.fontFamily) !== String(font0?.fontFamily), '★ 与改之前不同（否则「改了没变」）');
    check((await setSelect('[data-hls-font]', '')) === 'ok', '字体选「跟随正文」');
    await sleep(500);
    const font2 = await readHlAt(0);
    check(!/Kaiti|KaiTi|STKaiti/i.test(String(font2?.fontFamily)),
      '★ 防空转：回到跟随正文后不再含楷体（' + font2?.fontFamily + '）');

    /* ================= H. 落库 ================= */
    console.log('\n【H 改动真的写进服务端那条高亮】');
    const srv = await waitFor(async () => {
      const x = await serverHl(time1);
      if (!x) return null;
      const st = JSON.parse(x.style || '{}');
      return (st.box || st.emphasis || st.strike) ? st : null;
    }, 10000);
    check(!!srv, '★ 服务端那条高亮的 style 已含新通道（' + JSON.stringify(srv).slice(0, 200) + '）');
    check(!!srv?.strike && typeof srv.strike === 'object' && srv.strike.color === '#9e9e9e',
      '★ 删除线以**对象形态**落库（不再是 #256 的布尔；' + JSON.stringify(srv?.strike) + '）');
    check(srv?.box?.color === '#1e88e5', '方框色落库（' + JSON.stringify(srv?.box) + '）');
    check(!!srv?.emphasis, '着重号落库（' + JSON.stringify(srv?.emphasis) + '）');
    // ⚠️ 这里**不**断言 underline —— E 段为了验证互斥把下划线关掉了（此刻它是 null），
    //    所以「两者并存」要另找时机校验（见 C 段之后）

    /* ================= 汇总 ================= */
    console.log('\n===== 结果 =====');
    console.log('通过 ' + pass + ' / 失败 ' + fail + (skipped ? ' / 跳过 ' + skipped : ''));
    console.log('（临时实例数据目录：' + TMP + '）');
    process.exitCode = fail ? 1 : 0;
  } finally {
    try { ws?.close(); } catch {}
    try { chrome.kill(); } catch {}
    try { server.kill(); } catch {}
  }
}

main().catch((e) => { console.error('探针自身出错：', e); process.exitCode = 2; });
