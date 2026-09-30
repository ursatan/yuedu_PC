/**
 * 端到端探针：用户 2026-09-30 三项 UI 修正
 * ① 阅读界面顶部：正文视图左上角显示当前章节标题，不显示书名/作者；底部进度条去掉章节名。
 * ② 阅读样式入口：工具栏「搜索」与「下一章」之间有「样式」按钮，点击打开侧滑样式 tab。
 * ③ 默认封面：无封面 / 强制默认封面时使用 legado 的 image_cover_default.jpg。
 *
 * 跑法：
 *   PORT=3427 YUEDU_DATA_DIR=tmp/e2e-ui-fix YUEDU_BOOK_DIR=tmp/e2e-ui-fix-src YUEDU_CMS_DIR=tmp/e2e-ui-fix-cms \
 *     node apps/desktop/server-bundle.mjs &
 *   APP=http://127.0.0.1:3427 node scripts/probe-ui-fixes-20260930.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? '9278');
const APP = process.env.APP ?? 'http://127.0.0.1:3427';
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

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1280,900', 'about:blank',
], { stdio: 'ignore' });

let ws;
let msgId = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
const nav = async (hash, ms = 4000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(expr, ms = 15000, step = 300) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 页面切换中 */ }
    await sleep(step);
  }
  return false;
}

function finish() {
  console.log(`\n结果：${pass}/${pass + fail} 通过`);
  if (fail > 0) process.exitCode = 1;
}

