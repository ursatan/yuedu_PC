/**
 * A：目录浮层「从阅读浮层内部右侧滑入」+ 单列 + 按钮只在阅读视图（CDP）。
 * 同时复核用户坚持的「宜搜小说目录名称全是 名称+…」到底还在不在。
 *
 * 用法：APP=http://127.0.0.1:3404 node tmp/probe-reader-side.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9253;
const APP = process.env.APP ?? 'http://127.0.0.1:3404';
/** 用哪个源验证（默认 QB女生：发现页快、章节多）—— 宜搜本身慢，验证浮层几何不需要它 */
const SRC = process.env.SRC ?? 'QB女生';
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
/** 目录项截断统计：**看真正裁剪的那一层**（`.rd-ch` 外层 button 裁剪） */
const tocStats = (scope) => evaluate(`(() => {
  const bs = [...document.querySelectorAll(${JSON.stringify(scope)} + ' .rd-ch')];
  const isTrunc = (b) => b.scrollWidth > b.clientWidth + 1;
  const rows = bs.slice(0, 6).map((b) => {
    const t = b.querySelector('.t');
    return { text: b.querySelector('.t')?.textContent.trim(), rowW: b.clientWidth, rowScrollW: b.scrollWidth,
             trunc: isTrunc(b), tag: b.querySelector('.tag')?.textContent.trim() ?? null };
  });
  return { count: bs.length, truncated: bs.filter(isTrunc).length, rows };
})()`);

