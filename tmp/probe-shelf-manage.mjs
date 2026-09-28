/**
 * 书架本轮三改的回归探针：
 *  1) 5-1 未读角标**显示完整数字**（2846 就写 2846，不截断成 99+）；
 *  2) 5-3 管理模式：卡片左上角复选框**点击能选中**（修复前 label+input 双 toggle 抵消）；
 *     Add 反选按钮：已选↔未选互换；
 *  3) 书架进度条：**未开始也画一条 0% 空槽**（`progress === null` 不再 v-if 掉）。
 *
 * 用法：APP=http://127.0.0.1:3000 node tmp/probe-shelf-manage.mjs
 *
 * 手法要点：
 *  · 数据不靠网络：直接往 localStorage 注入 3 条**按真实契约字段**的书架条目，
 *    分别覆盖「读到一半 / 未开始 / 已读完」三种进度态 ⇒ 断言完全可复算；
 *  · 复选框必须用 **CDP 真鼠标点击**（`Input.dispatchMouseEvent`）——`el.click()`
 *    不会走 `<label>` 的转发默认行为，**测不出**这次的 bug；
 *  · 断言只认**数字与类名**（选中数、`.pc-prog i` 宽度、角标文本），不看观感。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9268;
const APP = process.env.APP ?? 'http://127.0.0.1:3000';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

/** 三本书：**字段照 `apps/web/src/stores/reader.ts:ShelfBook`**，进度期望值可手算 */
const BOOKS = [
  { key: 'k-A', sourceId: 'src1', payload: { bookUrl: 'https://a.example/1' }, title: '甲书·读到一半', author: '作者甲', kind: 'book', lastIdx: 153, totalChapterNum: 3000, group: 0, canUpdate: true, updatedAt: Date.now() - 3600e3 },
  { key: 'k-B', sourceId: 'src1', payload: { bookUrl: 'https://a.example/2' }, title: '乙书·未开始', author: '作者乙', kind: 'book', totalChapterNum: 500, group: 0, canUpdate: true, updatedAt: Date.now() - 7200e3 },
  { key: 'k-C', sourceId: 'src1', payload: { bookUrl: 'https://a.example/3' }, title: '丙书·已读完', author: '作者丙', kind: 'book', lastIdx: 99, totalChapterNum: 100, group: 0, canUpdate: true, updatedAt: Date.now() - 10800e3 },
];

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
const send = (m, p = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
async function evaluate(e) {
  const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description).slice(0, 300));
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
/** 真鼠标点击（走浏览器默认行为，label→input 转发才会发生） */
async function mouseClickAt(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(30);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(250);
}
/** 点某张卡片上的某选择器（坐标取元素中心；先确保在视口里） */
async function clickIn(title, sel) {
  const box = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.book-card')].find((c) => c.querySelector('.nm')?.textContent.includes(${JSON.stringify(title)}));
    if (!card) return null;
    const el = card.querySelector(${JSON.stringify(sel)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  })()`);
  if (!box) return null;
  await sleep(150);
  await mouseClickAt(box.x, box.y);
  return box;
}
/** 按文本点按钮（scope 必填；★ 别拿 .bs-side 去找「管理」——那里有「⚙ 分组管理」，会误点） */
async function clickButton(re, scope = '.bs-side') {
  const box = await evaluate(`(() => {
    const b = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button')].find((x) => ${re}.test(x.textContent));
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: b.textContent.replace(/\\s+/g, ' ').trim() };
  })()`);
  if (!box) return null;
  await mouseClickAt(box.x, box.y);
  return box;
}
const clickSideButton = (re) => clickButton(re, '.bs-side');
const clickHeadButton = (re) => clickButton(re, '.bm-head');
/** 当前 UI 事实快照 */
const snap = () => evaluate(`(() => {
  const cards = [...document.querySelectorAll('.book-card')];
  const one = (c) => ({
    title: c.querySelector('.nm')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
    sel: c.classList.contains('sel'),
    mark: !!c.checked,
    check: c.querySelector('.pc-check input')?.checked ?? null,
    badge: c.querySelector('.pc-unread')?.textContent.trim() ?? null,
    badgeHot: c.querySelector('.pc-unread')?.classList.contains('hot') ?? null,
    barW: c.querySelector('.pc-prog i')?.style.width ?? null,
    barZero: c.querySelector('.pc-prog')?.classList.contains('zero') ?? null,
  });
  const allBox = document.querySelector('.bs-all input');
  return {
    n: cards.length,
    selCount: cards.filter((c) => c.classList.contains('sel')).length,
    allChecked: allBox ? allBox.checked : null,
    label: document.querySelector('.bs-all span')?.textContent.trim() ?? null,
    cards: cards.map(one),
  };
})()`);
const cardOf = (s, t) => s.cards.find((c) => c.title.includes(t)) ?? null;

try {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    }
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 960, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });

  // ============ 准备：注入书架数据（不依赖网络） ============
  console.log('===== 准备：注入 3 条书架数据 =====');
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}` });
  await waitFor(`!!document.querySelector('#app')`, 20000);
  await evaluate(`(() => {
    localStorage.setItem('yuedu-bookshelf', ${JSON.stringify(JSON.stringify(BOOKS))});
    localStorage.removeItem('yuedu-shelf-groups');
    localStorage.removeItem('yuedu-watch-history');
    return 1;
  })()`);
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/shelf` });
  check(await waitFor(`document.querySelectorAll('.book-card').length === 3`, 25000), '书架渲染 3 张卡片');
  await sleep(600);

  // ============ ① 进度条：未开始也画空槽 ============
  console.log('\n===== ① 进度条（未开始也画空槽）=====');
  let s = await snap();
  console.log('  卡片:', JSON.stringify(s.cards, null, 0));
  const A = cardOf(s, '甲书'); const B = cardOf(s, '乙书'); const C = cardOf(s, '丙书');
  // 判据照 store：round(100 * lastIdx / (total-1))
  check(A?.barW === '5%', `甲书（读到 153/3000）：进度条宽 ${A?.barW} = round(100*153/2999)`);
  check(B?.barW === '0%' && B?.barZero === true, `乙书（未开始）：**画了空槽**且宽度 0%（zero=${B?.barZero}）`);
  check(C?.barW === '100%', `丙书（读到最后一章）：进度条 100%（${C?.barW}）`);

  // ============ ② 未读角标：完整数字 ============
  console.log('\n===== ② 未读角标（完整数字）=====');
  check(A?.badge === '2846', `甲书：未读总数-已读-1 = 3000-153-1 = 2846，显示「${A?.badge}」`);
  check(A?.badge !== '99+', '甲书：**不是** 99+ 截断');
  check(B?.badge === '499', `乙书：未开始 ⇒ 未读 500-0-1 = 499，显示「${B?.badge}」`);
  check(C?.badge === null, '丙书：读完最后一章 ⇒ 未读 0，不显示角标');

  // ============ ③ 管理模式：复选框点击 / 反选 / 全选 ============
  console.log('\n===== ③ 管理模式（复选框 / 反选 / 全选）=====');
  check(await clickHeadButton('/管理/') !== null, '点右栏「⚙ 管理」进入管理模式');
  check(await waitFor(`document.querySelectorAll('.pc-check').length === 3`, 5000), '3 张卡片都出现左上角复选框（左栏出现批量面板）');
  check(await evaluate(`!!document.querySelector('.bs-batch')`), '左栏出现批量面板（全选 / 反选 / 批量按钮）');
  s = await snap();
  check(s.selCount === 0 && s.cards.every((c) => c.check === false), '初态：0 张选中');

  // —— 核心回归：真鼠标点「甲书」的复选框 ——
  const clicked = await clickIn('甲书', '.pc-check');
  check(!!clicked, `真鼠标点击甲书复选框（label ${clicked?.w}x${clicked?.h}px）`);
  s = await snap();
  check(cardOf(s, '甲书')?.check === true && cardOf(s, '甲书')?.sel === true, '点一下 ⇒ 甲书**被选中**（check=true 且卡片 sel）');
  check(s.selCount === 1 && s.allChecked === false, `左栏计数：已选 1 / 3（${s.label}）`);

  // 再点一次同一处 ⇒ 取消
  await clickIn('甲书', '.pc-check');
  s = await snap();
  check(cardOf(s, '甲书')?.check === false && s.selCount === 0, '再点一下 ⇒ 取消选中（说明不是「加了又删」的双触发，而是精确一次切换）');

  // —— Add 反选 ——
  await clickIn('乙书', '.pc-check');
  s = await snap();
  check(s.selCount === 1 && cardOf(s, '乙书')?.sel === true, '选中「乙书」1 本，准备测反选');
  check(await clickSideButton('/反选/') !== null, '点「⇄ 反选」');
  s = await snap();
  check(s.selCount === 2 && cardOf(s, '乙书')?.sel === false && cardOf(s, '甲书')?.sel === true && cardOf(s, '丙书')?.sel === true,
    `反选 ⇒ 已选 2 = {甲书, 丙书}，乙书被取消（${s.label}）`);
  check(cardOf(s, '甲书')?.check === true && cardOf(s, '乙书')?.check === false, '反选后复选框状态与卡片一致');
  await clickSideButton('/反选/');
  s = await snap();
  check(s.selCount === 1 && cardOf(s, '乙书')?.sel === true, '再反选 ⇒ 回到 1 本 = {乙书}（两次反选互为逆运算）');

  // —— 全选仍然可用（用户反馈这里本来是好的） ——
  await evaluate(`document.querySelector('.bs-all input').click()`);
  await sleep(300);
  s = await snap();
  check(s.selCount === 3 && s.allChecked === true, `点左栏「全选」⇒ 3 张全选（${s.label}）`);
  await clickSideButton('/反选/');
  s = await snap();
  check(s.selCount === 0, '全选后反选 ⇒ 0 张（全选与反选互逆，口径同为「当前分组可见书单」）');

  // 管理模式截图（选中 2 本，展示角标/进度条/复选框）
  await clickIn('甲书', '.pc-check');
  await clickIn('丙书', '.pc-check');
  await sleep(300);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/shelf-manage-select.png`, Buffer.from(shot.data, 'base64'));
  console.log(`  📷 截图：${SHOTDIR}/shelf-manage-select.png`);

  // 退出管理 ⇒ 复选框消失、卡片回到常态
  await clickHeadButton('/退出管理/');
  await sleep(400);
  s = await snap();
  check(s.n === 3 && (await evaluate(`document.querySelectorAll('.pc-check').length`)) === 0, '退出管理 ⇒ 复选框与批量面板消失，书卡恢复常态');

  // ============ ④ 根因旁证：input 上的一次点击 = click(冒泡) + change ============
  // 旧写法 `<label @click="toggle">` 包着 `<input @change="toggle">`，两种命中方式都双触发：
  //  · 点 **input 本身**：click(target=input) 冒泡到 label ⇒ label 的 click 1 次 + input 的 change 1 次；
  //  · 点 **label 留白**：浏览器再转发一次 click 给 input ⇒ label 的 click **2** 次 + change 1 次。
  // 于是 `toggle` 跑两遍 ⇒ 集合「加了又删」= 点了没反应。这里把两种情形都钉成可复核计数。
  console.log('\n===== ④ 根因旁证：一次点击里 click 与 change 都到位（旧写法为何双触发）=====');
  await evaluate(`(() => {
    const w = document.createElement('div');
    w.style.cssText = 'position:fixed;left:24px;bottom:24px;z-index:99999;background:#fff;padding:8px;border-radius:6px;';
    w.innerHTML = '<label id="lp-label" style="display:inline-block;padding:10px;background:#e5e7eb"><input id="lp-input" type="checkbox"></label>';
    document.body.appendChild(w);
    window.__lp = { label: 0, change: 0 };
    document.getElementById('lp-label').addEventListener('click', () => { window.__lp.label += 1; });
    document.getElementById('lp-input').addEventListener('change', () => { window.__lp.change += 1; });
    return 1;
  })()`);
  // (a) 点 input 本身 —— 也就是用户点「左上角复选框」时命中的那一层
  let box = await evaluate(`(() => { const r = document.getElementById('lp-input').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouseClickAt(box.x, box.y);
  const onInput = await evaluate(`window.__lp`);
  console.log('  点 input 本身:', JSON.stringify(onInput));
  check(onInput.label === 1 && onInput.change === 1,
    `点 input：click 冒泡到 label ${onInput.label} 次 + input change ${onInput.change} 次 ⇒ 两处都绑 toggle 就执行两遍`);
  // (b) 点 label 留白 —— 浏览器会再转发一次 click
  await evaluate(`window.__lp.label = 0; window.__lp.change = 0; document.getElementById('lp-input').checked = false;`);
  box = await evaluate(`(() => { const r = document.getElementById('lp-label').getBoundingClientRect(); return { x: r.left + 3, y: r.top + 3 }; })()`);
  await mouseClickAt(box.x, box.y);
  const onLabel = await evaluate(`window.__lp`);
  console.log('  点 label 留白:', JSON.stringify(onLabel));
  check(onLabel.label === 2 && onLabel.change === 1,
    `点留白：label 的 click 收到 ${onLabel.label} 次（原始+转发）+ change ${onLabel.change} 次 ⇒ 双触发更明确`);
  await evaluate(`document.getElementById('lp-label').parentElement.remove()`);

  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
  process.exitCode = fail ? 1 : 0;
} catch (e) {
  console.error('探针异常:', e);
  process.exitCode = 2;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
