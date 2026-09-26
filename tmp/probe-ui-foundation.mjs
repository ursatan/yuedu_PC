/**
 * ① 发现页左栏（筛选隔离 / 滚动保持 / 分组下拉）+ ③ 我的库两页 的端到端验证（CDP）。
 *
 * ① 断言：
 *   · 书院输入筛选词 → 切到影院 → 输入框为空（**按发现页隔离**）
 *   · 切回书院 → 筛选词仍在（跨路由往返不丢）
 *   · 分组下拉列出「全部分组(N)」+ 各分组(计数)；选中分组能过滤源列表
 *   · 源列表滚动位置按发现页各自记住（切回来仍能看到原来那个源）
 * ③ 断言：影视库三 tab + 计数、进度条、hover 操作按钮；书架页类型标记 + 相对时间
 *
 * 用法： APP=http://127.0.0.1:3401 node tmp/probe-ui-foundation.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9233;
const APP = process.env.APP ?? 'http://127.0.0.1:3401';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

let pass = 0;
let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass++; console.log('  ✅', msg); } else { fail++; console.log('  ❌', msg); }
};

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--autoplay-policy=no-user-gesture-required', '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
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
const nav = async (hash) => { await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` }); await sleep(6500); };
const goHash = async (hash, ms = 2500) => { await evaluate(`location.hash = ${JSON.stringify(hash)}`); await sleep(ms); };

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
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
  await send('Runtime.enable');
  await send('Page.enable');

  // ---------- ① 书院 / 影院 ----------
  console.log('\n===== ① 发现页左栏 =====');
  await nav('#/discovery/books');
  const booksInfo = await evaluate(`(() => {
    const el = document.querySelector('.src-filter');
    return { hasInput: !!el, rows: document.querySelectorAll('.src-row').length, btn: document.querySelector('.sg-btn')?.textContent.replace(/\\s+/g,' ').trim() };
  })()`);
  console.log('  书院初始:', JSON.stringify(booksInfo));
  check(booksInfo.hasInput && booksInfo.rows > 0, `书院源列表已渲染（${booksInfo.rows} 行）`);
  check(/全部分组/.test(booksInfo.btn ?? ''), `分组下拉默认「全部分组」：${booksInfo.btn}`);

  // ---- 先做「滚动位置保持」测试：必须在**未筛选**（433 行、可滚动）时做 ----
  const scrollPrep = await evaluate(`(() => {
    const el = document.querySelector('.src-list');
    el.scrollTop = 400;
    const on = el.querySelector('.src-row.on');
    const lr = el.getBoundingClientRect();
    const rr = on ? on.getBoundingClientRect() : null;
    return { top: el.scrollTop, h: el.scrollHeight, c: el.clientHeight, hasSel: !!on,
      selVisible: rr ? (rr.top >= lr.top - 1 && rr.bottom <= lr.bottom + 1) : null };
  })()`);
  console.log('  书院滚动（未筛选）:', JSON.stringify(scrollPrep));
  check(scrollPrep.top === 400, `滚动生效（scrollTop=400，列表高 ${scrollPrep.h} > 视窗 ${scrollPrep.c}）`);

  await goHash('#/discovery/video', 5000);
  await goHash('#/discovery/books', 3000);
  const scrollBack = await evaluate(`(() => {
    const el = document.querySelector('.src-list');
    return { top: el.scrollTop, rows: document.querySelectorAll('.src-row').length };
  })()`);
  console.log('  切影院再切回书院:', JSON.stringify(scrollBack));
  check(scrollBack.top === 400, `书院↔影院 往返保留滚动位置（scrollTop=${scrollBack.top}，切走前=400）`);

  // 场景二：**离开发现页再回来**（组件重建）→ 已选中的源必须可见
  await goHash('#/shelf', 3000);
  await goHash('#/discovery/books', 5000);
  const remount = await evaluate(`(() => {
    const el = document.querySelector('.src-list');
    const on = el.querySelector('.src-row.on');
    const lr = el.getBoundingClientRect();
    const rr = on ? on.getBoundingClientRect() : null;
    return { hasSel: !!on, visible: rr ? (rr.top >= lr.top - 1 && rr.bottom <= lr.bottom + 1) : null, top: el.scrollTop };
  })()`);
  console.log('  去书架再回书院:', JSON.stringify(remount));
  check(remount.hasSel && remount.visible, `重进发现页时已选中的源在可视区（scrollTop=${remount.top}）`);

  // ---- 筛选隔离 ----
  const filtered = await evaluate(`(() => {
    const el = document.querySelector('.src-filter');
    el.value = '七猫';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 1;
  })()`);
  await sleep(800);
  const afterType = await evaluate(`(() => ({
    val: document.querySelector('.src-filter').value,
    rows: document.querySelectorAll('.src-row').length,
    cnt: document.querySelector('.sg-btn .kc-n')?.textContent,
  }))()`);
  console.log('  输入「七猫」后:', JSON.stringify(afterType));
  check(afterType.val === '七猫', '筛选词已写入');
  check(afterType.rows > 0 && afterType.rows < booksInfo.rows, `列表被筛选（${booksInfo.rows} → ${afterType.rows}）`);

  // 分组下拉：打开并读取选项
  const menu = await evaluate(`(() => {
    document.querySelector('.sg-btn').click();
    return 1;
  })()`);
  await sleep(400);
  const menuItems = await evaluate(`(() => {
    const items = [...document.querySelectorAll('.sg-menu li')].map(li => li.textContent.replace(/\\s+/g,' ').trim());
    return { n: items.length, head: items.slice(0, 4), hasAll: items.some(t => /全部分组/.test(t)) };
  })()`);
  console.log('  分组下拉:', JSON.stringify(menuItems));
  check(menuItems.n > 1, `下拉有多项（${menuItems.n} 项，含「全部分组」=${menuItems.hasAll}）`);
  check(/\(\d+\)|\d+/.test(menuItems.head[0] ?? ''), `首项带计数：${menuItems.head[0]}`);

  // 选一个分组（选「校验失败」359 个）
  const picked = await evaluate(`(() => {
    const lis = [...document.querySelectorAll('.sg-menu li')];
    const t = lis.find(li => /校验失败/.test(li.textContent)) ?? lis[1];
    const txt = t.textContent.replace(/\\s+/g,' ').trim();
    t.click();
    return txt;
  })()`);
  await sleep(900);
  const afterGroup = await evaluate(`(() => ({
    btn: document.querySelector('.sg-btn')?.textContent.replace(/\\s+/g,' ').trim(),
    rows: document.querySelectorAll('.src-row').length,
    menuOpen: !!document.querySelector('.sg-menu'),
  }))()`);
  console.log(`  选中分组「${picked}」→`, JSON.stringify(afterGroup));
  check(afterGroup.menuOpen === false, '选中后下拉自动收起');
  check(/校验失败/.test(afterGroup.btn ?? ''), `按钮显示当前分组：${afterGroup.btn}`);
  check(afterGroup.rows > 0, `分组过滤后仍有源（${afterGroup.rows} 行）`);

  // 滚到底，记录滚动位置（此时已被文本+分组筛选，行数少 → 不在这里断言滚动）
  const beforeSwitch = await evaluate(`(() => {
    const el = document.querySelector('.src-list');
    return { top: el.scrollTop, h: el.scrollHeight, c: el.clientHeight };
  })()`);
  console.log('  书院（已筛选）列表高度:', JSON.stringify(beforeSwitch));

  // 切到影院（hash 切换，组件实例复用 —— 这正是缺陷场景）
  await goHash('#/discovery/video', 5000);
  const videoState = await evaluate(`(() => {
    const el = document.querySelector('.src-filter');
    return {
      val: el ? el.value : null,
      rows: document.querySelectorAll('.src-row').length,
      btn: document.querySelector('.sg-btn')?.textContent.replace(/\\s+/g,' ').trim(),
      menuOpen: !!document.querySelector('.sg-menu'),
    };
  })()`);
  console.log('  切到影院:', JSON.stringify(videoState));
  check(videoState.val === '', `影院筛选框为空（隔离成功，实际=${JSON.stringify(videoState.val)}）`);
  check(/全部分组/.test(videoState.btn ?? ''), `影院分组回到「全部分组」：${videoState.btn}`);

  // 切回书院
  await goHash('#/discovery/books', 3000);
  const backState = await evaluate(`(() => {
    const el = document.querySelector('.src-filter');
    const list = document.querySelector('.src-list');
    return {
      val: el.value,
      btn: document.querySelector('.sg-btn')?.textContent.replace(/\\s+/g,' ').trim(),
      scrollTop: list.scrollTop,
      rows: document.querySelectorAll('.src-row').length,
    };
  })()`);
  console.log('  切回书院:', JSON.stringify(backState));
  check(backState.val === '七猫', `书院筛选词恢复（实际=${JSON.stringify(backState.val)}）`);
  check(/校验失败/.test(backState.btn ?? ''), `书院分组恢复：${backState.btn}`);

  // 场景三（用户原始诉求）：**选中列表深处的源 → 离开发现页 → 回来**必须能看到它
  await evaluate(`(() => {
    const el = document.querySelector('.src-filter');
    el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.sg-btn').click();
    return 1;
  })()`);
  await sleep(400);
  await evaluate(`(() => {
    const all = [...document.querySelectorAll('.sg-menu li')].find(li => /全部分组/.test(li.textContent));
    all.click(); return 1;
  })()`);
  await sleep(1200);
  const deepPick = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.src-row')];
    const target = rows[250] ?? rows[rows.length - 1];
    if (!target) return { ok: false, n: rows.length };
    const name = target.querySelector('.nm')?.textContent.trim();
    target.click();
    return { ok: true, n: rows.length, name };
  })()`);
  console.log('  选中列表深处的源:', JSON.stringify(deepPick));
  await sleep(6000);
  const marked = await evaluate(`(() => {
    const el = document.querySelector('.src-list');
    const on = el.querySelector('.src-row.on');
    const lr = el.getBoundingClientRect(), rr = on ? on.getBoundingClientRect() : null;
    return { hasSel: !!on, name: on?.querySelector('.nm')?.textContent.trim(),
      visible: rr ? (rr.top >= lr.top - 1 && rr.bottom <= lr.bottom + 1) : null, top: el.scrollTop };
  })()`);
  console.log('  选中后:', JSON.stringify(marked));
  check(marked.hasSel, `深处源已选中（${marked.name}）`);

  await goHash('#/shelf', 3000);
  await goHash('#/discovery/books', 6000);
  const deepBack = await evaluate(`(() => {
    const el = document.querySelector('.src-list');
    const on = el.querySelector('.src-row.on');
    const lr = el.getBoundingClientRect(), rr = on ? on.getBoundingClientRect() : null;
    return { top: el.scrollTop, name: on?.querySelector('.nm')?.textContent.trim(),
      visible: rr ? (rr.top >= lr.top - 1 && rr.bottom <= lr.bottom + 1) : null };
  })()`);
  console.log('  去书架再回书院（深处源）:', JSON.stringify(deepBack));
  check(deepBack.visible === true, `深选中的源回来后仍在可视区（scrollTop=${deepBack.top}，${deepBack.name}）`);

  // ---------- ③ 我的库 ----------
  console.log('\n===== ③ 我的库（影视 / 书架）=====');
  await evaluate(`(() => {
    const now = Date.now();
    const vod = { bookUrl: 'https://demo.test/vod/1', vodId: '9001', title: '测试片A' };
    localStorage.setItem('yuedu-bookshelf', JSON.stringify([
      { key: 's\\u0000' + JSON.stringify(vod), sourceId: 's', payload: vod, title: '测试片A', kind: 'video', cover: '', updatedAt: now - 3600e3,
        lastChapter: { title: '第3集', payload: { raw: 'x', from: 'm3u8线路' } }, progressSec: 600, durationSec: 2400 },
      { key: 's2\\u0000b2', sourceId: 's2', payload: { bookUrl: 'b2' }, title: '测试漫画', kind: 'image', updatedAt: now - 86400e3 },
      { key: 's3\\u0000b3', sourceId: 's3', payload: { bookUrl: 'b3' }, title: '测试小说', kind: 'book', updatedAt: now - 120e3 },
    ]));
    localStorage.setItem('yuedu-watch-history', JSON.stringify([
      { key: 's\\u0000' + JSON.stringify(vod), sourceId: 's', payload: vod, title: '测试片A', lastEpisode: { title: '第3集', payload: { raw: 'x', from: 'm3u8线路' } }, progressSec: 600, durationSec: 2400, updatedAt: now - 3600e3 },
      { key: 's9\\u0000v9', sourceId: 's9', payload: { vodId: 'v9' }, title: '测试片B', updatedAt: now - 600e3 },
    ]));
    return 1;
  })()`);

  await nav('#/video');
  const vl = await evaluate(`(() => {
    const tabs = [...document.querySelectorAll('.vl-tab')].map(t => t.textContent.replace(/\\s+/g,' ').trim());
    const cards = document.querySelectorAll('.vl-card').length;
    const btns = [...document.querySelectorAll('.vl-card .cover-btn')].map(b => b.textContent.trim());
    return { tabs, cards, btns: [...new Set(btns)], bars: document.querySelectorAll('.vl-card .prog-bar').length, empty: !!document.querySelector('.empty-state') };
  })()`);
  console.log('  影视库:', JSON.stringify(vl));
  check(vl.tabs.length === 3, `三 tab：${vl.tabs.join(' | ')}`);
  check(vl.tabs.some((t) => /★ 收藏/.test(t) && /\d/.test(t)), '收藏 tab 带计数');
  check(vl.cards === 1, `收藏 tab 只有 1 张卡（实际 ${vl.cards}）`);
  check(vl.btns.some((b) => /移除收藏/.test(b)) && vl.btns.some((b) => /▶ 播放/.test(b)), `hover 操作按钮：${vl.btns.join(' / ')}`);
  check(vl.bars === 0, '收藏 tab 不显示进度条（与 OmniFlow 一致：只有历史/续播显示）');

  // 切到历史 tab
  const hist = await evaluate(`(() => {
    [...document.querySelectorAll('.vl-tab')].find(t => /历史/.test(t.textContent)).click();
    return 1;
  })()`);
  await sleep(500);
  const histState = await evaluate(`(() => ({
    cards: document.querySelectorAll('.vl-card').length,
    bars: document.querySelectorAll('.vl-card .prog-bar').length,
    clear: !!([...document.querySelectorAll('button')].find(b => /清空历史/.test(b.textContent))),
    lc: [...document.querySelectorAll('.vl-card .lc')].map(x => x.textContent.trim()),
  }))()`);
  console.log('  历史 tab:', JSON.stringify(histState));
  check(histState.cards === 2, `历史 2 条（实际 ${histState.cards}）`);
  check(histState.bars === 1, `进度条只出现在有进度的条目上（实际 ${histState.bars}）`);
  check(histState.clear, '有「清空历史」按钮');
  check(histState.lc.some((t) => /看到：第3集/.test(t)), `显示「看到：…」：${histState.lc.join(' / ')}`);

  // 续播 tab
  await evaluate(`[...document.querySelectorAll('.vl-tab')].find(t => /继续观看/.test(t.textContent)).click()`);
  await sleep(500);
  const resume = await evaluate(`(() => ({
    cards: document.querySelectorAll('.vl-card').length,
    btn: [...document.querySelectorAll('.vl-card .cover-btn')].map(b => b.textContent.trim()).find(t => /续播|播放/.test(t)),
  }))()`);
  console.log('  续播 tab:', JSON.stringify(resume));
  check(resume.cards === 1, `续播 1 条（无 lastEpisode 的历史不算，实际 ${resume.cards}）`);
  check(/续播/.test(resume.btn ?? ''), `主按钮文案：${resume.btn}`);

  // 书架页
  await nav('#/shelf');
  const shelf = await evaluate(`(() => ({
    cards: document.querySelectorAll('.book-card').length,
    tags: [...document.querySelectorAll('.book-card .nm .tag')].map(t => t.textContent.trim()),
    times: [...document.querySelectorAll('.book-card .au.dim')].map(t => t.textContent.trim()),
    groups: [...document.querySelectorAll('.bs-row')].map(r => r.textContent.replace(/\\s+/g,' ').trim()),
  }))()`);
  console.log('  书架:', JSON.stringify(shelf));
  check(shelf.cards === 2, `书架 2 本（影视条目不进书架，实际 ${shelf.cards}）`);
  check(shelf.tags.includes('漫'), `漫画有「漫」标记：${shelf.tags.join(',')}`);
  check(shelf.times.some((t) => /分钟前|小时前|天前|刚刚/.test(t)), `有相对时间：${shelf.times.join(' / ')}`);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/ui-foundation-shelf.png`, Buffer.from(shot.data, 'base64'));

  console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
process.exit(fail ? 1 : 0);
