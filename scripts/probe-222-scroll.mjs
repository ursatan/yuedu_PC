/**
 * `#222` 滚动模式：滚动条贴**浏览器窗口右缘** + 左右箭头翻章 —— 浏览器级验收。
 *
 * ## 为什么判据是「几何」而不是「看起来」
 * 「滚动条贴右缘」这件事很容易做成「看起来差不多」：容器限宽 1100px、窗口 1440px，
 * 肉眼分不出 340px 的差别。所以判据直接量：
 *  · `.se-body`（滚动容器）的 **right 边与窗口 right 边的差 ≤ 2px**；
 *  · 且它的宽度 **> 1000px**（否则「贴边」只是因为容器本来就窄）。
 * ★ 同时断言「内容仍然限宽居中」—— 只做前者的话，页面会变成一行字横跨 2000px。
 *
 * ## 覆盖
 *   A. 正文视图：滚动容器满宽贴右缘
 *   B. 正文 / 页眉 / 页脚 限宽居中（可读宽度不拉爆）
 *   C. 左右箭头翻章（滚动模式的语义）
 *   D. 详情视图**不受影响**（卡片式布局仍然窄）
 *   E. 回归：页眉仍固定悬浮
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9363);
const APP = process.env.APP ?? 'http://127.0.0.1:3429';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass++; console.log('  ✅', msg); } else { fail++; console.log('  ❌', msg); }
};

const FILE_NAME = '滚动条验证.txt';
const FIX = path.resolve('tmp/probe222');
fs.mkdirSync(FIX, { recursive: true });
const TXT = path.join(FIX, FILE_NAME);
/** ★ 必须有**至少 3 章**，而且每章正文要**足够长**：
 *  - 只有 1 章时「→ 下一章」无处可去（`chapterIdx < lastIdx` 为假），
 *    而「← 上一章」在第 1 章上又恒真 ⇒ 两条一起看只会得到「一真一假」的假象；
 *  - 每章太短（< 1000 字符）时，`pickTocRule`（照抄上游 `TxtTocRule.analyze`）会把匹配行
 *    判成**误匹配**（目录行/页眉）⇒ 规则不适用 ⇒ 走「按长度兜底」只出 1 章。
 *    实测：每章 5 段（全书 1223 字）→ 1 章；每章 20 段（4856 字）→ 3 章。
 *    ⇒ 探针数据必须按后者造，否则验的其实是「目录兜底」，不是翻章。
 */