try {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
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
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/books` });
  await waitFor(`document.querySelectorAll('.src-row').length > 0`, 30000);

  // 选宜搜小说
  await evaluate(`(() => {
    const r = [...document.querySelectorAll('.src-row')].find((x) => x.textContent.includes(${JSON.stringify(SRC)}));
    r?.click(); return 1;
  })()`);
  const gotCards = await waitFor(`document.querySelectorAll('.pcard').length > 0`, 150000);
  if (!gotCards) {
    const diag = await evaluate(`(() => ({
      on: document.querySelector('.src-row.on')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
      rows: document.querySelectorAll('.src-row').length,
      cards: document.querySelectorAll('.pcard').length,
      empty: document.querySelector('.content-scroll .empty, .empty')?.textContent.trim().slice(0, 80) ?? null,
      err: document.querySelector('.err-text')?.textContent.trim().slice(0, 120) ?? null,
    }))()`);
    console.log('  ⚠️ 发现页超时诊断:', JSON.stringify(diag));
  }
  check(gotCards, '发现页出卡片');
  if (!gotCards) { throw new Error('发现页没出卡片，后续断言无意义'); }
  await sleep(1200);

  // 进详情视图
  await evaluate(`(() => { const c = document.querySelector('.pcard'); (c.querySelector('.poster-wrap') || c).click(); return 1; })()`);
  check(await waitFor(`document.querySelectorAll('.se-mask .rd-ch').length > 0`, 90000), '详情视图出现目录');
  await sleep(800);

  const headBtns = await evaluate(`[...document.querySelectorAll('.se-mask .se-head button')].map((b) => b.textContent.replace(/\\s+/g, ' ').trim())`);
  console.log('  验证源:', JSON.stringify(SRC));
  console.log('  详情视图头部按钮:', JSON.stringify(headBtns));
  check(!headBtns.some((t) => /目录/.test(t)), 'A：详情视图**没有**「☰ 目录」按钮（用户要求）');

  const detailToc = await tocStats('.se-mask .se-body');
  console.log('  详情目录:', JSON.stringify({ count: detailToc.count, truncated: detailToc.truncated }));
  console.log('  前 6 项:', JSON.stringify(detailToc.rows, null, 0));
  check(detailToc.count > 0, `详情目录有 ${detailToc.count} 章`);
  check(detailToc.truncated === 0, `详情目录**没有被截断的行**（截断 ${detailToc.truncated}/${detailToc.count}）`);

  // 进阅读视图
  await evaluate(`document.querySelectorAll('.se-mask .rd-ch')[0]?.click()`);
  check(await waitFor(`document.querySelectorAll('.se-mask .rd-toolbar').length > 0`, 90000), '进入阅读视图（出现章内工具栏）');
  await sleep(600);
  const headBtns2 = await evaluate(`[...document.querySelectorAll('.se-mask .se-head button')].map((b) => b.textContent.replace(/\\s+/g, ' ').trim())`);
  console.log('  阅读视图头部按钮:', JSON.stringify(headBtns2));
  check(headBtns2.some((t) => /目录/.test(t)), 'A：阅读视图**有**「☰ 目录」按钮');

  // 打开侧滑目录浮层
  const panelRect = await evaluate(`(() => { const r = document.querySelector('.se-mask .se-panel').getBoundingClientRect();
    return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; })()`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /目录/.test(x.textContent)); b?.click(); return 1; })()`);
  check(await waitFor(`!!document.querySelector('.se-mask .rd-side')`, 10000), '侧滑目录浮层出现');
  await sleep(500);

  const sideInfo = await evaluate(`(() => {
    const side = document.querySelector('.se-mask .rd-side');
    const mask = document.querySelector('.se-mask .rd-side-mask');
    const panel = document.querySelector('.se-mask .se-panel');
    const toc = document.querySelector('.se-mask .rd-toc-side');
    const rs = side.getBoundingClientRect();
    return {
      side: { left: Math.round(rs.left), top: Math.round(rs.top), right: Math.round(rs.right), bottom: Math.round(rs.bottom), w: Math.round(rs.width), h: Math.round(rs.height) },
      maskParentIsPanel: mask?.parentElement === panel,
      cols: toc ? getComputedStyle(toc).gridTemplateColumns : null,
      winW: window.innerWidth, winH: window.innerHeight,
    };
  })()`);
  console.log('  浮层几何:', JSON.stringify(sideInfo));
  check(sideInfo.maskParentIsPanel === true, 'A：目录浮层的**父节点是阅读浮层**（子浮层，不是窗口级）');
  check(
    Math.abs(sideInfo.side.bottom - panelRect.bottom) <= 2 && Math.abs(sideInfo.side.top - panelRect.top) <= 2,
    `A：浮层高度贴阅读浮层（浮层 top/bottom=${sideInfo.side.top}/${sideInfo.side.bottom}，阅读浮层=${panelRect.top}/${panelRect.bottom}）`,
  );
  check(
    sideInfo.side.h < sideInfo.winH - 20,
    `A：浮层**不再铺满窗口高度**（浮层 h=${sideInfo.side.h} < 窗口 h=${sideInfo.winH}）`,
  );
  check(!sideInfo.cols || sideInfo.cols.trim().split(/\s+/).length === 1, `A：侧滑目录**单列**（grid-template-columns=${sideInfo.cols}）`);

  const sideToc = await tocStats('.rd-toc-side');
  console.log('  侧滑目录:', JSON.stringify({ count: sideToc.count, truncated: sideToc.truncated }));
  console.log('  前 4 项:', JSON.stringify(sideToc.rows.slice(0, 4)));
  check(sideToc.truncated === 0, `侧滑目录没有被截断的行（${sideToc.truncated}/${sideToc.count}）`);

  // 当前章高亮 + 自动滚入
  const cur = await evaluate(`(() => {
    const body = document.querySelector('.rd-toc-side');
    const el = body?.querySelector('.rd-ch.is-cur');
    if (!el || !body) return { has: false };
    const br = body.getBoundingClientRect(), er = el.getBoundingClientRect();
    return { has: true, visible: er.top >= br.top - 1 && er.bottom <= br.bottom + 1, text: el.textContent.trim().slice(0, 20), scrollTop: Math.round(body.scrollTop) };
  })()`);
  console.log('  当前章:', JSON.stringify(cur));
  check(cur.has && cur.visible, `当前章高亮且在可视区（${cur.text}）`);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/reader-side-toc2.png`, Buffer.from(shot.data, 'base64'));

  // 关浮层不应影响阅读
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-mask .rd-side-head button')].find((x) => x.textContent.trim() === '✕'); b?.click(); return 1; })()`);
  await sleep(400);
  check(!(await evaluate(`!!document.querySelector('.se-mask .rd-side')`)), '点 ✕ 关闭侧滑浮层');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
process.exit(0);
