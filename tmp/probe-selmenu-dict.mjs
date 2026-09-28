/**
 * 阅读界面两处调整的端到端验证（CDP 真鼠标）：
 *  1) 选中文字菜单：**拖选中不弹 → 鼠标松开才弹**，且贴在**选区上方**、不吃文字（`user-select:none`）；
 *     ★ 并回归「在正文里拖选、松开时落到浮层背景 ⇒ 阅读界面不再被误关闭」（本轮修的另一个 bug）。
 *  2) 字典窗：尺寸取原**一半** + **多 tab「点一个查一个」**（打开只发 1 个请求；点过的 tab 复用缓存）。
 *
 * 用法：APP=http://127.0.0.1:3000 node tmp/probe-selmenu-dict.mjs
 *
 * 手法要点：
 *  · 选区必须是**真鼠标拖出来**的（`Input.dispatchMouseEvent` mousePressed→moved→released）——
 *    程序性 `range.addRange` 不会走「拖拽中」这条路径，测不出「拖动中就弹菜单」这个 bug；
 *  · 字典「发了几次请求」只能靠 **CDP 网络事件**数 `/api/dict/query`（界面看不出）。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9271;
const APP = process.env.APP ?? 'http://127.0.0.1:3000';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
/** 每次 /api/dict/query 请求都记一笔（判「点一个查一个」的唯一硬证据） */
const dictCalls = [];
const send = (method, params = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} :: ${r.exceptionDetails.exception?.description}`);
  return r.result?.value;
}
let pass = 0; let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass += 1; console.log(`  ✅ ${msg}`); } else { fail += 1; console.log(`  ❌ ${msg}`); }
};
const waitFor = async (expr, ms) => {
  for (let i = 0; i < ms / 100; i += 1) {
    if (await evaluate(expr).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
const shot = async (name) => {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/${name}.png`, Buffer.from(s.data, 'base64'));
};
const mouseAt = (type, x, y, buttons) => send('Input.dispatchMouseEvent', {
  type, x, y, button: 'left', buttons, clickCount: 1,
});

