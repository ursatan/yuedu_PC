/**
 * 书架分组（用户实测 ① + 2026-09-26 两处调整）端到端验证（CDP）。
 *
 * 覆盖：
 *   ①-1 分组管理浮层：新建 / 分组排序（↑↓）/ 编辑（名称 + 组内排序，**已无显示隐藏滑块**）/
 *        删除（两步确认 + 清位）/ ★新增：删除按钮右侧的**显示/隐藏滑块**
 *   ①-2 左栏列表：全部分组 / 未分组 / 各分组 / ＋新建分组（→ 同一个新建对话框）
 *   ①-3 「加入书架」对话框：现有分组下拉 + 就地新建（建完自动选中）+ 取消/确认/关闭
 *   ★调整：书卡 hover **不再有**「分组」按钮（单书改分组的入口待用户确认）
 *   ＋  组内排序真的生效（书名 vs 最近阅读 顺序不同）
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
const pickGroupRow = (name) => evaluate(`(() => {
  const r = [...document.querySelectorAll('.bs-row')].find(x => (x.textContent || '').includes(${JSON.stringify(name)}));
  if (!r) return 'no-row';
  r.click();
  return 'ok';
})()`);
/** 管理页某一行（按分组名定位） */
const mgrRow = (name) => `[...document.querySelectorAll('.sgm-row')].find(r => (r.textContent || '').includes(${JSON.stringify(name)}))`;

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

  // ---- 准备：两个分组 + 4 本书（分组位、时间、书名/作者各不相同）----
  await nav('#/', 3500);
  await evaluate(`(() => {
    const now = Date.now();
    const mk = (t, a, dt, g, kind) => ({
      key: 'src\\u0000' + t, sourceId: 'src', payload: { bookUrl: 'b/' + t }, title: t, author: a,
      kind: kind ?? 'book', updatedAt: now - dt, group: g,
      lastChapter: { title: '第1章', payload: { chapterUrl: 'c/' + t } }, lastIdx: 0, totalChapterNum: 10,
    });
    localStorage.setItem('yuedu-bookshelf', JSON.stringify([
      mk('阿Q正传', '鲁迅', 5000, 1),
      mk('百年孤独', '马尔克斯', 1000, 1),
      mk('C语言程序设计', '张三', 3000, 2, 'image'),
      mk('D史', '李四', 7000, 0),
    ]));
    localStorage.setItem('yuedu-shelf-groups', JSON.stringify([
      { groupId: 1, groupName: '在看', order: 1, show: true, bookSort: 2 },
      { groupId: 2, groupName: '网文', order: 2, show: true, bookSort: -1 },
    ]));
    localStorage.removeItem('yuedu-shelf-active-group');
    localStorage.removeItem('yuedu-bookshelf-sort');
    return 1;
  })()`);

  // ================= ①-2 左栏列表 =================
  console.log('\n===== ①-2 左栏分组列表 =====');
  await nav('#/shelf', 5000);
  const rows0 = await groupRows();
  console.log('  左栏:', JSON.stringify(rows0));
  check(rows0.length === 4, `4 行（全部分组 / 未分组 / 在看 / 网文）实际 ${rows0.length}：${rows0.join(' | ')}`);
  check(/全部分组4/.test(rows0[0]), `全部分组计数 = 4（实际 ${rows0[0]}）`);
  check(/未分组1/.test(rows0[1]), `未分组计数 = 1（实际 ${rows0[1]}）`);
  // 行文本是「图标+名称+排序提示+计数」拼在一起的（如 `▣在看书名2`），所以分开断言
  check(/在看/.test(rows0[2]) && /书名/.test(rows0[2]) && /2$/.test(rows0[2]), `分组行带计数与该组的排序方式：${rows0[2]}`);
  check(await evaluate(`!!document.querySelector('.bs-new')`), '底部有「＋ 新建分组」按钮');

  // ================= ★调整①：书卡 hover 不再有「分组」按钮 =================
  console.log('\n===== ★调整①：书卡 hover 按钮 =====');
  const coverBtns = await evaluate(`[...new Set([...document.querySelectorAll('.book-card .cover-btn')].map(b => b.textContent.trim()))]`);
  console.log('  书卡按钮:', JSON.stringify(coverBtns));
  check(!coverBtns.some((t) => /分组/.test(t)), `书卡 hover 里没有「分组」按钮：${coverBtns.join(' / ')}`);
  check(coverBtns.some((t) => /详情/.test(t)) && coverBtns.some((t) => /继续|开始/.test(t)), '原有「详情 / 继续」仍在');

  // ================= 组内排序 / 全局排序 =================
  console.log('\n===== 排序 =====');
  await pickGroupRow('在看');
  await sleep(600);
  const byName = await cards();
  console.log('  「在看」（组内排序=书名）:', JSON.stringify(byName));
  check(/阿Q正传/.test(byName[0] ?? '') && /百年孤独/.test(byName[1] ?? ''), `组内按书名：阿Q正传(ā) 在 百年孤独(bǎi) 前`);
  await pickGroupRow('全部分组');
  await sleep(600);
  const allOrder = await cards();
  console.log('  全部分组（全局=最近阅读）:', JSON.stringify(allOrder));
  check(allOrder[0] === '百年孤独' && /C语言程序设计/.test(allOrder[1] ?? ''), `全局按最近阅读：${allOrder.join(' → ')}`);

  // ================= ①-1 分组管理浮层 =================
  console.log('\n===== ①-1 分组管理浮层 =====');
  await evaluate(`document.querySelector('.bs-manage').click()`);
  await sleep(500);
  check(await evaluate(`!!document.querySelector('.sgm-panel')`), '打开分组管理浮层');

  // 编辑：只有名称 + 组内排序（**不应再有**显示/隐藏滑块）
  await evaluate(`(() => { const r = ${mgrRow('在看')}; [...r.querySelectorAll('button')].find(b => /编辑/.test(b.textContent)).click(); return 1; })()`);
  await sleep(400);
  const gedFields = await evaluate(`(() => {
    const p = document.querySelector('.ged-panel');
    return { inputs: [...p.querySelectorAll('input')].length, selects: [...p.querySelectorAll('select')].length,
             sliders: [...p.querySelectorAll('input[type=range]')].length, text: p.textContent.replace(/\\s+/g,' ').trim().slice(0, 80) };
  })()`);
  console.log('  编辑对话框:', JSON.stringify(gedFields));
  check(gedFields.sliders === 0 && !/在左栏显示/.test(gedFields.text), `编辑对话框已移除显示/隐藏滑块（${gedFields.text}）`);
  // 把组内排序改成「最近阅读」验证排序真的换了
  await evaluate(`(() => {
    const sel = document.querySelector('.ged-panel select.ged-input');
    sel.value = '0'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    return 1;
  })()`);
  await sleep(150);
  await clickByText('.ged-panel', '/确定/');
  await sleep(600);
  const gAfterEdit = (await storedGroups()).find((g) => g.groupId === 1);
  check(gAfterEdit?.bookSort === 0, `组内排序改回「最近阅读」（实际 bookSort=${gAfterEdit?.bookSort}）`);
  check(gAfterEdit?.show === true, '编辑没有把 show 改坏（仍为显示）');

  // ★调整②：删除按钮右侧的显示/隐藏滑块
  console.log('\n===== ★调整②：行内显示/隐藏滑块 =====');
  const swInfo = await evaluate(`(() => {
    const r = ${mgrRow('网文')};
    const btns = [...r.querySelectorAll('button')].map(b => b.className.split(' ')[0]);
    const sw = r.querySelector('.sgm-switch');
    return { btns, hasSwitch: !!sw, checked: sw?.getAttribute('aria-checked'), last: btns[btns.length - 1] };
  })()`);
  console.log('  行内按钮:', JSON.stringify(swInfo));
  check(swInfo.hasSwitch, '每行有滑块开关（.sgm-switch）');
  check(swInfo.last === 'sgm-switch', `滑块在**删除按钮右侧**（按钮顺序：${swInfo.btns.join(' → ')}）`);
  check(swInfo.checked === 'true', '滑块初始为「显示」');

  await evaluate(`(() => { const r = ${mgrRow('网文')}; r.querySelector('.sgm-switch').click(); return 1; })()`);
  await sleep(600);
  const afterHide = await storedGroups();
  const leftAfterHide = await groupRows();
  console.log('  隐藏后 show =', afterHide.find((g) => g.groupName === '网文')?.show, '· 左栏:', JSON.stringify(leftAfterHide));
  check(afterHide.find((g) => g.groupName === '网文')?.show === false, '点滑块后 show=false 落盘（布尔，不是字符串）');
  check(!leftAfterHide.some((r) => /网文/.test(r)), `左栏不再列出已隐藏分组：${leftAfterHide.join(' | ')}`);
  check(await evaluate(`!!(${mgrRow('网文')})`), '管理页里该行仍在（隐藏 ≠ 删除）');
  const cardsHidden = await evaluate(`(() => {
    const r = ${mgrRow('网文')};
    return !!r.querySelector('.sgm-switch') && r.querySelector('.sgm-switch').getAttribute('aria-checked') === 'false';
  })()`);
  check(cardsHidden, '滑块状态已变为「隐藏」');

  await evaluate(`(() => { const r = ${mgrRow('网文')}; r.querySelector('.sgm-switch').click(); return 1; })()`);
  await sleep(600);
  const leftAfterShow = await groupRows();
  check(leftAfterShow.some((r) => /网文/.test(r)), `再点一次恢复显示：${leftAfterShow.join(' | ')}`);

  // ↑↓ 分组排序
  const orderBefore = (await storedGroups()).map((g) => `${g.groupName}@${g.order}`);
  await evaluate(`document.querySelectorAll('.sgm-row')[1].querySelectorAll('.sgm-arrow')[0].click()`);
  await sleep(500);
  const orderAfter = (await storedGroups()).map((g) => `${g.groupName}@${g.order}`);
  const mgrNames = await evaluate(`[...document.querySelectorAll('.sgm-row .sgm-name')].map(n => n.textContent.replace(/\\s+/g,' ').trim())`);
  console.log('  ↑ 排序:', JSON.stringify(orderBefore), '→', JSON.stringify(orderAfter));
  check(/网文/.test(mgrNames[0] ?? ''), `↑ 生效（网文排到第一）：${mgrNames.join(' | ')}`);

  // 删除（两步确认）+ 清掉书上的位
  await evaluate(`(() => { const r = ${mgrRow('网文')}; [...r.querySelectorAll('button')].find(b => /^删除$/.test(b.textContent.trim())).click(); return 1; })()`);
  await sleep(300);
  check(await evaluate(`[...document.querySelectorAll('.sgm-panel button')].some(b => /确定删除/.test(b.textContent))`), '删除是两步确认（不弹 window.confirm）');
  await clickByText('.sgm-panel', '/确定删除/');
  await sleep(600);
  const gLeft = await storedGroups();
  const booksAfterDel = await storedBooks();
  console.log('  删除后 groups =', JSON.stringify(gLeft.map((g) => g.groupName)), '· 书 group 位 =', JSON.stringify(booksAfterDel.map((b) => [b.title, b.group])));
  check(gLeft.length === 1, `分组已删除（剩 ${gLeft.length}）`);
  check((booksAfterDel.find((b) => b.title === 'C语言程序设计')?.group ?? -1) === 0, '被删分组里的书回到「未分组」（清位，不留幽灵）');

  await evaluate(`document.querySelector('.sgm-head .btn').click()`);
  await sleep(300);
  check(!(await evaluate(`!!document.querySelector('.sgm-panel')`)), '关闭分组管理浮层');

  // ================= ①-2 底部新建分组 =================
  console.log('\n===== ①-2 底部「＋新建分组」 =====');
  await evaluate(`document.querySelector('.bs-new').click()`);
  await sleep(400);
  check(await evaluate(`!!document.querySelector('.ged-panel')`), '弹出「新建分组」对话框（同一个组件）');
  await evaluate(`(() => {
    const p = document.querySelector('.ged-panel');
    const i = p.querySelector('input.ged-input');
    i.value = '工具书'; i.dispatchEvent(new Event('input', { bubbles: true }));
    const s = p.querySelector('select.ged-input');
    s.value = '5'; s.dispatchEvent(new Event('change', { bubbles: true }));
    return 1;
  })()`);
  await sleep(150);
  await clickByText('.ged-panel', '/确定/');
  await sleep(600);
  const gNew = await storedGroups();
  console.log('  新建后 groups =', JSON.stringify(gNew));
  check(gNew.length === 2 && gNew.some((g) => g.groupName === '工具书' && g.bookSort === 5), '新分组落盘（名称 + 作者排序）');
  check(gNew.find((g) => g.groupName === '工具书')?.groupId === 2, `groupId 复用已释放的最低位 = 2（实际 ${gNew.find((g) => g.groupName === '工具书')?.groupId}）`);
  check((await groupRows()).some((r) => /工具书/.test(r)), '左栏出现新分组');

  // ================= ①-3 书院 → 加入书架 =================
  console.log('\n===== ①-3 书院 → 加入书架对话框 =====');
  await nav('#/discovery/books', 6000);
  await evaluate(`(() => {
    const card = document.querySelector('.pcard');
    if (!card) return 'no-card';
    (card.querySelector('.poster-wrap') || card.querySelector('.pc-title') || card).click();
    return 'ok';
  })()`);
  await sleep(7000);
  const addBtn = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.se-head button')].find(x => /加入书架/.test(x.textContent));
    if (!b) return null;
    b.click();
    return 'ok';
  })()`);
  if (addBtn === 'ok') {
    await sleep(500);
    check(await evaluate(`!!document.querySelector('.ats-panel')`), '弹出「加入书架」对话框');
    await clickByText('.ats-panel', '/＋ 新建分组/');
    await sleep(300);
    await evaluate(`(() => {
      const p = document.querySelector('.ats-panel .ats-create');
      const i = p.querySelector('input.ats-input');
      i.value = '发现页新建'; i.dispatchEvent(new Event('input', { bubbles: true }));
      return 1;
    })()`);
    await sleep(150);
    await clickByText('.ats-create', '/新建/');
    await sleep(500);
    const selLabel = await evaluate(`(() => {
      const s = document.querySelector('.ats-panel select');
      return s.options[s.selectedIndex]?.textContent.trim();
    })()`);
    check(/发现页新建/.test(selLabel ?? ''), `新建后下拉自动选中它（实际 ${selLabel}）`);
    await clickByText('.ats-panel', '/确认加入/');
    await sleep(800);
    const newly = (await storedBooks()).find((b) => !['阿Q正传', '百年孤独', 'C语言程序设计', 'D史'].includes(b.title));
    console.log('  加入书架:', newly ? `${newly.title} group=${newly.group}` : '(未找到新书)');
    check(!!newly && newly.group === 4, `新书入架且 group=4（最低未占用位）：${JSON.stringify(newly && { t: newly.title, g: newly.group })}`);
    check(!(await evaluate(`!!document.querySelector('.ats-panel')`)), '确认加入后对话框关闭');
  } else {
    console.log('  ⚠️ 发现页/详情未就绪（站点波动），跳过 ①-3 链路断言（对话框本身已在上一批验证过）');
  }

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/shelf-groups.png`, Buffer.from(shot.data, 'base64'));
  console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
process.exit(fail ? 1 : 0);
