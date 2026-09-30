/**
 * 端到端探针：用户 2026-09-30 Add 的第二波 UI 修正
 * ① 阅读界面顶部/底部布局再修正
 * ② 阅读样式入口改为独立浮层，目录侧滑保留 目录/书签/标注/搜索
 * ③ 有真实封面时不在封面卡片上重复书名/作者
 *
 * 跑法：
 *   PORT=3427 YUEDU_DATA_DIR=tmp/e2e-ui2 YUEDU_BOOK_DIR=tmp/e2e-ui2-src YUEDU_CMS_DIR=tmp/e2e-ui2-cms \
 *     node apps/desktop/server-bundle.mjs &
 *   APP=http://127.0.0.1:3427 node scripts/probe-ui-fixes3-20260930.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? '9279');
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

async function openDemoChapter() {
  await nav('#/search');
  await sleep(1000);
  await evaluate(`(() => { const el=document.querySelector('.toolbar.searchbar .kw'); if(el){ el.value='验收'; el.dispatchEvent(new Event('input',{bubbles:true})); } })()`);
  await evaluate(`(() => { const b=[...document.querySelectorAll('.toolbar.searchbar button')].find(x=>/搜索/.test(x.textContent)); if(b) b.click(); })()`);
  const itemsReady = await waitFor(`document.querySelectorAll('.item-card').length > 0`, 30000);
  check(itemsReady, 'openDemoChapter 搜索到 demo 书籍');
  if (!itemsReady) return false;
  // 点详情
  await evaluate(`(() => { const c=document.querySelectorAll('.item-card')[0]; const b=[...c.querySelectorAll('.foot button')].find(x=>/详情/.test(x.textContent)); (b || c.querySelector('.title')).click(); })()`);
  await sleep(1200);
  await waitFor(`!!document.querySelector('.se-mask .rd-ch')`, 30000);
  await evaluate(`(() => { document.querySelector('.se-mask .rd-ch').click(); })()`);
  await waitFor(`!!document.querySelector('.rd-content')`, 30000);
  await sleep(800);
  return true;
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

  console.log('===== A. 设置页：阅读分区无阅读样式入口 =====');
  await nav('#/settings');
  await sleep(600);
  await evaluate(`(() => { const it=[...document.querySelectorAll('.settings-nav-item')].find(x=>x.textContent.trim()==='阅读'); if(it) it.click(); })()`);
  await sleep(500);
  const a1 = await evaluate(`(() => {
    const section = [...document.querySelectorAll('.settings-content')].find(c => c.querySelector('h3')?.textContent?.trim() === '阅读');
    if (!section) return null;
    return { panels: section.querySelectorAll('[data-read-style-panel]').length };
  })()`);
  check(a1 && a1.panels === 0, 'A1 设置→阅读里没有阅读样式面板');

  console.log('\n===== B. 阅读界面顶部/底部布局 =====');
  const opened = await openDemoChapter();
  if (!opened) { finish(); return; }

  const b = await evaluate(`(() => {
    const headStrong = document.querySelector('.se-head strong');
    const headKind = document.querySelector('.se-head .se-kind');
    const posTitle = document.querySelector('.rd-pos-title');
    const posSub = document.querySelector('.rd-pos-sub');
    const fbTitle = document.querySelector('.rd-floatbar .rd-fb-title');
    const chapterTitle = document.querySelector('.rd-chapter.rd-book-title');
    const toolbarBtns = [...document.querySelectorAll('.rd-toolbar button')].map(x=>x.textContent.trim());
    const styleBtn = toolbarBtns.findIndex(t=>/样式/.test(t));
    const searchIdx = toolbarBtns.findIndex(t=>/搜索/.test(t));
    const nextIdx = toolbarBtns.findIndex(t=>/下一章/.test(t));
    return {
      headTitle: headStrong?.textContent ?? '',
      hasKind: !!headKind,
      posTitle: posTitle?.textContent ?? '',
      posSub: posSub?.textContent ?? '',
      fbTitle: fbTitle?.textContent ?? '',
      chapterTitle: chapterTitle?.textContent ?? '',
      styleBtn, searchIdx, nextIdx,
    };
  })()`);
  check(b.headTitle === '', 'B1 顶部左上角正文视图不显示章节标题');
  check(!b.hasKind, 'B2 顶部左上角不显示作者/副标题');
  check(b.posTitle && b.posTitle.length > 0, 'B3 顶部中央显示书名');
  check(b.posSub && b.posSub.length > 0, 'B4 顶部中央显示作者/副标题');
  check(b.fbTitle && b.fbTitle === b.chapterTitle, 'B5 底部进度条显示当前章节标题');
  check(b.styleBtn >= 0 && b.searchIdx >= 0 && b.nextIdx >= 0 && b.styleBtn > b.searchIdx && b.styleBtn < b.nextIdx,
        'B6 「样式」按钮位于「搜索」与「下一章」之间');

  console.log('\n===== C. 阅读样式入口：独立浮层 =====');
  await evaluate(`(() => { const btns=[...document.querySelectorAll('.rd-toolbar button')]; const b=btns.find(x=>/样式/.test(x.textContent)); if(b) b.click(); })()`);
  await sleep(800);
  const c1 = await evaluate(`(() => {
    const dlg = document.querySelector('.rd-dlg-style');
    const sideMask = document.querySelector('.rd-side-mask');
    const cats = document.querySelectorAll('.rd-dlg-style .rsp-cat');
    const hasPanel = !!document.querySelector('.rd-dlg-style [data-read-style-panel]');
    return { dlgOpen: !!dlg, sideOpen: !!sideMask, catCount: cats.length, hasPanel };
  })()`);
  check(c1.dlgOpen, 'C1 点击「样式」打开独立浮层');
  check(!c1.sideOpen, 'C2 打开样式时没有同时打开右侧侧滑');
  check(c1.hasPanel && c1.catCount >= 6, 'C3 浮层内包含阅读样式面板且分类入口 ≥6');
  // 关闭样式浮层
  await evaluate(`(() => { const b=document.querySelector('.rd-dlg-style .rd-dlg-head button'); if(b) b.click(); })()`);
  await sleep(300);

  console.log('\n===== D. 目录侧滑只保留 4 个 tab =====');
  await evaluate(`(() => { const b=[...document.querySelectorAll('.se-head button')].find(x=>/目录/.test(x.textContent)); if(b) b.click(); })()`);
  await sleep(600);
  const d1 = await evaluate(`(() => {
    const tabs = [...document.querySelectorAll('.rd-side-tab')].map(x=>x.textContent.trim());
    return {
      tabs,
      hasStyle: tabs.some(t=>t.includes('样式')),
      hasHighlights: tabs.some(t=>t.includes('标注')),
      hasToc: tabs.some(t=>t.includes('目录')),
      hasBookmarks: tabs.some(t=>t.includes('书签')),
      hasSearch: tabs.some(t=>t.includes('搜索')),
    };
  })()`);
  check(!d1.hasStyle, 'D1 侧滑 tab 里没有「样式」');
  check(d1.hasToc && d1.hasBookmarks && d1.hasHighlights && d1.hasSearch,
        'D2 侧滑 tab 包含 目录/书签/标注/搜索');
  check(d1.tabs.length === 4, 'D3 侧滑 tab 数量恰好为 4');

  // 切到标注 tab 看列表
  await evaluate(`(() => { const b=[...document.querySelectorAll('.rd-side-tab')].find(x=>x.textContent.includes('标注')); if(b) b.click(); })()`);
  await sleep(500);
  const d2 = await evaluate(`(() => {
    const list = document.querySelector('.rd-bm-list');
    const empty = document.querySelector('.rd-bm-list .empty');
    return { hasList: !!list, emptyText: empty?.textContent?.trim() ?? '' };
  })()`);
  check(d2.hasList, 'D4 标注 tab 渲染划线高亮列表');
  check(d2.emptyText.includes('还没有标注'), 'D5 无标注时显示空态提示');

  console.log('\n===== E. 封面：有真实封面时不在卡片重复书名 =====');
  await nav('#/search');
  await sleep(1200);
  await evaluate(`(() => { const el=document.querySelector('.toolbar.searchbar .kw'); if(el){ el.value='验收'; el.dispatchEvent(new Event('input',{bubbles:true})); } })()`);
  await evaluate(`(() => { const b=[...document.querySelectorAll('.toolbar.searchbar button')].find(x=>/搜索/.test(x.textContent)); if(b) b.click(); })()`);
  await waitFor(`document.querySelectorAll('.item-card').length > 0`, 30000);
  await sleep(800);
  const e1 = await evaluate(`(() => {
    const card = document.querySelector('.item-card');
    const coverImg = card?.querySelector('.cv-img');
    const coverGen = card?.querySelector('.cv-gen');
    const title = card?.querySelector('.title');
    return { hasImg: !!coverImg, hasGen: !!coverGen, titleText: title?.textContent?.trim() ?? '' };
  })()`);
  check(e1.hasImg, 'E1 demo 搜索结果书籍有真实封面图片');
  check(!e1.hasGen, 'E2 有真实封面时不渲染默认封面文字层');
  check(e1.titleText.length > 0, 'E3 列表视图书名仍正常显示');

  finish();
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(async () => {
  try { await send('Browser.close'); } catch { /* ignore */ }
  chrome.kill();
});
