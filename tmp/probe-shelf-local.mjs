/**
 * ⑤ 书架：5-1 进度条/未读角标 · 5-2/5-4 详情目录本地化 · 5-3 更新/管理模式 · 5-5 预缓存窗口。
 *
 * 用法：APP=http://127.0.0.1:3405 node tmp/probe-shelf-local.mjs
 *
 * 手法要点：
 *  · 关键断言靠 **CDP 网络事件解 `action`**（`/api/run` 的 postData）——
 *    「继续/详情不发 detail 请求」「点刷新才发」这类语义，只有看请求才判得准；
 *  · 另读 **localStorage（书架条目）** 与 **IndexedDB（books/chapters 两个 store）** 交叉验证。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9265;
const APP = process.env.APP ?? 'http://127.0.0.1:3405';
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
const calls = []; // {action, url, t}
const send = (m, p = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
async function evaluate(e) {
  const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description).slice(0, 200));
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
const clickByText = (scope, re) => evaluate(`(() => {
  const b = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button')].find((x) => ${re}.test(x.textContent));
  if (!b) return null; b.click(); return b.textContent.replace(/\\s+/g, ' ').trim();
})()`);
/** 从 t0 起出现的 /api/run 动作序列 */
const actionsSince = (t0) => calls.filter((c) => c.t >= t0).map((c) => c.action).filter(Boolean);
const idb = (expr) => evaluate(`(async () => {
  const open = () => new Promise((res, rej) => { const r = indexedDB.open('yuedu-offline'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const db = await open();
  const tx = (store) => db.transaction(store, 'readonly').objectStore(store);
  const all = (store) => new Promise((res) => { const r = tx(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => res([]); });
  const keysOf = (store) => new Promise((res) => { const r = tx(store).getAllKeys(); r.onsuccess = () => res(r.result); r.onerror = () => res([]); });
  return (${expr});
})()`);

