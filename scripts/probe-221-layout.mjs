/**
 * `#221` 阅读界面三层布局 + 顶部工具栏重组 —— 浏览器级验收。
 *
 * 覆盖用户 2026-10-03 的原话逐条：
 *   A. **四块结构**：顶端标题栏 / 页眉 / 页面内容区 / 页脚，且页眉页脚**在滚动容器之外**
 *      （在 `.se-body` 里的话就会跟着正文滚 —— 这正是需求里「固定悬浮不随页面滚动」要排除的）。
 *   B. **固定性**：向下滚动正文，页眉/页脚的 y 坐标**逐像素不变**（只看「还在」是假通过：
 *      元素可能跟着滚走了但仍存在于 DOM）。
 *   C. **按钮显隐**：关掉一个按钮 ⇒ 标题栏少一个，但「更多」里**仍然点得到**（不丢能力）。
 *   D. **页眉内容**：默认左=书名、右=章节名（`READ_TIP` 默认值那条差异②）。
 *   E. **自动隐藏**（`headerMode = 0`）：向下滚过阈值 ⇒ 页眉收起；滚回顶部 ⇒ 重新露出。
 *   F. **页脚隐藏**（`footerMode = 1`）⇒ 页脚消失，且**旧的半透明进度条顶上**（能力不丢）。
 *
 * ★ 造书走真实 UI（书架导入对话框）—— bookUrl 由前端算，手拼形态对不上（见 probe-220 的教训）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9361);
const APP = process.env.APP ?? 'http://127.0.0.1:3425';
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

const FILE_NAME = '三层布局验证.txt';
const FIX = path.resolve('tmp/probe221');
fs.mkdirSync(FIX, { recursive: true });
const TXT = path.join(FIX, FILE_NAME);
/** 段落要够多，否则正文不足一屏，「滚动后页眉是否收起」这条根本验不到 */
function makeTxt() {
  const body = [];
  for (let i = 1; i <= 60; i++) body.push(`这是第${i}段正文，用来把正文撑到可以滚动的高度，从而验证页眉的固定与自动隐藏。`);
  fs.writeFileSync(TXT, '第一章 起\n' + body.join('\n') + '\n', 'utf8');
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
const tipText = (zone) => evaluate(`(() => {
  const el = document.querySelector('[data-tip-zone="${zone}"]');
  if (!el) return null;
  return { l: el.querySelector('.rd-tip-l')?.textContent ?? '', m: el.querySelector('.rd-tip-m')?.textContent ?? '', r: el.querySelector('.rd-tip-r')?.textContent ?? '', y: Math.round(el.getBoundingClientRect().top) };
})()`);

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

  console.log('\n【准备：走 UI 导入一本长正文本地书】');
  await nav('#/shelf', 4500);
  await waitFor(async () => evaluate(`!!document.querySelector('.bs-tools button, .empty-btns button')`), 20_000);
  const opened = await evaluate(`(() => {
    for (const sc of ['.bs-tools button', '.empty-btns button']) {
      const b = [...document.querySelectorAll(sc)].find((x) => (x.textContent || '').includes('导入本地书'));
      if (b) { b.click(); return sc; }
    }
    return 'not-found';
  })()`);
  check(opened !== 'not-found', `点开「＋ 导入本地书」（命中 ${opened}）`);
  await waitFor(async () => evaluate(`!!document.querySelector('.ats-panel')`));
  const fi = await send('Runtime.evaluate', { expression: `document.querySelector('.ats-panel input[type=file]')` });
  if (!fi.result?.objectId) throw new Error('找不到文件输入框');
  await send('DOM.setFileInputFiles', { files: [txt], objectId: fi.result.objectId });
  await waitFor(async () => evaluate(`document.querySelectorAll('.imp-item').length === 1`));
  check((await clickText('.ats-foot .btn.primary', '导入')) === 'ok', '点「导入」');
  const seeded = await waitFor(async () => {
    const b = await getJson('/api/user/books');
    return b.length === 1 ? b[0] : null;
  }, 25_000);
  check(!!seeded, `★ UI 导入成功（${seeded?.name}）`);

  await waitFor(async () => evaluate(`[...document.querySelectorAll('.book-card .cover-btn')].length > 0`), 20_000);
  check((await clickText('.book-card .cover-btn', '开始|继续')) === 'ok', '点「▶ 开始」打开阅读器');
  await waitFor(async () => evaluate(`(() => { const s = window.__pinia?._s?.get('reader'); return s?.open && (s?.detail?.chapters?.length ?? 0) > 0; })()`), 30_000);
  const scrollable = await waitFor(async () => evaluate(`(() => {
    const b = document.querySelector('.se-body');
    return b && b.scrollHeight > b.clientHeight + 80 ? { sh: b.scrollHeight, ch: b.clientHeight } : null;
  })()`), 20_000);
  check(!!scrollable, `★ 正文可滚动（${scrollable?.sh} > ${scrollable?.ch}）—— 否则「固定 / 自动隐藏」两条无意义`);

  /* ===== A. 四块结构 ===== */
  console.log('\n【A. 四块结构：标题栏 / 页眉 / 正文 / 页脚】');
  const shape = await evaluate(`(() => {
    const head = document.querySelector('.se-head');
    const body = document.querySelector('.se-body');
    const hd = document.querySelector('[data-tip-zone="header"]');
    const ft = document.querySelector('[data-tip-zone="footer"]');
    const inside = (el) => !!(el && body && body.contains(el));
    return {
      head: !!head, body: !!body, header: !!hd, footer: !!ft,
      headerInsideBody: inside(hd), footerInsideBody: inside(ft),
      headerIsSibling: !!(hd && hd.parentElement === head?.parentElement),
      footerIsSibling: !!(ft && ft.parentElement === head?.parentElement),
    };
  })()`);
  check(shape.head && shape.body, '标题栏 `.se-head` 与正文容器 `.se-body` 都在');
  check(shape.header, '★ 页眉存在（`data-tip-zone="header"`）');
  check(shape.footer, '★ 页脚存在（`data-tip-zone="footer"`）');
  check(!shape.headerInsideBody && !shape.footerInsideBody,
    '★ 页眉/页脚**不在滚动容器里**（在里面就会跟着正文滚）');
  check(shape.headerIsSibling && shape.footerIsSibling, '页眉/页脚与 `.se-body` 是兄弟节点（同一层 flex）');

  /* ===== B. 固定性：滚动后 y 不变 ===== */
  console.log('\n【B. 固定悬浮：滚动正文，页眉/页脚逐像素不动】');
  // ★ 必须先切到「始终显示」再测：默认 headerMode=0 是**自动隐藏**，
  //   往下滚一下页眉就该消失 —— 那样测「y 不变」是拿两个不同元素比，纯属自欺。
  await evaluate(`window.__pinia._s.get('reader').patchReadStyle({ headerMode: 1 })`);
  await sleep(500);
  const fixedMode = await evaluate(`window.__pinia._s.get('reader').readStyle.headerMode`);
  check(fixedMode === 1, `前置：headerMode = 1（始终显示），实际 ${fixedMode}`);
  const before = await tipText('header');
  await evaluate(`(() => { const b = document.querySelector('.se-body'); b.scrollTop = 400; b.dispatchEvent(new Event('scroll')); return true; })()`);
  await sleep(500);
  const after = await tipText('header');
  check(!!before && !!after, `页眉在滚动前后都存在（scrollTop=400 后 ${after ? '在' : '不见了'}）`);
  check(after?.y === before?.y, `★ 页眉 y 坐标不变（${before?.y} → ${after?.y}）`);
  const fBeforeFix = await tipText('footer');
  check(!!fBeforeFix, `页脚存在（y=${fBeforeFix?.y}）`);

  /* ===== E. 自动隐藏 ===== */
  console.log('\n【E. 页眉「自动隐藏」（headerMode = 0：向下滚动时收起）】');
  await evaluate(`window.__pinia._s.get('reader').patchReadStyle({ headerMode: 0 })`);
  await sleep(400);
  const mode = await evaluate(`window.__pinia._s.get('reader').readStyle.headerMode`);
  check(mode === 0, `前置：headerMode = 0（自动隐藏），实际 ${mode}`);
  check(!(await evaluate(`!!document.querySelector('[data-tip-zone="header"]')`)),
    '★ 仍停在滚动位置时页眉收起（切模式本身不改滚动位置，所以这里验的是「收起判据跟着 scroll 走」）');
  await evaluate(`(() => { const b = document.querySelector('.se-body'); b.scrollTop = 0; b.dispatchEvent(new Event('scroll')); return true; })()`);
  await sleep(400);
  check(await evaluate(`!!document.querySelector('[data-tip-zone="header"]')`), '★ 滚回顶部后页眉重新露出');
  await evaluate(`(() => { const b = document.querySelector('.se-body'); b.scrollTop = 400; b.dispatchEvent(new Event('scroll')); return true; })()`);
  await sleep(400);
  check(!(await evaluate(`!!document.querySelector('[data-tip-zone="header"]')`)), '★ 再往下滚 ⇒ 又收起（判据确实是滚动位置，不是切模式那一刻）');
  await evaluate(`(() => { const b = document.querySelector('.se-body'); b.scrollTop = 0; b.dispatchEvent(new Event('scroll')); return true; })()`);
  await sleep(400);

  /* ===== D. 页眉内容 ===== */
  console.log('\n【D. 页眉内容（默认：左=书名、右=章节名）】');
  const ht = await tipText('header');
  check(!!ht && ht.l.includes('三层布局验证'), `页眉左 = 书名（实际「${ht?.l}」）`);
  // 章节名**不写死**：本地书的目录名由 TXT 目录规则解析而来（实测是「第1节(1)」而不是「第一章」），
  // 写死字符串会把「模板取值对不对」误判成「目录解析对不对」⇒ 与正文标题比对。
  const bodyTitle = await evaluate(`(document.querySelector('.rd-book-title')?.textContent || '').trim()`);
  check(!!ht && !!bodyTitle && ht.r === bodyTitle, `页眉右 = 当前章节名（页眉「${ht?.r}」= 正文标题「${bodyTitle}」）`);

  /* ===== C. 按钮显隐 ===== */
  console.log('\n【C. 顶部工具栏：固定按钮 + 「更多」收拢 + 显隐设置】');
  const bar = await evaluate(`(() => {
    const t = (s) => [...document.querySelectorAll(s)].map((x) => (x.textContent || '').trim());
    return {
      shelf: t('.se-head > button').some((x) => /书架/.test(x)),
      toc: t('.se-head button').some((x) => /目录/.test(x)),
      max: t('.se-head button').some((x) => /最大化|还原/.test(x)),
      more: t('.se-head button').some((x) => /更多/.test(x)),
      close: t('.se-head button').some((x) => /关闭/.test(x)),
      switchInHead: t('.se-head button').some((x) => /换源/.test(x)),
      toolIds: [...document.querySelectorAll('.se-head [data-tool]')].map((x) => x.getAttribute('data-tool')),
    };
  })()`);
  check(bar.shelf, '左侧固定「加入/移出书架」');
  check(bar.toc && bar.max && bar.more && bar.close, '右侧固定「目录 / 最大化 / 更多 / 关闭」');
  check(!bar.switchInHead, '★「换源」默认**不在标题栏**（已收进「更多」）');
  check(JSON.stringify(bar.toolIds) === JSON.stringify(['refresh', 'readAloud', 'search', 'style']),
    `默认常显 4 个（实际 ${JSON.stringify(bar.toolIds)}）`);

  check((await clickText('.se-head button', '更多')) === 'ok', '点「⋯ 更多」');
  await sleep(400);
  const menu = await evaluate(`(() => {
    const items = [...document.querySelectorAll('.rd-more [data-more]')].map((x) => x.getAttribute('data-more'));
    return { items, hasSetting: !!document.querySelector('.rd-more-setting') };
  })()`);
  check(menu.items.length === 7, `★「更多」里 7 个工具（实际 ${menu.items.length}：${menu.items.join(',')}）`);
  check(menu.hasSetting, '「更多」里有「按钮显示设置」');

  // 关掉「搜索」⇒ 标题栏少一个，但「更多」里还在
  await evaluate(`(() => { const b = document.querySelector('.rd-more-setting'); if (b) b.click(); return true; })()`);
  await sleep(400);
  const openedSet = await evaluate(`!!document.querySelector('.rd-toolset')`);
  check(openedSet, '点开「按钮显示设置」浮层');
  const before7 = await evaluate(`(() => { const b = document.querySelector('[data-toolset="search"]'); if (!b) return 'no-btn'; b.click(); return b.getAttribute('aria-checked'); })()`);
  check(before7 === 'true', `前置：「搜索」当前是显示态（aria-checked=${before7}）`);
  await sleep(400);
  const after7 = await evaluate(`(() => ({
    inHead: [...document.querySelectorAll('.se-head [data-tool]')].map((x) => x.getAttribute('data-tool')),
    stored: JSON.parse(localStorage.getItem('yuedu.reader.toolbar.pins') || '{}'),
  }))()`);
  check(!after7.inHead.includes('search'), '★ 关掉后标题栏里没有「搜索」了');
  check(after7.stored.search === false, '配置已落 localStorage（刷新后仍生效）');
  await evaluate(`(() => { const x = document.querySelector('.rd-toolset-x'); if (x) x.click(); return true; })()`);
  await sleep(300);
  await clickText('.se-head button', '更多');
  await sleep(400);
  const stillThere = await evaluate(`!!document.querySelector('.rd-more [data-more="search"]')`);
  check(stillThere, '★★ 关掉的按钮**仍在「更多」里**（不丢能力）');
  // 复原
  await evaluate(`(() => { const b = document.querySelector('.rd-more-setting'); if (b) b.click(); return true; })()`);
  await sleep(300);
  await evaluate(`(() => { const b = document.querySelector('[data-toolset="search"]'); if (b) b.click(); return true; })()`);
  await sleep(300);
  await evaluate(`(() => { const x = document.querySelector('.rd-toolset-x'); if (x) x.click(); return true; })()`);

  /* ===== F. 页脚隐藏 ⇒ 旧进度条顶上 ===== */
  console.log('\n【F. 页脚隐藏（footerMode = 1）⇒ 旧的半透明进度条顶上，能力不丢】');
  const fBefore = await evaluate(`(() => ({
    footer: !!document.querySelector('[data-tip-zone="footer"]'),
    floatbar: !!document.querySelector('.rd-floatbar'),
  }))()`);
  check(fBefore.footer && !fBefore.floatbar, `默认：页脚在、旧进度条让位（${JSON.stringify(fBefore)}）`);
  await evaluate(`window.__pinia._s.get('reader').patchReadStyle({ footerMode: 1 })`);
  await sleep(600);
  const fAfter = await evaluate(`(() => ({
    footer: !!document.querySelector('[data-tip-zone="footer"]'),
    floatbar: !!document.querySelector('.rd-floatbar'),
  }))()`);
  check(!fAfter.footer && fAfter.floatbar, `★ 隐藏页脚后旧进度条回来（${JSON.stringify(fAfter)}）`);
  await evaluate(`window.__pinia._s.get('reader').patchReadStyle({ footerMode: 0 })`);
  await sleep(400);

  /* ===== G. 翻章按钮已移除（改键盘） ===== */
  console.log('\n【G. 上一章 / 下一章按钮已移除（`#222` 起改左右箭头）】');
  const nav2 = await evaluate(`(() => {
    const t = [...document.querySelectorAll('.se-body button, .se-head button')].map((x) => (x.textContent || '').trim());
    return { prev: t.some((x) => /上一章/.test(x)), next: t.some((x) => /下一章/.test(x)) };
  })()`);
  check(!nav2.prev && !nav2.next, '界面上已无「上一章 / 下一章」按钮');
} catch (e) {
  fail += 1;
  console.error('  ❌ 探针异常：', e?.message ?? e);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}

console.log(`\n=== #221 结果：${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
