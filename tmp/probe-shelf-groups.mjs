/**
 * 书架分组（用户实测 ① 四项）端到端验证（CDP）。
 *
 * 覆盖：
 *   ①-1 分组管理浮层：新建 / 分组排序（↑↓）/ 编辑（名称 + 组内排序 + 显示隐藏滑块）/ 删除
 *   ①-2 左栏列表：全部分组 / 未分组 / 各分组 / ＋新建分组（→ 同一个新建对话框）
 *   ①-3 「加入书架」对话框：现有分组下拉 + 就地新建（建完自动选中）+ 取消/确认/关闭
 *   ＋  组内排序真的生效（书名 vs 最近阅读）、改分组入口（书卡「⇄ 分组」）
 *
 * 用法：APP=http://127.0.0.1:3401 node tmp/probe-shelf-groups.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9237;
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
  '--window-size=1440,1000', 'about:blank',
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
const nav = async (hash, ms = 5000) => { await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` }); await sleep(ms); };
/** 按文本点按钮（限定在选择器范围内，避免点到同名元素） */
const clickByText = (scope, re, tag = 'button') => evaluate(`(() => {
  const root = ${scope ? `document.querySelector(${JSON.stringify(scope)})` : 'document'};
  if (!root) return 'no-scope';
  const el = [...root.querySelectorAll(${JSON.stringify(tag)})].find(b => ${re}.test(b.textContent || ''));
  if (!el) return 'no-btn';
  el.click();
  return 'ok:' + el.textContent.trim().slice(0, 20);
})()`);
const cards = () => evaluate(`[...document.querySelectorAll('.book-card .nm')].map(n => n.textContent.replace('×','').trim())`);
const groupRows = () => evaluate(`[...document.querySelectorAll('.bs-row')].map(r => r.textContent.replace(/\\s+/g,' ').trim())`);
const storedGroups = () => evaluate(`JSON.parse(localStorage.getItem('yuedu-shelf-groups') || '[]')`);
const storedBooks = () => evaluate(`JSON.parse(localStorage.getItem('yuedu-bookshelf') || '[]')`);
/** 切到某个分组（左栏行按名字点） */
const pickGroupRow = (name) => evaluate(`(() => {
  const r = [...document.querySelectorAll('.bs-row')].find(x => (x.textContent || '').includes(${JSON.stringify(name)}));
  if (!r) return 'no-row';
  r.click();
  return 'ok';
})()`);
/** 点某本书卡上的按钮（按书名定位卡片，避免依赖排序下标） */
const cardAction = (title, re) => evaluate(`(() => {
  const card = [...document.querySelectorAll('.book-card')].find(c => (c.querySelector('.nm')?.textContent || '').includes(${JSON.stringify(title)}));
  if (!card) return 'no-card';
  const b = [...card.querySelectorAll('.cover-btn')].find(x => ${re}.test(x.textContent || ''));
  if (!b) return 'no-btn';
  b.click();
  return 'ok';
})()`);
/** 在打开的对话框里选一个分组并确定 */
const dialogPickGroup = (index, confirmRe) => evaluate(`(() => {
  const sel = document.querySelector('.ats-panel select');
  if (!sel) return 'no-select';
  sel.value = sel.options[${index}].value;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return 'ok';
})()`).then(async (r) => { await sleep(150); await clickByText('.ats-panel', confirmRe); return r; });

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

  // ---- 准备：4 本书（时间/书名/作者各不相同）+ 清空分组 ----
  await nav('#/', 3500);
  await evaluate(`(() => {
    const now = Date.now();
    const mk = (t, a, dt, idx, total, kind) => ({
      key: 'src\\u0000' + t, sourceId: 'src', payload: { bookUrl: 'b/' + t }, title: t, author: a,
      kind: kind ?? 'book', updatedAt: now - dt, lastChapter: { title: '第' + (idx + 1) + '章', payload: { chapterUrl: 'c/' + t } },
      lastIdx: idx, totalChapterNum: total,
    });
    localStorage.setItem('yuedu-bookshelf', JSON.stringify([
      mk('阿Q正传', '鲁迅', 5000, 4, 10),
      mk('百年孤独', '马尔克斯', 1000, 1, 10),
      mk('C语言程序设计', '张三', 3000, 2, 4, 'image'),
      mk('D史', '李四', 7000, 0, 8),
    ]));
    localStorage.removeItem('yuedu-shelf-groups');
    localStorage.removeItem('yuedu-shelf-active-group');
    localStorage.removeItem('yuedu-bookshelf-sort');
    return 1;
  })()`);

  // ================= ①-2 底部「＋ 新建分组」 =================
  console.log('\n===== ①-2 左栏底部新建分组 =====');
  await nav('#/shelf', 5000);
  const rows0 = await groupRows();
  console.log('  左栏初始:', JSON.stringify(rows0));
  check(rows0.length === 2 && /全部分组/.test(rows0[0]) && /未分组/.test(rows0[1]), `含「全部分组 / 未分组」：${rows0.join(' | ')}`);
  check(rows0[0].includes('4'), `全部分组计数 = 4（实际 ${rows0[0]}）`);
  const hasNewBtn = await evaluate(`!!document.querySelector('.bs-new')`);
  check(hasNewBtn, '底部有「＋ 新建分组」按钮');

  await evaluate(`document.querySelector('.bs-new').click()`);
  await sleep(400);
  check(await evaluate(`!!document.querySelector('.ged-panel')`), '弹出「新建分组」对话框（GroupEditDialog）');
  // 名称 + 排序下拉
  await evaluate(`(() => {
    const p = document.querySelector('.ged-panel');
    const input = p.querySelector('input.ged-input');
    input.value = '在看';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const sel = p.querySelector('select.ged-input');
    sel.value = '2';  // 书名（Legado bookSort=2）
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return 1;
  })()`);
  await sleep(200);
  await clickByText('.ged-panel', '/确定/');
  await sleep(600);
  const g1 = await storedGroups();
  console.log('  新建后 groups =', JSON.stringify(g1));
  check(g1.length === 1 && g1[0].groupName === '在看' && g1[0].bookSort === 2, `分组已落盘（名称「在看」、bookSort=2）：${JSON.stringify(g1[0]?.groupName)}`);
  check(g1[0]?.groupId === 1, `groupId = 1（Legado getUnusedId：最低未占用位）实际 ${g1[0]?.groupId}`);
  check(!(await evaluate(`!!document.querySelector('.ged-panel')`)), '确定后对话框关闭');
  const rows1 = await groupRows();
  check(rows1.some((r) => /在看/.test(r)), `左栏出现新分组：${rows1.join(' | ')}`);
  const activeAfterCreate = await evaluate(`localStorage.getItem('yuedu-shelf-active-group')`);
  check(activeAfterCreate === '1', `新建后自动切到该分组（active=${activeAfterCreate}）`);

  // ================= 改分组（书卡「⇄ 分组」）→ 组内排序生效 =================
  console.log('\n===== 书卡「⇄ 分组」+ 组内排序（书名）=====');
  await pickGroupRow('全部分组');
  await sleep(500);
  // 全部分组（全局排序=最近阅读）应为：百年孤独 → C语言 → 阿Q正传 → D史
  const allOrder = await cards();
  console.log('  全部分组顺序（最近阅读）:', JSON.stringify(allOrder));
  check(allOrder[0] === '百年孤独' && /C语言程序设计/.test(allOrder[1] ?? ''), `全局排序（最近阅读）生效：${allOrder.join(' → ')}`);

  const regroup = await cardAction('百年孤独', '/分组/');
  await sleep(400);
  check(regroup === 'ok', '书卡上有「⇄ 分组」入口');
  check(await evaluate(`!!document.querySelector('.ats-panel')`), '打开「修改分组」对话框（与加入书架同一个）');
  const opts = await evaluate(`[...document.querySelectorAll('.ats-panel select option')].map(o => o.textContent.trim())`);
  console.log('  分组下拉:', JSON.stringify(opts));
  check(opts.length === 2 && /未分组/.test(opts[0]) && /在看/.test(opts[1]), `下拉含「未分组 + 各分组」：${opts.join(' | ')}`);
  await dialogPickGroup(1, '/确定/');
  await sleep(600);
  const b0 = await storedBooks();
  const grouped = b0.filter((b) => b.group === 1).map((b) => b.title);
  console.log('  已放进「在看」的书:', JSON.stringify(grouped));
  check(grouped.length === 1 && grouped[0] === '百年孤独', `位掩码写入正确（group=1）：${JSON.stringify(grouped)}`);

  // 第二本：阿Q正传（书名排序时它应排在 百年孤独 之前 —— 验证组内排序真的按 group.bookSort）
  const r2 = await cardAction('阿Q正传', '/分组/');
  await sleep(400);
  await dialogPickGroup(1, '/确定/');
  await sleep(600);
  await pickGroupRow('在看');
  await sleep(600);
  const rowsSortByName = await cards();
  console.log('  「在看」组（组内排序=书名）:', JSON.stringify(rowsSortByName));
  check(rowsSortByName.length === 2, `组内 2 本（实际 ${rowsSortByName.length}）`);
  check(/阿Q正传/.test(rowsSortByName[0] ?? ''), `按书名排序：阿Q正传(ā) 在 百年孤独(bǎi) 前 —— ${JSON.stringify(rowsSortByName)}`);
  const ungroupedRow = await evaluate(`(() => {
    const r = [...document.querySelectorAll('.bs-row')].find(x => /未分组/.test(x.textContent));
    return r ? r.textContent.replace(/\\s+/g,' ').trim() : null;
  })()`);
  check(/未分组2/.test(ungroupedRow ?? ''), `未分组计数正确（4 本里 2 本已归组）：${ungroupedRow}`);

  // ================= ①-1 分组管理浮层 =================
  console.log('\n===== ①-1 分组管理浮层 =====');
  await evaluate(`document.querySelector('.bs-manage').click()`);
  await sleep(500);
  check(await evaluate(`!!document.querySelector('.sgm-panel')`), '打开分组管理浮层');
  // 新建第二个分组
  await clickByText('.sgm-panel', '/＋ 新建分组/');
  await sleep(400);
  await evaluate(`(() => {
    const p = document.querySelector('.ged-panel');
    const input = p.querySelector('input.ged-input');
    input.value = '网文'; input.dispatchEvent(new Event('input', { bubbles: true }));
    return 1;
  })()`);
  await sleep(150);
  await clickByText('.ged-panel', '/确定/');
  await sleep(500);
  let mgrRows = await evaluate(`[...document.querySelectorAll('.sgm-row .sgm-name')].map(n => n.textContent.replace(/\\s+/g,' ').trim())`);
  console.log('  管理页分组:', JSON.stringify(mgrRows));
  check(mgrRows.length === 2, `管理页 2 个分组：${mgrRows.join(' | ')}`);

  // 分组排序（↑↓）
  const before = (await storedGroups()).map((g) => `${g.groupName}#${g.groupId}@${g.order}`);
  await evaluate(`document.querySelectorAll('.sgm-row')[1].querySelectorAll('.sgm-arrow')[0].click()`); // 第二行「上移」
  await sleep(500);
  const after = (await storedGroups()).map((g) => `${g.groupName}#${g.groupId}@${g.order}`);
  mgrRows = await evaluate(`[...document.querySelectorAll('.sgm-row .sgm-name')].map(n => n.textContent.replace(/\\s+/g,' ').trim())`);
  console.log('  排序前:', JSON.stringify(before), '→ 排序后:', JSON.stringify(after));
  check(/网文/.test(mgrRows[0] ?? ''), `↑ 生效（网文排到第一）：${mgrRows.join(' | ')}`);

  // 编辑：名称 + 排序 + 显示/隐藏滑块
  await clickByText('.sgm-row', '/编辑/');
  await sleep(400);
  check(await evaluate(`!!document.querySelector('.ged-panel .ged-slider')`), '编辑对话框里有「显示/隐藏」滑块');
  await evaluate(`(() => {
    const p = document.querySelector('.ged-panel');
    const input = p.querySelector('input.ged-input');
    input.value = '网络小说'; input.dispatchEvent(new Event('input', { bubbles: true }));
    const sel = p.querySelector('select.ged-input');
    sel.value = '1'; sel.dispatchEvent(new Event('change', { bubbles: true }));   // 更新时间
    const sl = p.querySelector('.ged-slider');
    sl.value = '0'; sl.dispatchEvent(new Event('input', { bubbles: true }));       // 隐藏
    return 1;
  })()`);
  await sleep(200);
  await clickByText('.ged-panel', '/确定/');
  await sleep(600);
  const g2 = await storedGroups();
  const edited = g2.find((g) => g.groupName === '网络小说');
  console.log('  编辑后:', JSON.stringify(edited));
  check(!!edited && edited.bookSort === 1 && edited.show === false, `名称/组内排序/隐藏都写回：${JSON.stringify(edited && { n: edited.groupName, s: edited.bookSort, show: edited.show })}`);
  check(await evaluate(`[...document.querySelectorAll('.sgm-row .sgm-name')].some(n => /已隐藏/.test(n.textContent))`), '管理页显示「已隐藏」标记');
  const leftAfterHide = await groupRows();
  check(!leftAfterHide.some((r) => /网络小说/.test(r)), `隐藏后左栏不再列出：${leftAfterHide.join(' | ')}`);
  check(leftAfterHide.some((r) => /在看/.test(r)), '其它分组仍在左栏');

  // 删除（两步确认）——先往这个（已隐藏的）分组里放一本书，才能验证「删除时清掉书上的位」
  console.log('  验证删除会清掉书上的分组位…');
  await cardAction('阿Q正传', '/分组/');
  await sleep(400);
  const selIdx = await evaluate(`(() => {
    const sel = document.querySelector('.ats-panel select');
    const i = [...sel.options].findIndex(o => /网络小说/.test(o.textContent));
    if (i < 0) return -1;
    sel.value = sel.options[i].value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return i;
  })()`);
  await sleep(150);
  await clickByText('.ats-panel', '/确定/');
  await sleep(600);
  const beforeDel = (await storedBooks()).find((b) => b.title === '阿Q正传');
  console.log('  「阿Q正传」改到隐藏分组（下拉里仍可选）：group =', beforeDel?.group, `(选项下标 ${selIdx})`);
  check(beforeDel?.group === 2, `已归入 group=2（实际 ${beforeDel?.group}）`);

  await evaluate(`(() => {
    const row = [...document.querySelectorAll('.sgm-row')].find(r => /网络小说/.test(r.textContent));
    const b = [...row.querySelectorAll('button')].find(x => /删除/.test(x.textContent));
    b.click();
    return 1;
  })()`);
  await sleep(300);
  check(await evaluate(`[...document.querySelectorAll('.sgm-panel button')].some(b => /确定删除/.test(b.textContent))`), '删除是两步确认（不弹 window.confirm）');
  await clickByText('.sgm-panel', '/确定删除/');
  await sleep(600);
  const g3 = await storedGroups();
  const booksAfterDel = await storedBooks();
  console.log('  删除后 groups =', JSON.stringify(g3.map((g) => g.groupName)), '书的 group 位 =', JSON.stringify(booksAfterDel.map((b) => [b.title, b.group])));
  check(g3.length === 1, `分组已删除（剩 ${g3.length}）`);
  check(booksAfterDel.every((b) => b.group !== 2), '书上指向被删分组的位已清掉（不留幽灵位）');
  check((booksAfterDel.find((b) => b.title === '阿Q正传')?.group ?? -1) === 0, '被删分组里的书回到「未分组」');

  await evaluate(`document.querySelector('.sgm-head .btn').click()`);
  await sleep(300);
  check(!(await evaluate(`!!document.querySelector('.sgm-panel')`)), '关闭分组管理浮层');

  // ================= ①-3 「加入书架」对话框（书院 → 详情 → 加入书架） =================
  console.log('\n===== ①-3 书院 → 加入书架对话框 =====');
  await nav('#/discovery/books', 6000);
  await evaluate(`(() => {
    const card = document.querySelector('.pcard');
    if (!card) return 'no-card';
    (card.querySelector('.poster-wrap') || card.querySelector('.pc-title') || card).click();
    return 'ok';
  })()`);
  await sleep(7000);
  const overlayOpen = await evaluate(`!!document.querySelector('.se-mask')`);
  const addBtn = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.se-head button')].find(x => /加入书架/.test(x.textContent));
    if (!b) return null;
    b.click();
    return 'ok';
  })()`);
  console.log('  阅读浮层:', overlayOpen, '· 点「加入书架」:', addBtn);
  if (addBtn === 'ok') {
    await sleep(500);
    check(await evaluate(`!!document.querySelector('.ats-panel')`), '弹出「加入书架」对话框');
    check(await evaluate(`[...document.querySelectorAll('.ats-panel button')].some(b => /＋ 新建分组/.test(b.textContent))`), '对话框里有「＋ 新建分组」');
    check(await evaluate(`[...document.querySelectorAll('.ats-panel button')].some(b => /确认加入/.test(b.textContent)) && [...document.querySelectorAll('.ats-panel button')].some(b => /取消/.test(b.textContent))`), '有「取消 / 确认加入」按钮');
    // 就地新建 → 自动选中
    await clickByText('.ats-panel', '/＋ 新建分组/');
    await sleep(300);
    await evaluate(`(() => {
      const p = document.querySelector('.ats-panel .ats-create');
      const input = p.querySelector('input.ats-input');
      input.value = '发现页新建'; input.dispatchEvent(new Event('input', { bubbles: true }));
      return 1;
    })()`);
    await sleep(150);
    await clickByText('.ats-create', '/新建/');
    await sleep(500);
    const selVal = await evaluate(`(() => {
      const sel = document.querySelector('.ats-panel select');
      return sel.options[sel.selectedIndex]?.textContent.trim();
    })()`);
    console.log('  新建后下拉选中 =', selVal);
    check(/发现页新建/.test(selVal ?? ''), `新建后列表自动选中它（实际 ${selVal}）`);
    await clickByText('.ats-panel', '/确认加入/');
    await sleep(800);
    const finalBooks = await storedBooks();
    const added = finalBooks.find((b) => b.title && !['阿Q正传', '百年孤独', 'C语言程序设计', 'D史'].includes(b.title));
    console.log('  加入书架后:', added ? `${added.title} group=${added.group}` : '(未找到新书)');
    check(!!added && added.group === 2, `新书入架且 group=2（发现页新建的那个分组）：${JSON.stringify(added && { t: added.title, g: added.group })}`);
    check(!(await evaluate(`!!document.querySelector('.ats-panel')`)), '确认加入后对话框关闭');
  } else {
    console.log('  ⚠️ 发现页/详情未就绪（站点波动），跳过 ①-3 的链路断言（对话框本身已由「⇄ 分组」验证）');
  }

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/shelf-groups.png`, Buffer.from(shot.data, 'base64'));
  console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
process.exit(fail ? 1 : 0);