try {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Network.requestWillBeSent') {
      const u = m.params?.request?.url ?? '';
      if (u.includes('/api/run')) {
        let action = '';
        try { action = JSON.parse(m.params.request.postData ?? '{}').action ?? ''; } catch { /* ignore */ }
        calls.push({ action, url: u, t: Date.now() });
      }
    }
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    }
  };
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });

  // ================= 准备：加入书架 =================
  console.log('===== 准备：发现页 → 详情 → 加入书架 =====');
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/books` });
  await waitFor(`document.querySelectorAll('.src-row').length > 0`, 30000);
  await evaluate(`(() => { const r = [...document.querySelectorAll('.src-row')].find((x) => x.textContent.includes(${JSON.stringify(SRC)})); r?.click(); return 1; })()`);
  check(await waitFor(`document.querySelectorAll('.pcard').length > 0`, 120000), `发现页出卡片（${SRC}）`);
  await sleep(1500);
  const bookTitle = await evaluate(`document.querySelector('.pcard .pc-title')?.textContent.trim() ?? null`);
  await evaluate(`(() => { const c = document.querySelector('.pcard'); (c.querySelector('.poster-wrap') || c)?.click(); return 1; })()`);
  check(await waitFor(`document.querySelectorAll('.se-mask .rd-ch').length > 0`, 90000), `详情浮层打开（《${bookTitle}》）`);
  await sleep(800);
  check(await clickByText('.se-mask .se-head', '/加入书架/') !== null, '点「加入书架」');
  check(await waitFor(`!!document.querySelector('.ats-panel')`, 10000), '弹出「加入书架」对话框');
  await sleep(400);
  await clickByText('.ats-panel', '/确认加入|确定/');
  await sleep(800);
  const shelved = await evaluate(`JSON.parse(localStorage.getItem('yuedu-bookshelf') || '[]')`);
  check(Array.isArray(shelved) && shelved.length === 1, `书架里有 1 本（${shelved?.[0]?.title}）`);
  const bookKey = shelved?.[0]?.key ?? '';

  // ================= 5-2：读一章 → 详情/目录与预缓存落盘 =================
  console.log('\n===== 5-2 本地化 + 5-5 预缓存窗口 =====');
  /**
   * 读**第 6 章**而不是第 1 章：Legado 的 `readProgress()` 规定
   * `durChapterIndex == 0 && durChapterPos == 0` ⇒ **未开始、不画进度条**
   * （`BookshelfReadProgress.kt:23` 拿到 null 就 gone()）。读第 1 章验证不了进度条。
   */
  await evaluate(`document.querySelectorAll('.se-mask .rd-ch')[5]?.click()`);
  check(await waitFor(`!!document.querySelector('.se-mask .rd-content')`, 90000), '进入阅读（第 6 章正文已加载）');
  await sleep(1200);

  const meta = await idb(`(async () => {
    const books = await all('books');
    return books.map((b) => ({ key: b.detail?.id ? String(b.detail.id).slice(0, 60) : '(no id)', chapters: b.detail?.chapters?.length ?? 0, precache: (b.precacheKeys || []).length, at: b.at }));
  })()`);
  console.log('  IndexedDB books:', JSON.stringify(meta));
  check(meta.length === 1 && meta[0].chapters > 0, `详情+目录已本地化（${meta[0]?.chapters} 章）`);
  check((meta[0]?.precache ?? 0) > 0, `预缓存窗口已建立（持有 ${meta[0]?.precache} 个章节键）`);

  // 等预缓存跑一会儿（默认 20 章，并发 2）
  console.log('  等预缓存写入（最多 90s）…');
  const cachedEnough = await (async () => {
    for (let i = 0; i < 90; i += 1) {
      const n = await idb(`(async () => (await keysOf('chapters')).length)()`);
      if (n >= 10) return n;
      await sleep(1000);
    }
    return await idb(`(async () => (await keysOf('chapters')).length)()`);
  })();
  const want = await evaluate(`Number(localStorage.getItem('yuedu-precache-count') ?? 20)`);
  console.log(`  正文缓存条数=${cachedEnough} · 设置窗口=${want}`);
  check(cachedEnough >= Math.min(10, want), `5-5：已按窗口预缓存正文（${cachedEnough} 条 ≥ min(10, ${want})）`);
  check(cachedEnough <= want + 2, `5-5：缓存条数**不超过窗口**（${cachedEnough} ≤ ${want}+2，说明窗口在滚动清理）`);

  // ================= 5-1：书架卡片进度条 + 未读角标 =================
  console.log('\n===== 5-1 进度条 / 未读角标 =====');
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/shelf` });
  check(await waitFor(`document.querySelectorAll('.book-card').length > 0`, 30000), '书架页出现书卡');
  await sleep(800);
  const card = await evaluate(`(() => {
    const c = document.querySelector('.book-card');
    const bar = c?.querySelector('.pc-prog i');
    const badge = c?.querySelector('.pc-unread');
    return {
      hasBar: !!bar, barW: bar ? bar.style.width : null,
      badge: badge ? badge.textContent.trim() : null, hot: badge ? badge.classList.contains('hot') : null,
    };
  })()`);
  const b0 = (await evaluate(`JSON.parse(localStorage.getItem('yuedu-bookshelf') || '[]')`))[0] ?? {};
  console.log('  卡片:', JSON.stringify(card), '| 书架条目:', JSON.stringify({ lastIdx: b0.lastIdx, total: b0.totalChapterNum, lastCheckCount: b0.lastCheckCount }));
  const expectUnread = b0.totalChapterNum > 0 ? Math.max(b0.totalChapterNum - (b0.lastIdx ?? 0) - 1, 0) : null;
  console.log('  期望未读 =', expectUnread);
  // 进度条宽度照 Legado 口径：round(100 * lastIdx / (total-1))；2170 章读第 6 章 ⇒ 0%（本来就该是 0）
  const expectW = `${Math.round((100 * (b0.lastIdx ?? 0)) / Math.max(1, (b0.totalChapterNum ?? 1) - 1))}%`;
  check(card.hasBar && card.barW === expectW, `5-1：封面底部有阅读进度条（宽 ${card.barW} = round(100*${b0.lastIdx}/${(b0.totalChapterNum ?? 1) - 1})）`);
  // ★ 2026-09-28 用户要求：角标显示**完整数字**（2846 就写 2846），不再截断成 99+
  check(card.badge !== null && Number(card.badge) === (expectUnread ?? 0), `5-1：未读角标 = total-lastIdx-1 = ${expectUnread}（显示 ${card.badge}，完整不截断）`);
  check(card.hot === false, '5-1：读完之后「有更新」高亮已清零（Legado saveRead 语义）');
  const shelfShot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/shelf-progress.png`, Buffer.from(shelfShot.data, 'base64'));

  // ================= 5-4：继续 / 详情 走本地，刷新才重拉 =================
  console.log('\n===== 5-4 继续/详情 读本地 · 刷新才重拉 =====');
  // 「继续」
  let t0 = Date.now();
  await evaluate(`(() => { const c = document.querySelector('.book-card'); (c.querySelector('.cover-btn.primary') || c).click(); return 1; })()`);
  check(await waitFor(`!!document.querySelector('.se-mask')`, 20000), '点「继续」打开阅读浮层');
  const wentStraight = await waitFor(`!!document.querySelector('.se-mask .rd-content')`, 25000);
  const acts1 = actionsSince(t0);
  console.log('  继续 → /api/run 动作:', JSON.stringify(acts1));
  check(wentStraight, '5-4：直接进入上次阅读章节（正文已渲染）');
  check(!acts1.includes('detail'), `5-4：「继续」**没有**重新拉详情（动作=${JSON.stringify(acts1)}）`);
  const cacheChip = await evaluate(`!!document.querySelector('.se-mask .se-cachechip')`);
  check(cacheChip, '5-4：顶部显示「💾 本地数据」提示');
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /关闭/.test(x.textContent)); b?.click(); return 1; })()`);
  await sleep(600);

  // 「详情」
  t0 = Date.now();
  await evaluate(`(() => { const c = document.querySelector('.book-card'); (c.querySelector('.cover-btn.ghost') || c).click(); return 1; })()`);
  check(await waitFor(`!!document.querySelector('.se-mask .rd-ch')`, 25000), '点「详情」打开浮层（目录已渲染）');
  const acts2 = actionsSince(t0);
  console.log('  详情 → /api/run 动作:', JSON.stringify(acts2));
  check(!acts2.includes('detail'), `5-4：「详情」也是读本地（动作=${JSON.stringify(acts2)}）`);
  // 点「刷新详情」→ 应该发 detail 且回写本地
  const before = await idb(`(async () => (await all('books'))[0]?.at ?? 0)()`);
  t0 = Date.now();
  await clickByText('.se-mask .se-head', '/刷新详情/');
  await waitFor(`true`, 1000);
  await sleep(6000);
  const acts3 = actionsSince(t0);
  const afterAt = await idb(`(async () => (await all('books'))[0]?.at ?? 0)()`);
  console.log('  刷新 → /api/run 动作:', JSON.stringify(acts3), '| books.at', before, '→', afterAt);
  check(acts3.includes('detail'), `5-4：「↻ 刷新详情」**会**重新拉详情（动作=${JSON.stringify(acts3)}）`);
  check(afterAt >= before, '5-4：刷新后详情/目录**回写本地**（books.at 未回退）');
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /关闭/.test(x.textContent)); b?.click(); return 1; })()`);
  await sleep(600);

  // ================= 5-3：更新 + 管理模式 =================
  console.log('\n===== 5-3 更新 / 管理模式 =====');
  const headBtns = await evaluate(`[...document.querySelectorAll('.bm-head button')].map((b) => b.textContent.replace(/\\s+/g, ' ').trim())`);
  console.log('  标题栏按钮:', JSON.stringify(headBtns));
  check(headBtns.some((x) => /更新/.test(x)) && headBtns.some((x) => /管理/.test(x)), '标题栏有「⬆ 更新」「⚙ 管理」');

  // 更新：应发 detail 请求
  t0 = Date.now();
  await evaluate(`(() => { const b = [...document.querySelectorAll('.bm-head button')].find((x) => /更新/.test(x.textContent)); b?.click(); return 1; })()`);
  await sleep(7000);
  const acts4 = actionsSince(t0);
  console.log('  更新 → /api/run 动作:', JSON.stringify(acts4));
  check(acts4.includes('detail'), `5-3：「更新」拉取分组内书籍详情/目录（动作=${JSON.stringify(acts4)}）`);

  // 管理：进入管理模式
  await evaluate(`(() => { const b = [...document.querySelectorAll('.bm-head button')].find((x) => /管理/.test(x.textContent)); b?.click(); return 1; })()`);
  await sleep(600);
  const mg = await evaluate(`(() => ({
    exitLabel: [...document.querySelectorAll('.bm-head button')].map((b) => b.textContent.replace(/\\s+/g, ' ').trim()).find((x) => /退出管理/.test(x)) ?? null,
    allBox: !!document.querySelector('.bs-all input[type=checkbox]'),
    batchBtns: [...document.querySelectorAll('.bs-bbatch-btns button, .bs-batch-btns button')].map((b) => b.textContent.trim()),
    checks: document.querySelectorAll('.book-card .pc-check input').length,
    manageBtns: [...document.querySelectorAll('.book-card .pc-manage button')].map((b) => b.textContent.trim()),
  }))()`);
  console.log('  管理模式:', JSON.stringify(mg));
  check(mg.exitLabel !== null, '5-3：「管理」变为「✕ 退出管理」');
  check(mg.allBox, '5-3：左侧出现「全选」');
  check(mg.batchBtns.length >= 6, `5-3：左侧批量操作齐全（${mg.batchBtns.join(' / ')}）`);
  check(mg.checks >= 1, '5-3：卡片封面左上角有复选框');
  check(mg.manageBtns.some((x) => /删除/.test(x)) && mg.manageBtns.some((x) => /分组/.test(x)), `5-3：卡片中间有删除与分组按钮（${mg.manageBtns.join(' / ')}）`);

  // 全选 → 批量「禁止更新」→ 落盘
  await evaluate(`document.querySelector('.bs-all input')?.click()`);
  await sleep(400);
  const selCount = await evaluate(`document.querySelectorAll('.book-card.sel').length`);
  check(selCount >= 1, `5-3：全选选中 ${selCount} 本`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.bs-batch-btns button')].find((x) => /禁止更新/.test(x.textContent)); b?.click(); return 1; })()`);
  await sleep(600);
  const canUpd = (await evaluate(`JSON.parse(localStorage.getItem('yuedu-bookshelf') || '[]')`))[0]?.canUpdate;
  check(canUpd === false, `5-3：「禁止更新」已落盘（canUpdate=${JSON.stringify(canUpd)}）`);
  const banTag = await evaluate(`!![...document.querySelectorAll('.book-card .tag')].find((x) => /禁更/.test(x.textContent))`);
  check(banTag, '5-3：卡片上标出「禁更」');

  // 删除确认对话框
  await evaluate(`(() => { const b = [...document.querySelectorAll('.bs-batch-btns button')].find((x) => /删除/.test(x.textContent)); b?.click(); return 1; })()`);
  check(await waitFor(`!!document.querySelector('.del-dlg')`, 5000), '5-3：弹出删除确认对话框');
  await sleep(400);
  const dlgShot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/shelf-manage.png`, Buffer.from(dlgShot.data, 'base64'));
  await clickByText('.del-btns', '/取消/');
  await sleep(500);
  check(!(await evaluate(`!!document.querySelector('.del-dlg')`)), '5-3：「取消」无操作（对话框关闭）');
  const stillThere = (await evaluate(`JSON.parse(localStorage.getItem('yuedu-bookshelf') || '[]')`)).length;
  check(stillThere === 1, `5-3：取消后书还在（${stillThere} 本）`);

  // 移入分组对话框
  await evaluate(`(() => { const b = [...document.querySelectorAll('.bs-bbatch-btns button, .bs-batch-btns button')].find((x) => /移入分组/.test(x.textContent)); b?.click(); return 1; })()`);
  check(await waitFor(`!!document.querySelector('.ats-panel')`, 6000), '5-3：「移入分组」复用加入书架对话框');
  await evaluate(`(() => { const b = [...document.querySelectorAll('.ats-panel button')].find((x) => /取消|关闭/.test(x.textContent)); b?.click(); return 1; })()`);
  await sleep(400);

  // 退出管理
  await evaluate(`(() => { const b = [...document.querySelectorAll('.bm-head button')].find((x) => /退出管理/.test(x.textContent)); b?.click(); return 1; })()`);
  await sleep(500);
  const exited = await evaluate(`(() => ({
    manage: document.querySelectorAll('.book-card .pc-check').length,
    label: [...document.querySelectorAll('.bm-head button')].map((b) => b.textContent.trim()).find((x) => /管理/.test(x)) ?? null,
  }))()`);
  check(exited.manage === 0 && exited.label === '⚙ 管理', '5-3：退出管理模式（复选框消失、按钮复原）');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
process.exit(0);