function makeTxt() {
  const filler = '这是用来把这一段撑到足够长的填充文字，让本章正文超过一千字符的判定门槛。';
  const body = [];
  for (let c = 1; c <= 3; c += 1) {
    body.push(`第${c}章 标题${c}`);
    for (let i = 1; i <= 20; i += 1) body.push(`第${c}章第${i}段。${filler}${filler}`);
  }
  fs.writeFileSync(TXT, body.join('\n') + '\n', 'utf8');
  return TXT;
}

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0; const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result?.value;
}
const nav = async (hash, ms = 4200) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
const clickText = (scope, re) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(scope)})]
    .find((x) => new RegExp(${JSON.stringify(re)}).test((x.textContent || '')));
  if (!el) return 'not-found';
  el.click();
  return 'ok';
})()`);
async function waitFor(fn, ms = 25_000, step = 250) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}
const getJson = async (p) => (await fetch(`${APP}${p}`)).json();
/** 按一个键（用 CDP 真实按键，而不是 `dispatchEvent` 合成 —— 合成事件不带 `keyCode`，很多控件不认） */
async function pressKey(key) {
  const map = { ArrowRight: 39, ArrowLeft: 37, PageDown: 34, PageUp: 33 };
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', {
      type, key, code: key, windowsVirtualKeyCode: map[key], nativeVirtualKeyCode: map[key],
    });
  }
}

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  if (!info) throw new Error('chrome 未就绪');
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('DOM.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });

  const txt = makeTxt();
  for (const b of await getJson('/api/user/books')) {
    await fetch(`${APP}/api/user/books?bookUrl=${encodeURIComponent(b.bookUrl)}`, { method: 'DELETE' });
  }

  console.log('\n【准备：导入一本长正文本地书】');
  await nav('#/shelf', 4500);
  await waitFor(async () => evaluate(`!!document.querySelector('.bs-tools button, .empty-btns button')`), 20_000);
  await evaluate(`(() => {
    for (const sc of ['.bs-tools button', '.empty-btns button']) {
      const b = [...document.querySelectorAll(sc)].find((x) => (x.textContent || '').includes('导入本地书'));
      if (b) { b.click(); return true; }
    }
    return false;
  })()`);
  await waitFor(async () => evaluate(`!!document.querySelector('.ats-panel')`));
  const fi = await send('Runtime.evaluate', { expression: `document.querySelector('.ats-panel input[type=file]')` });
  if (!fi.result?.objectId) throw new Error('找不到文件输入框');
  await send('DOM.setFileInputFiles', { files: [txt], objectId: fi.result.objectId });
  await waitFor(async () => evaluate(`document.querySelectorAll('.imp-item').length === 1`));
  check((await clickText('.ats-foot .btn.primary', '导入')) === 'ok', '点「导入」');
  check(!!(await waitFor(async () => {
    const b = await getJson('/api/user/books');
    return b.length === 1 ? b[0] : null;
  }, 25_000)), '★ UI 导入成功');

  /* ===== D. 详情视图不受影响 ===== */
  console.log('\n【D. 详情视图仍是窄卡片（没被这次改动拉满）】');
  await waitFor(async () => evaluate(`[...document.querySelectorAll('.book-card .cover-btn')].length > 0`), 20_000);
  check((await clickText('.book-card .cover-btn', '开始|继续')) === 'ok', '点「▶ 开始」进入正文');
  await waitFor(async () => evaluate(`(() => { const s = window.__pinia?._s?.get('reader'); return s?.open && s?.chapter; })()`), 30_000);
  await waitFor(async () => evaluate(`(() => {
    const b = document.querySelector('.se-body');
    return b && b.scrollHeight > b.clientHeight + 80;
  })()`), 20_000);

  /* ===== A. 滚动容器 = 「页眉+正文+页脚」（`#230`），标题栏独立在外 ===== */
  console.log('\n【A. 滚动容器 = .se-scroll（页眉+正文+页脚），标题栏独立】');
  const geo = await evaluate(`(() => {
    const sc = document.querySelector('.se-scroll');
    const panel = document.querySelector('.se-panel');
    const head = document.querySelector('.se-head');
    const body = document.querySelector('.se-body');
    const r = sc.getBoundingClientRect(); const pr = panel.getBoundingClientRect();
    return {
      overflowY: getComputedStyle(sc).overflowY,
      scrolls: sc.scrollHeight > sc.clientHeight + 2, sh: sc.scrollHeight, ch: sc.clientHeight,
      headInsideScroll: sc.contains(head),
      bodyScrolls: body.scrollHeight > body.clientHeight + 2,
      scrollRight: Math.round(r.right), panelRight: Math.round(pr.right), panelW: Math.round(pr.width),
      winW: window.innerWidth,
    };
  })()`);
  check(geo.overflowY === 'auto' || geo.overflowY === 'scroll', `★ 滚动容器是 .se-scroll（overflow-y=${geo.overflowY}）`);
  check(geo.scrolls, `前置：可滚动（${geo.sh} > ${geo.ch}）`);
  check(!geo.headInsideScroll, '★★ 标题栏**不在**滚动容器内（标题栏独立，不参与滚动）');
  check(!geo.bodyScrolls, '★ `.se-body` 不再自己滚（滚动条属于整段）');
  check(Math.abs(geo.scrollRight - geo.panelRight) <= 2,
    `★ 滚动容器右缘 = 浮层右缘（${geo.scrollRight} / ${geo.panelRight}）—— 滚动条贴在浮层上，不是窗口边`);
  check(geo.panelW <= 960, `★★ 阅读界面**恢复窄卡片**（浮层 ${geo.panelW}px ≤ 960，已撤回 #222 的满宽）`);

  /* ===== A2. 最大化：容器变宽但仍贴着浮层，行为一致 ===== */
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-head > button')].find((x) => /最大化|还原/.test(x.textContent || '')); if (b) b.click(); return !!b; })()`);
  await sleep(900);
  const afterMax = await evaluate(`(() => {
    const sc = document.querySelector('.se-scroll');
    const panel = document.querySelector('.se-panel');
    const r = sc.getBoundingClientRect(); const pr = panel.getBoundingClientRect();
    return { panelW: Math.round(pr.width), gap: Math.round(pr.right - r.right), winW: window.innerWidth };
  })()`);
  check(afterMax.panelW > 960, `最大化后浮层变宽（${afterMax.panelW}px）`);
  check(Math.abs(afterMax.gap) <= 2, `★ 最大化后滚动容器仍贴浮层右缘（差 ${Math.abs(afterMax.gap)}px）—— 前后一致`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-head > button')].find((x) => /最大化|还原/.test(x.textContent || '')); if (b) b.click(); return true; })()`);
  await sleep(700);

  /* ===== A3. 页眉 / 页脚在滚动容器内 sticky，标题栏始终不动 ===== */
  console.log('\n【A3. 页眉吸顶 / 页脚吸底，且都在滚动容器内】');
  await evaluate(`window.__pinia._s.get('reader').patchReadStyle({ headerMode: 1 })`);
  await sleep(500);
  const tipY = () => evaluate(`(() => {
    const q = (s) => { const el = document.querySelector(s); return el ? Math.round(el.getBoundingClientRect().top) : -1; };
    const sc = document.querySelector('.se-scroll');
    return { head: q('.se-head'), header: q('[data-tip-zone="header"]'), footer: q('[data-tip-zone="footer"]'),
             body: q('.se-body'), scrollTop: Math.round(sc.scrollTop), scrollTop0: Math.round(sc.getBoundingClientRect().top) };
  })()`);
  const y0 = await tipY();
  await evaluate(`(() => { const sc = document.querySelector('.se-scroll'); sc.scrollTop = 500; sc.dispatchEvent(new Event('scroll')); return true; })()`);
  await sleep(700);
  const y1 = await tipY();
  await evaluate(`(() => { const sc = document.querySelector('.se-scroll'); sc.scrollTop = 1200; sc.dispatchEvent(new Event('scroll')); return true; })()`);
  await sleep(700);
  const y2 = await tipY();
  check(y0.head === y1.head && y1.head === y2.head, `★ 标题栏在两个滚动位置下都不动（${y1.head} / ${y2.head}）`);
  check(y1.header === y2.header, `★ 页眉吸住了（${y1.header} / ${y2.header}）`);
  check(y1.footer === y2.footer, `★ 页脚吸住了（${y1.footer} / ${y2.footer}）`);
  check(y1.body < y0.body && y2.body < y1.body, `★ 正文随滚动连续上移（${y0.body} → ${y1.body} → ${y2.body}）`);
  check(Math.abs(y2.header - y2.scrollTop0) <= 2, `页眉吸附在滚动容器顶部（${y2.header} ≈ 容器顶 ${y2.scrollTop0}）`);
  await evaluate(`(() => { const sc = document.querySelector('.se-scroll'); sc.scrollTop = 0; sc.dispatchEvent(new Event('scroll')); return true; })()`);
  await sleep(500);

  /* ===== A4.「更多」菜单贴在按钮下方 ===== */
  console.log('\n【A4.「更多」菜单位置（用户报：菜单偏到窗口右侧）】');
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-head button')].find((x) => /更多/.test(x.textContent || '')); if (b) b.click(); return !!b; })()`);
  await sleep(600);
  const menu = await evaluate(`(() => {
    const btn = [...document.querySelectorAll('.se-head button')].find((x) => /更多/.test(x.textContent || ''));
    const m = document.querySelector('.rd-more');
    if (!btn || !m) return null;
    const b = btn.getBoundingClientRect(); const r = m.getBoundingClientRect();
    return { btnRight: Math.round(b.right), btnBottom: Math.round(b.bottom), menuRight: Math.round(r.right), menuTop: Math.round(r.top), winW: window.innerWidth };
  })()`);
  check(!!menu, '「更多」菜单已打开');
  if (menu) {
    check(Math.abs(menu.menuRight - menu.btnRight) <= 6, `★ 菜单右缘与按钮右缘对齐（菜单 ${menu.menuRight} / 按钮 ${menu.btnRight}）`);
    check(menu.menuTop >= menu.btnBottom - 2, `★ 菜单在按钮下方（按钮底 ${menu.btnBottom} → 菜单顶 ${menu.menuTop}）`);
    check(Math.abs(menu.winW - menu.menuRight) > 20, `★ 没有贴到窗口右缘（离右边 ${Math.abs(menu.winW - menu.menuRight)}px）`);
  }
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-head button')].find((x) => /更多/.test(x.textContent || '')); if (b) b.click(); return true; })()`);
  await sleep(400);
  /* ===== B. 内容限宽居中 ===== */
  console.log('\n【B. 正文 / 页眉 / 页脚 限宽居中（可读宽度不拉爆）】');
  const inner = await evaluate(`(() => {
    const q = (s) => document.querySelector(s);
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), l: Math.round(r.left), r: Math.round(r.right) }; };
    return {
      content: box(q('.rd-content')), header: box(q('[data-tip-zone="header"]')), footer: box(q('[data-tip-zone="footer"]')),
      winW: window.innerWidth,
    };
  })()`);
  check(inner.content && inner.content.w <= 920, `★ 正文限宽 ${inner.content?.w}px（≤ 920）`);
  // ⚠️ 左右留白**不可能完全相等**：滚动条占了容器右侧十几像素，
  //   `margin:auto` 是相对「内容盒（不含滚动条）」居中的 ⇒ 视觉上天然左偏半个滚动条宽。
  //   判据按「差值 ≤ 一个滚动条宽」放行，超过就说明居中逻辑真的坏了。
  // 窄卡片（`#230` 撤回满宽）⇒ 正文在**浮层内**占满，不再要求相对窗口居中
  const inPanel = await evaluate(`(() => {
    const b = document.querySelector('.se-body').getBoundingClientRect();
    const p = document.querySelector('.se-panel').getBoundingClientRect();
    return Math.round(p.width - b.width);
  })()`);
  check(inPanel <= 40, `正文在浮层内占满（浮层比正文宽 ${inPanel}px，主要是内边距）`);
  check(inner.header && inner.header.w <= 960, `页眉限宽 ${inner.header?.w}px（≤ 960）`);
  check(inner.footer && inner.footer.w <= 960, `页脚限宽 ${inner.footer?.w}px（≤ 960）`);

  /* ===== A5. 页眉/页脚宽度 = 正文盒子，且随最大化扩充（`#231`） ===== */
  console.log('\n【A5. 页眉/页脚与正文同宽，最大化后一起变宽】');
  // ★ `#232`：分两层量 —— 页眉**盒子**（整条，应与滚动容器同宽、随窗口扩充）
  //   与**信息显示区域** `.rd-tip-in`（应与正文盒子同宽、左右对齐）。
  const wid = await evaluate(`(() => {
    const w = (s) => { const el = document.querySelector(s); return el ? Math.round(el.getBoundingClientRect().width) : -1; };
    return { header: w('[data-tip-zone="header"]'), headIn: w('[data-tip-zone="header"] .rd-tip-in'),
             footer: w('[data-tip-zone="footer"]'), footIn: w('[data-tip-zone="footer"] .rd-tip-in'),
             scroll: w('.se-scroll'), bodyBox: w('.se-body'), head: w('.se-head') };
  })()`);
  // ⚠️ 判据要分清「盒子」与「内容区」，还要算上滚动条：
  //   `.se-scroll` 的 border-box 含 `scrollbar-gutter` 预留的 ~15px ⇒ 它的**内容盒**才是 903。
  //   页眉是滚动容器的子项 ⇒ 拿它跟 `.se-scroll`（918）比会**永远差一个滚动条**。
  check(wid.header === wid.bodyBox, `★ 页眉**整条**与正文盒子同宽（${wid.header} / ${wid.bodyBox}）`);
  check(wid.headIn === wid.bodyBox, `★ 页眉**信息区**与正文盒子同宽（${wid.headIn} / ${wid.bodyBox}，内边距都在里面）`);
  check(wid.footIn === wid.bodyBox, `★ 页脚信息区与正文盒子同宽（${wid.footIn} / ${wid.bodyBox}）`);
  // 标题栏在滚动容器**外面** ⇒ 比页眉宽一个滚动条宽，这是 sticky 容器的物理必然，不是 bug
  check(wid.head - wid.header > 0 && wid.head - wid.header < 30,
    `标题栏比页眉宽 ${wid.head - wid.header}px（= 滚动条宽，页眉在滚动容器内 ⇒ 必然少这么多）`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-head > button')].find((x) => /最大化|还原/.test(x.textContent || '')); if (b) b.click(); return true; })()`);
  await sleep(900);
  const widMax = await evaluate(`(() => {
    const w = (s) => { const el = document.querySelector(s); return el ? Math.round(el.getBoundingClientRect().width) : -1; };
    return { header: w('[data-tip-zone="header"]'), headIn: w('[data-tip-zone="header"] .rd-tip-in'), bodyBox: w('.se-body') };
  })()`);
  check(widMax.header > wid.header + 50, `★ 最大化后页眉整条跟着变宽（${wid.header} → ${widMax.header}）`);
  check(widMax.headIn === widMax.bodyBox, `★ 最大化后信息区仍与正文盒子同宽（${widMax.headIn} / ${widMax.bodyBox}）`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-head > button')].find((x) => /最大化|还原/.test(x.textContent || '')); if (b) b.click(); return true; })()`);
  await sleep(700);

  /* ===== A6. 页眉自动隐藏**不抖动**（`#231`）===== */
  console.log('\n【A6. 页眉自动隐藏不抖动（阈值附近来回滚动）】');
  await evaluate(`window.__pinia._s.get('reader').patchReadStyle({ headerMode: 0 })`);
  await sleep(400);
  await evaluate(`(() => { const sc = document.querySelector('.se-scroll'); sc.scrollTop = 500; sc.dispatchEvent(new Event('scroll')); return true; })()`);
  await sleep(500);
  // ★ 判据必须是「**同一个 scrollTop** 反复采样」：0/60 来回本来就会跨过 40px 阈值
  //   （那种翻转是正确的，不是抖动）。真正的抖动是「位置不变时它自己来回变」。
  await evaluate(`(() => { const sc = document.querySelector('.se-scroll'); sc.scrollTop = 60; sc.dispatchEvent(new Event('scroll')); return true; })()`);
  await sleep(400);
  const samples = [];
  for (let i = 0; i < 8; i += 1) {
    await sleep(220);
    samples.push(await evaluate(`(() => {
      const el = document.querySelector('[data-tip-zone="header"]');
      if (!el) return 'absent';
      return getComputedStyle(el).visibility === 'hidden' ? 'hidden' : 'shown';
    })()`));
  }
  const uniq = [...new Set(samples)];
  check(uniq.length === 1,
    `★ 固定 scrollTop=60 连续采样 8 次，可见性恒定（${uniq.join('/')}）—— 不闪`);

  /* ===== A7. 页眉/页脚的字号与颜色**真的生效**（`#233`）===== */
  console.log('\n【A7. 页眉/页脚字号 / 颜色 / 分隔线（CSS 变量必须挂在消费它的元素上）】');
  // ★ 判据直接量**计算后的 CSS 值**：变量定义对了、但绑错元素（如挂在内层）时，
  //   外层的 font-size 会拿到回退值 ⇒ 这里能抓到。单纯查 style 字符串会假通过。
  const tipOf = `(() => {
    const el = document.querySelector('[data-tip-zone="header"]');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const l = el.querySelector('.rd-tip-l');
    return {
      fs: cs.fontSize, color: cs.color,
      lineColor: getComputedStyle(el).borderBottomColor,
      lFs: l ? getComputedStyle(l).fontSize : '-1',
      varFs: cs.getPropertyValue('--rd-tip-fs').trim(),
      varColor: cs.getPropertyValue('--rd-tip-color').trim(),
    };
  })()`;
  const before = await evaluate(tipOf);
  check(!!before, '前置：页眉在 DOM 里');
  await evaluate(`window.__pinia._s.get('reader').patchReadStyle({ tipTextSize: 22 })`);
  await sleep(400);
  const bigFs = await evaluate(tipOf);
  check(bigFs.fs === '22px' && bigFs.lFs === '22px',
    `★ 字号设置生效（${before?.fs} → ${bigFs.fs}，左段 ${bigFs.lFs}）`);
  await evaluate(`window.__pinia._s.get('reader').patchReadStyle({ tipTextSize: 12, tipColor: '#ff0000' })`);
  await sleep(400);
  const red = await evaluate(tipOf);
  check(red.color === 'rgb(255, 0, 0)', `★ 文字颜色设置生效（${red.color}）`);
  check(red.lineColor === 'rgb(255, 0, 0)', `★ 分隔线颜色跟随（${red.lineColor}）—— 同源于 tipColor`);
  await evaluate(`window.__pinia._s.get('reader').patchReadStyle({ tipColor: null })`);
  await sleep(300);
  // 防「颜色永远等于某个值」的假通过：验证回落跟着主题走
  const back = await evaluate(tipOf);
  check(back.color !== 'rgb(255, 0, 0)', `★ 清空颜色后回落到正文色（${back.color}）`);
  // 内边距仍要绑在**内层**（`#232` 的宽度对齐不能被这次拆分破坏）
  const pad = await evaluate(`(() => {
    const el = document.querySelector('[data-tip-zone="header"]');
    const inner = el.querySelector('.rd-tip-in');
    const body = document.querySelector('.se-body');
    return {
      outerPad: getComputedStyle(el).paddingLeft, innerPad: getComputedStyle(inner).paddingLeft,
      inW: Math.round(inner.getBoundingClientRect().width), bodyW: Math.round(body.getBoundingClientRect().width),
    };
  })()`);
  check(pad.innerPad !== '' && pad.innerPad !== '0px',
    `★ 内边距仍绑在**内层** .rd-tip-in（外层 ${pad.outerPad} / 内层 ${pad.innerPad}）`);
  check(pad.inW === pad.bodyW, `★ 信息区仍与正文盒子同宽（${pad.inW} / ${pad.bodyW}）—— #232 的对齐没被破坏`);

  /* ===== C. 左右箭头翻章 ===== */
  console.log('\n【C. 左右箭头 = 上一章 / 下一章（滚动模式语义）】');
  // ★ 前置：必须有 ≥3 章，否则「→ 下一章」无处可去 ⇒ 那条断言会因为**数据不足**而恒假，
  //   而「← 上一章」在第 1 章上又**恒真** —— 两条一起看只会得到「一真一假」的假象。
  const chN = await evaluate(`window.__pinia._s.get('reader').detail?.chapters?.length ?? 0`);
  check(chN >= 3, `★ 前置：目录解析出 ${chN} 章（≥ 3，否则下面两条断言没有意义）`);
  // 焦点：CDP 的合成按键发给「当前聚焦的页面」，不先 bringToFront / 点一下正文的话，
  // 按键会落在 devtools 或空白处 —— 症状是「按了没反应」，很容易被误判成「快捷键坏了」。
  await send('Page.bringToFront');
  await evaluate(`(() => { const c = document.querySelector('.rd-content'); if (c) c.click(); return true; })()`);
  await sleep(300);
  const idx0 = await evaluate(`window.__pinia._s.get('reader').chapterIdx`);
  await pressKey('ArrowRight');
  await sleep(1500);
  const idx1 = await evaluate(`window.__pinia._s.get('reader').chapterIdx`);
  check(idx1 === idx0 + 1, `★ → 下一章（${idx0} → ${idx1}）`);
  await pressKey('ArrowLeft');
  await sleep(1500);
  const idx2 = await evaluate(`window.__pinia._s.get('reader').chapterIdx`);
  check(idx2 === idx0, `★ ← 上一章（${idx1} → ${idx2}）`);
  // 第一章按 ← 不应越界
  await pressKey('ArrowLeft');
  await sleep(1000);
  const idx3 = await evaluate(`window.__pinia._s.get('reader').chapterIdx`);
  check(idx3 === 0, `第一章再按 ← 不越界（chapterIdx=${idx3}）`);

  /* ===== E. 回归：页眉仍固定悬浮 ===== */
  console.log('\n【E. 回归：页眉仍固定悬浮、且不被这次改动挤走】');
  await evaluate(`window.__pinia._s.get('reader').patchReadStyle({ headerMode: 1 })`);
  await sleep(500);
  const h0 = await evaluate(`Math.round(document.querySelector('[data-tip-zone="header"]')?.getBoundingClientRect().top ?? -1)`);
  await evaluate(`(() => { const b = document.querySelector('.se-body'); b.scrollTop = 400; b.dispatchEvent(new Event('scroll')); return true; })()`);
  await sleep(500);
  const h1 = await evaluate(`Math.round(document.querySelector('[data-tip-zone="header"]')?.getBoundingClientRect().top ?? -1)`);
  check(h0 > 0 && h0 === h1, `★ 页眉 y 不变（${h0} → ${h1}）`);

  /* ===== D2. 详情视图仍是卡片宽度 ===== */
  console.log('\n【D. 详情视图仍是窄卡片（没被这次改动拉满）】');
  await evaluate(`(() => { const s = window.__pinia._s.get('reader'); s.reset(); return true; })()`);
  await sleep(1200);
  const det = await evaluate(`(() => {
    const p = document.querySelector('.se-panel');
    if (!p) return null;
    return { w: Math.round(p.getBoundingClientRect().width), winW: window.innerWidth };
  })()`);
  check(det && det.w <= 960, `详情视图浮层宽 ${det?.w}px（≤ 960，没被拉满）`);} catch (e) {
  fail += 1;
  console.error('  ❌ 探针异常：', e?.message ?? e);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}

console.log(`\n=== #222 结果：${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