async function main() {
  let target;
  for (let i = 0; i < 60; i++) {
    try {
      target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
      if (target?.webSocketDebuggerUrl) break;
    } catch { /* 还没起来 */ }
    await sleep(500);
  }
  if (!target?.webSocketDebuggerUrl) { console.error('连不上 CDP'); process.exit(1); }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error)));
      else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');

  console.log('===== A. 设置页：阅读分区入口迁移 =====');
  await nav('#/settings');
  await sleep(600);
  // 点「阅读」
  await evaluate(`(() => { const it=[...document.querySelectorAll('.settings-nav-item')].find(x=>x.textContent.trim()==='阅读'); if(it) it.click(); })()`);
  await sleep(500);
  const a1 = await evaluate(`(() => {
    const section = [...document.querySelectorAll('.settings-content')].find(c => c.querySelector('h3')?.textContent?.trim() === '阅读');
    if (!section) return null;
    const rows = [...section.querySelectorAll('.setting-row')];
    const themeRow = rows.find(r => r.textContent.includes('主题模式'));
    return { hasThemeMode: !!themeRow, panels: section.querySelectorAll('[data-read-style-panel]').length };
  })()`);
  check(a1 && !a1.hasThemeMode, 'A1 设置→阅读里没有「主题模式」设置');
  check(a1 && a1.panels === 0, 'A2 设置→阅读里没有阅读样式面板');
  // 点「外观」确认主题模式还在
  await evaluate(`(() => { const it=[...document.querySelectorAll('.settings-nav-item')].find(x=>x.textContent.trim()==='外观'); if(it) it.click(); })()`);
  await sleep(500);
  const a3 = await evaluate(`(() => {
    const section = [...document.querySelectorAll('.settings-content')].find(c => c.querySelector('h3')?.textContent?.trim() === '外观');
    return section ? section.querySelectorAll('select').length : -1;
  })()`);
  check(a3 > 0, 'A3 设置→外观里仍保留主题模式下拉');

  console.log('\n===== B. 阅读界面：顶部布局与样式入口 =====');
  await nav('#/search');
  await sleep(1000);
  // 点 demo 分类（文案可能带图标，用包含匹配）
  await evaluate(`(() => { const it=[...document.querySelectorAll('.cat-chip')].find(x=>x.textContent.includes('demo')); if(it) it.click(); })()`);
  await sleep(600);
  // 搜索「验收」触发 demo 源
  await evaluate(`(() => { const el=document.querySelector('.toolbar.searchbar .kw'); if(el){ el.value='验收'; el.dispatchEvent(new Event('input',{bubbles:true})); } })()`);
  await evaluate(`(() => { const b=[...document.querySelectorAll('.toolbar.searchbar button')].find(x=>/搜索/.test(x.textContent)); if(b) b.click(); })()`);
  const itemsReady = await waitFor(`document.querySelectorAll('.item-card').length > 0`, 30000);
  check(itemsReady, 'B0 搜索到 demo 书籍');
  if (!itemsReady) { console.log('B 段中止：没有搜到 demo 书'); finish(); return; }
  // 点第一本书
  await evaluate(`(() => { const c=document.querySelectorAll('.item-card')[0]; const b=[...c.querySelectorAll('.foot button')].find(x=>/详情/.test(x.textContent)); (b || c.querySelector('.title')).click(); })()`);
  await sleep(1200);
  // 点目录第一项进入正文
  await waitFor(`!!document.querySelector('.se-mask .rd-ch')`, 30000);
  await evaluate(`(() => { document.querySelector('.se-mask .rd-ch').click(); })()`);
  await waitFor(`!!document.querySelector('.rd-content')`, 30000);
  await sleep(800);

  const b = await evaluate(`(() => {
    const headStrong = document.querySelector('.se-head strong');
    const headKind = document.querySelector('.se-head .se-kind');
    const chapterTitle = document.querySelector('.rd-chapter.rd-book-title');
    const fbTitle = document.querySelector('.rd-floatbar .rd-fb-title');
    const fbItems = document.querySelectorAll('.rd-floatbar .rd-fb-item');
    const toolbarBtns = [...document.querySelectorAll('.rd-toolbar button')].map(x=>x.textContent.trim());
    const styleBtn = toolbarBtns.findIndex(t=>/样式/.test(t));
    const searchIdx = toolbarBtns.findIndex(t=>/搜索/.test(t));
    const nextIdx = toolbarBtns.findIndex(t=>/下一章/.test(t));
    return {
      headTitle: headStrong?.textContent ?? '',
      hasKind: !!headKind,
      chapterTitle: chapterTitle?.textContent ?? '',
      hasFbTitle: !!fbTitle,
      fbItemCount: fbItems.length,
      toolbarBtns,
      styleBtn,
      searchIdx,
      nextIdx,
    };
  })()`);
  check(b.headTitle && b.headTitle === b.chapterTitle, 'B1 顶部左侧显示当前章节标题（与正文标题一致）');
  check(!b.hasKind, 'B2 顶部左侧不显示作者/副标题（.se-kind 已移除）');
  check(!b.hasFbTitle, 'B3 底部浮动进度条不再显示章节标题');
  check(b.fbItemCount >= 2, 'B4 底部浮动进度条仍保留「章节 x/y」与「总进度」');
  check(b.styleBtn >= 0, 'B5 工具栏存在「样式」按钮');
  check(b.searchIdx >= 0 && b.nextIdx >= 0 && b.styleBtn > b.searchIdx && b.styleBtn < b.nextIdx, 'B6 「样式」按钮位于「搜索」与「下一章」之间');

  // 点击样式按钮
  await evaluate(`(() => { const btns=[...document.querySelectorAll('.rd-toolbar button')]; const b=btns.find(x=>/样式/.test(x.textContent)); if(b) b.click(); })()`);
  await sleep(800);
  const b7 = await evaluate(`(() => {
    const side = document.querySelector('.rd-side-mask');
    const activeStyle = document.querySelector('.rd-side-tab.on');
    const panel = document.querySelector('.rd-side [data-read-style-panel]');
    return { sideOpen: !!side, activeTab: activeStyle?.textContent?.trim() ?? '', hasPanel: !!panel };
  })()`);
  check(b7.sideOpen, 'B7 点击「样式」按钮打开侧滑浮层');
  check(b7.activeTab.includes('样式'), 'B8 侧滑浮层自动切到「样式」tab');
  check(b7.hasPanel, 'B9 侧滑样式 tab 内包含阅读样式面板');

  console.log('\n===== C. 默认封面 =====');
  // 切到设置页打开强制默认封面
  await nav('#/settings');
  await sleep(800);
  await evaluate(`(() => { const it=[...document.querySelectorAll('.settings-nav-item')].find(x=>x.textContent.trim()==='外观'); if(it) it.click(); })()`);
  await sleep(500);
  await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.setting-row')];
    const row = rows.find(r => r.textContent.includes('强制使用默认封面'));
    const sw = row?.querySelector('.switch');
    if (sw && !sw.classList.contains('on')) sw.click();
  })()`);
  await sleep(400);
  // 回搜索页看默认封面是否生效
  await nav('#/search');
  await sleep(1200);
  // 点 demo 分类并搜索
  await evaluate(`(() => { const it=[...document.querySelectorAll('.cat-chip')].find(x=>x.textContent.includes('demo')); if(it) it.click(); })()`);
  await sleep(600);
  await evaluate(`(() => { const el=document.querySelector('.toolbar.searchbar .kw'); if(el){ el.value='验收'; el.dispatchEvent(new Event('input',{bubbles:true})); } })()`);
  await evaluate(`(() => { const b=[...document.querySelectorAll('.toolbar.searchbar button')].find(x=>/搜索/.test(x.textContent)); if(b) b.click(); })()`);
  await waitFor(`document.querySelectorAll('.item-card').length > 0`, 30000);
  await sleep(800);
  const c1 = await evaluate(`(() => {
    const cards = [...document.querySelectorAll('.item-card')];
    const gens = cards.flatMap(c => [...c.querySelectorAll('.cv-gen')]);
    const urls = gens.map(el => getComputedStyle(el).backgroundImage).filter(u => u.includes('default-cover.jpg'));
    return { genCount: gens.length, defaultCount: urls.length, cardCount: cards.length };
  })()`);
  check(c1.cardCount > 0, 'C1 搜索页存在 demo 结果卡片');
  check(c1.genCount > 0, 'C2 搜索页存在使用默认封面的卡片');
  check(c1.defaultCount > 0, 'C3 默认封面底图为 /assets/default-cover.jpg');

  finish();
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(async () => {
  try { await send('Browser.close'); } catch { /* ignore */ }
  chrome.kill();
});