try {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Network.requestWillBeSent') {
      const u = m.params.request.url;
      if (u.includes('/api/dict/query')) dictCalls.push(Date.now());
    }
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    }
  };
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });

  /** 打开书院第一本书的详情 → 点第一个非卷章节进入正文（与 probe-reader-ui 同一套路） */
  async function openFirstChapter() {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/books` });
      let cards = 0;
      for (let i = 0; i < 600; i += 1) {
        cards = await evaluate(`document.querySelectorAll('.pcard').length`).catch(() => 0);
        if (cards > 0) break;
        await sleep(100);
      }
      if (!cards) continue;
      await evaluate(`(() => { const c = document.querySelector('.pcard'); if (c) (c.querySelector('.poster-wrap') || c).click(); return 1; })()`);
      for (let i = 0; i < 600; i += 1) {
        const n = await evaluate(`document.querySelectorAll('.se-mask .rd-ch').length`).catch(() => 0);
        if (n > 0) break;
        await sleep(100);
      }
      await evaluate(`document.querySelectorAll('.se-mask .rd-ch')[0]?.click()`);
      for (let i = 0; i < 600; i += 1) {
        const ok = await evaluate(`!!document.querySelector('.se-mask .rd-content p')`).catch(() => false);
        if (ok) return true;
        await sleep(100);
      }
    }
    return false;
  }

  console.log('===== 准备：进入正文 =====');
  const ready = await openFirstChapter();
  check(ready, '已进入正文视图（.rd-content 有段落）');
  if (!ready) {
    console.log(`\n===== 结果：pass=${pass} fail=${fail}（站点波动，未进入正文）=====`);
    process.exit(1);
  }
  await sleep(800);

  // ===================== ① 选中菜单 =====================
  console.log('\n===== ① 选中文字菜单：拖选中不弹 / 松开才弹 / 贴选区上方 =====');
  /** 取第 2 段的「左中 → 右中」两个点，尽量横跨整行以稳定产生选区 */
  const pts = await evaluate(`(() => {
    const ps = [...document.querySelectorAll('.se-mask .rd-content p')];
    const p = ps[1] ?? ps[0];
    if (!p) return null;
    const r = p.getBoundingClientRect();
    return { x1: Math.round(r.left + 6), y1: Math.round(r.top + 6), x2: Math.round(r.right - 6), y2: Math.round(r.top + 8), pr: Math.round(r.width) };
  })()`);
  console.log('  拖选坐标:', JSON.stringify(pts));
  check(!!pts, '取到第 2 段作为拖选对象');

  // 真鼠标拖选：按下 → 分步移动 → **移动过程中先看菜单在不在** → 松开
  await mouseAt('mouseMoved', pts.x1, pts.y1, 0);
  await mouseAt('mousePressed', pts.x1, pts.y1, 1);
  for (let i = 1; i <= 6; i += 1) {
    await mouseAt('mouseMoved', Math.round(pts.x1 + ((pts.x2 - pts.x1) * i) / 6), pts.y2, 1);
    await sleep(35);
  }
  const during = await evaluate(`(() => ({
    menu: !!document.querySelector('.rd-selmenu'),
    sel: String(window.getSelection()?.toString() ?? '').trim().slice(0, 14),
  }))()`);
  console.log('  拖动中:', JSON.stringify(during));
  check(during.menu === false, `拖选过程中**菜单不出现**（选区已形成：${JSON.stringify(during.sel)}）`);

  await mouseAt('mouseReleased', pts.x2, pts.y2, 0);
  /**
   * ★★ 量**首帧**位置：只等 25ms（远小于入场动画 100ms）。
   * 旧实现给菜单套了全局 `fadein`，而它的关键帧带 `transform`（`translateY(6px)` → `none`），
   * 动画期间**覆盖**了菜单自己的 `translate(-50%, calc(-100% - 8px))` ⇒ 菜单先画在「鼠标右侧」，
   * 动画结束才"跳"回选区上方。这里就是钉住这个跳动。
   */
  const MEASURE = `(() => {
    const m = document.querySelector('.rd-selmenu');
    const sel = window.getSelection();
    if (!m) return null;
    const mr = m.getBoundingClientRect();
    const sr = sel && sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
    return {
      left: Math.round(mr.left), top: Math.round(mr.top), bottom: Math.round(mr.bottom),
      userSelect: getComputedStyle(m).userSelect, below: m.classList.contains('below'),
      selTop: sr ? Math.round(sr.top) : null, selBottom: sr ? Math.round(sr.bottom) : null,
      inViewport: mr.left >= 0 && mr.right <= window.innerWidth && mr.top >= 0,
      text: String(sel ? sel.toString() : '').trim().slice(0, 20),
    };
  })()`;
  await sleep(25);
  const early = await evaluate(MEASURE);
  await sleep(350);
  const after = await evaluate(MEASURE);
  console.log('  首帧(25ms):', JSON.stringify(early));
  console.log('  稳定后(375ms):', JSON.stringify(after));
  check(!!early, '菜单在 25ms 内已渲染（可量首帧）');
  check(!!early && early.selTop !== null && early.bottom <= early.selTop + 1,
    `**首帧位置就在选区上方**（菜单底边 ${early?.bottom} ≤ 选区顶边 ${early?.selTop}）—— 没有"先在鼠标右侧再跳"`);
  check(!!early && !!after && Math.abs(early.left - after.left) <= 1 && Math.abs(early.top - after.top) <= 1,
    `位置前后一致（首帧 ${early?.left},${early?.top} → 稳定 ${after?.left},${after?.top}）：不跳动`);
  check(after.below === false, '菜单位于**选区上方**（below 类未启用）');
  check(after.selTop !== null && after.bottom <= after.selTop + 1,
    `菜单底边 ${after.bottom} ≤ 选区顶边 ${after.selTop}（不再压在光标/选区上）`);
  check(after.inViewport === true, '菜单完整落在视口内（左右不越界）');
  check(after.userSelect === 'none', '菜单 `user-select: none` —— 拖过菜单不会把「复制/全选…」选进选区');
  await shot('reader-selmenu-above');

  // 菜单显示时点「顶部工具栏按钮」⇒ 菜单不该再冒出来（用户可感知的正确行为）
  const tocBtn = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /目录/.test(x.textContent));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  check(!!tocBtn, '找到顶部「☰ 目录」按钮');
  await mouseAt('mouseMoved', tocBtn.x, tocBtn.y, 0);
  await mouseAt('mousePressed', tocBtn.x, tocBtn.y, 1);
  await mouseAt('mouseReleased', tocBtn.x, tocBtn.y, 0);
  await sleep(500);
  const afterBtn = await evaluate(`(() => ({
    menu: !!document.querySelector('.rd-selmenu'),
    side: !!document.querySelector('.rd-side'),
  }))()`);
  console.log('  点顶部按钮后:', JSON.stringify(afterBtn));
  // 三种机制任一都算对：mousedown 先收起 / 选区被清 / mouseup 落在按钮上不弹（本轮加的那道闸门）
  check(afterBtn.menu === false, '点顶部工具栏按钮后菜单没有再次冒出（且目录浮层正常打开）');
  await evaluate(`(() => { const b = [...document.querySelectorAll('.rd-side button')].find((x) => /✕/.test(x.textContent)); b?.click(); return 1; })()`);
  await sleep(400);

  // ===================== ② 误关闭回归 =====================
  console.log('\n===== ② 回归：拖选松手落到浮层背景 ⇒ 阅读界面**不该**被关闭 =====');
  const opened = await evaluate(`!!document.querySelector('.se-mask')`);
  check(opened, '前置：阅读浮层是打开的');
  const bounds = await evaluate(`(() => {
    const panel = document.querySelector('.se-panel');
    const r = panel.getBoundingClientRect();
    return { panelLeft: Math.round(r.left), panelTop: Math.round(r.top) };
  })()`);
  const bgX = Math.max(4, Math.round(bounds.panelLeft / 2)); // 面板左侧的遮罩空白区
  const bgY = 300;
  await mouseAt('mouseMoved', pts.x1, pts.y1, 0);
  await mouseAt('mousePressed', pts.x1, pts.y1, 1);
  await mouseAt('mouseMoved', Math.round((pts.x1 + bgX) / 2), 200, 1);
  await mouseAt('mouseMoved', bgX, bgY, 1);
  await sleep(120);
  await mouseAt('mouseReleased', bgX, bgY, 0);
  await sleep(500);
  const stillOpen = await evaluate(`!!document.querySelector('.se-mask')`);
  check(stillOpen, `拖选结束时鼠标落在背景（x=${bgX}，面板左边界 ${bounds.panelLeft}）⇒ 浮层**仍在**（旧代码会在这里被关掉）`);

  // 对照组：真的「按在背景上点一下」必须能关（不能把关闭功能改坏）
  await mouseAt('mouseMoved', bgX, bgY, 0);
  await mouseAt('mousePressed', bgX, bgY, 1);
  await mouseAt('mouseReleased', bgX, bgY, 0);
  await sleep(500);
  const closedByClick = await evaluate(`!document.querySelector('.se-mask')`);
  check(closedByClick, '对照组：在背景上**按下并松开**（同一点）⇒ 浮层正常关闭（关闭功能没被改坏）');

  // ===================== ③ 字典窗：尺寸 + 多 tab 逐个查 =====================
  console.log('\n===== ③ 字典窗：一半尺寸 + 点一个查一个 =====');
  check(await openFirstChapter(), '重新进入正文（为字典测试）');
  await sleep(800);
  const dictCount = await evaluate(`(() => {
    const raw = localStorage.getItem('yuedu-dict-rules');
    const arr = raw ? JSON.parse(raw) : null;
    const rules = Array.isArray(arr) && arr.length ? arr : null;
    return { enabled: rules ? rules.filter((r) => r.enabled !== false).length : 3, persisted: !!rules };
  })()`);
  console.log('  启用的字典条数:', JSON.stringify(dictCount));

  // 造一个选区并打开字典
  await evaluate(`(() => {
    const content = document.querySelector('.se-mask .rd-content');
    const p = content.querySelectorAll('p')[1] ?? content.querySelector('p');
    const node = p.firstChild;
    const range = document.createRange();
    range.setStart(node, 0); range.setEnd(node, 3);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    return 1;
  })()`);
  await sleep(400);
  const beforeOpen = dictCalls.length;
  await evaluate(`(() => { const b = [...document.querySelectorAll('.rd-selmenu button')].find((x) => x.textContent.trim() === '字典'); b?.click(); return 1; })()`);
  await waitFor(`!!document.querySelector('.rd-dict')`, 6000);
  await sleep(900);
  const d0 = await evaluate(`(() => {
    const d = document.querySelector('.rd-dict');
    if (!d) return null;
    const panel = document.querySelector('.se-panel');
    const r = d.getBoundingClientRect(); const pr = panel.getBoundingClientRect();
    // ⚠️ .rd-dtab 也用在「↻ 重查」按钮上 ⇒ 统计 tab 必须**只数带 .rd-dtab-nm 的**（否则多算 1）
    //   （★ 这条注释原来写了反引号 ⇒ 把 evaluate 的模板串截断，报 ReferenceError: dtab is not defined）
    const tabs = [...d.querySelectorAll('.rd-dtab')].filter((b) => b.querySelector('.rd-dtab-nm')).map((b) => ({
      name: b.querySelector('.rd-dtab-nm')?.textContent.trim() ?? b.textContent.trim(),
      on: b.classList.contains('on'), done: b.classList.contains('done'),
      st: b.querySelector('.rd-dtab-st')?.textContent.trim() ?? null,
    }));
    return {
      w: Math.round(r.width), h: Math.round(r.height), panelH: Math.round(pr.height),
      word: d.querySelector('.rd-dict-head strong')?.textContent.trim() ?? '',
      tabs, body: (d.querySelector('.rd-dict-body')?.textContent ?? '').replace(/\\s+/g, ' ').trim().slice(0, 60),
    };
  })()`);
  console.log('  字典窗:', JSON.stringify(d0));
  const openedCalls = dictCalls.length - beforeOpen;
  check(!!d0, '字典窗已打开');
  check(d0.w <= 400, `宽度已减半：${d0.w}px ≤ 400（原 min(760px,94vw)）`);
  check(d0.h <= Math.round(d0.panelH * 0.45), `高度已减半：${d0.h}px ≤ 42% 浮层高（${d0.panelH}px）`);
  check(d0.tabs.filter((t) => t.on).length === 1, `tab 条只有一个选中态（当前：${d0.tabs.find((t) => t.on)?.name}）`);
  check(d0.tabs.length === dictCount.enabled, `tab 数 = 启用字典数 ${d0.tabs.length}`);
  check(openedCalls === 1, `打开字典窗**只发 1 个** /api/dict/query（实际 ${openedCalls}）—— 不再一次全部发起`);
  const idleTabs = d0.tabs.filter((t) => t.st === null).length;
  check(idleTabs >= Math.max(0, d0.tabs.length - 1), `其余 ${idleTabs} 个 tab 仍是「未查询」状态（无 ✓/! 标记）`);
  await shot('reader-dict-tabs');

  // 点第 2 个 tab ⇒ 只再发 1 个
  const t1 = await evaluate(`(() => {
    const bs = [...document.querySelectorAll('.rd-dict .rd-dtab')].filter((b) => b.querySelector('.rd-dtab-nm'));
    const b = bs[1]; if (!b) return null; b.click();
    return b.querySelector('.rd-dtab-nm').textContent.trim();
  })()`);
  await sleep(1200);
  const calls2 = dictCalls.length - beforeOpen;
  check(t1 !== null && calls2 === 2, `点第 2 个 tab（${t1}）⇒ 只再发 1 个请求（累计 ${calls2}）`);

  // 回到第 1 个 tab 再切回第 2 个 ⇒ 不应再发（缓存）
  await evaluate(`(() => { const bs = [...document.querySelectorAll('.rd-dict .rd-dtab')].filter((b) => b.querySelector('.rd-dtab-nm')); bs[0]?.click(); return 1; })()`);
  await sleep(400);
  await evaluate(`(() => { const bs = [...document.querySelectorAll('.rd-dict .rd-dtab')].filter((b) => b.querySelector('.rd-dtab-nm')); bs[1]?.click(); return 1; })()`);
  await sleep(800);
  const calls3 = dictCalls.length - beforeOpen;
  check(calls3 === 2, `来回切 tab 不重复请求（累计仍 ${calls3}）—— 已查过的复用缓存`);

  // ↻ 重查 ⇒ +1
  await evaluate(`(() => { document.querySelector('.rd-dict .rd-dtab.retry')?.click(); return 1; })()`);
  await sleep(1200);
  const calls4 = dictCalls.length - beforeOpen;
  check(calls4 === 3, `点「↻」强制重查当前字典 ⇒ 再发 1 个（累计 ${calls4}）`);

  const d1 = await evaluate(`(() => {
    const d = document.querySelector('.rd-dict');
    const on = d?.querySelector('.rd-dtab.on .rd-dtab-nm')?.textContent.trim() ?? null;
    const body = (d?.querySelector('.rd-dict-body')?.textContent ?? '').replace(/\\s+/g, ' ').trim();
    return { on, hasMs: /\\d+ms/.test(body), err: /None|Traceback|Error/.test(body), head: body.slice(0, 80) };
  })()`);
  console.log('  当前 tab 结果:', JSON.stringify(d1));
  check(d1.on !== null, `tab 切换后正文跟随（当前 ${d1.on}，含耗时 = ${d1.hasMs}）`);
  await shot('reader-dict-result');

  // ===================== ④ 字典排序：撞号也能移动（内置也不固定） =====================
  console.log('\n===== ④ 字典排序：撞号也能移动、内置三条也不固定 =====');
  /**
   * 造用户现场：内置三条 sortNumber = 0/1/2，新导入的「汉典」也带 0（Legado 导出的 JSON 常这样）。
   * 旧实现是「对调相邻两条的 sortNumber」⇒ 交换两个相同的值 = 没动（用户报「汉典无法排序」）。
   */
  const RULES = [
    { name: '海词中文', urlRule: 'https://hanyu.dict.cn/{{key}}', showRule: '', enabled: true, sortNumber: 0 },
    { name: '海词英文', urlRule: 'https://apii.dict.cn/mini.php?q={{key}}', showRule: '', enabled: true, sortNumber: 1 },
    { name: '有道', urlRule: 'https://m.youdao.com/translate', showRule: '', enabled: true, sortNumber: 2 },
    { name: '汉典', urlRule: 'https://www.zdic.net/hans/{{key}}', showRule: '', enabled: true, sortNumber: 0 },
  ];
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/dict` });
  await waitFor(`!!document.querySelector('#app')`, 20000);
  await evaluate(`localStorage.setItem('yuedu-dict-rules', ${JSON.stringify(JSON.stringify(RULES))}); 1`);
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/dict` });
  check(await waitFor(`document.querySelectorAll('.dict-row').length === 4`, 20000), '字典页渲染 4 条规则（3 内置 + 1 导入）');

  const names = () => evaluate(`[...document.querySelectorAll('.dict-row .dict-name')].map((x) => x.textContent.trim())`);
  const sorts = () => evaluate(`JSON.parse(localStorage.getItem('yuedu-dict-rules') || '[]').map((r) => r.name + ':' + r.sortNumber)`);
  const clickDir = (dictName, dir) => evaluate(`(() => {
    const row = [...document.querySelectorAll('.dict-row')].find((x) => x.querySelector('.dict-name') && x.querySelector('.dict-name').textContent.trim() === ${JSON.stringify(dictName)});
    if (!row) return 'no-row';
    const b = [...row.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(dir)});
    if (!b) return 'no-btn';
    if (b.disabled) return 'disabled';
    b.click(); return 'ok';
  })()`);

  const n0 = await names();
  const s0 = await sorts();
  console.log('  初始顺序:', JSON.stringify(n0));
  console.log('  初始 sortNumber:', JSON.stringify(s0));
  check(n0.indexOf('汉典') === 1, `撞号的「汉典」(sortNumber=0) 与「海词中文」并列，初始在第 ${n0.indexOf('汉典') + 1} 位`);

  const r1 = await clickDir('汉典', '↑');
  await sleep(400);
  const n1 = await names();
  console.log('  点「汉典 ↑」后:', JSON.stringify(n1));
  check(r1 === 'ok' && n1[0] === '汉典', `新导入的「汉典」**能上移**到第 1 位（旧实现点 ↑ 顺序不变：${JSON.stringify(n0)}）`);
  const nums = await evaluate(`JSON.parse(localStorage.getItem('yuedu-dict-rules') || '[]').map((r) => r.sortNumber).sort((a, b) => a - b)`);
  check(JSON.stringify(nums) === JSON.stringify([0, 1, 2, 3]), `sortNumber 被**重新编号为 0,1,2,3**（实际 ${JSON.stringify(nums)}）`);

  // 内置字典同样可移动（用户要求「默认字典也不固定排序」）
  const r2 = await clickDir('海词英文', '↓');
  await sleep(400);
  const n2 = await names();
  console.log('  点「海词英文 ↓」后:', JSON.stringify(n2));
  check(r2 === 'ok' && n2.indexOf('海词英文') === n1.indexOf('海词英文') + 1,
    `内置的「海词英文」也能下移一位（位次 ${n1.indexOf('海词英文')} → ${n2.indexOf('海词英文')}：${JSON.stringify(n2)}）`);

  // 到顶/到底的方向按钮应置灰（区分「已到头」与「点不动」）
  const edge = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.dict-row')];
    const first = rows[0].querySelectorAll('button');
    const last = rows[rows.length - 1].querySelectorAll('button');
    const up = (bs) => [...bs].find((x) => x.textContent.trim() === '↑');
    const down = (bs) => [...bs].find((x) => x.textContent.trim() === '↓');
    return { firstUp: up(first)?.disabled, lastDown: down(last)?.disabled };
  })()`);
  check(edge.firstUp === true && edge.lastDown === true, `首行的 ↑ 与末行的 ↓ 均已置灰（${JSON.stringify(edge)}）`);

  // 顺序落盘：刷新页面后保持
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/dict` });
  await waitFor(`document.querySelectorAll('.dict-row').length === 4`, 20000);
  const n3 = await names();
  check(JSON.stringify(n3) === JSON.stringify(n2), `刷新后顺序保持（${JSON.stringify(n3)}）`);
  await shot('dict-sort');

  console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
  process.exitCode = fail ? 1 : 0;
} catch (e) {
  console.error('探针异常:', e);
  process.exitCode = 2;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
