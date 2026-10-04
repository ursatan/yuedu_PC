/**
 * ⚠️⚠️ **本探针已失效，不要再跑**（2026-10-04 标注）—— 保留它只为「当时验收了什么」留档。
 *
 * 已被后续改动覆盖的断言（至少这些，未逐条排查）：
 *  - B3/B4 用 `.rd-dlg-replace` + `[data-rr-quick-pattern]` —— 那是**简化弹窗**，
 *    `#260` 已把它换成三处共用的 `ReplaceRuleDialog`（钩子是 `[data-rr-dlg]` / `[data-rr-dlg-pattern]`）。
 *  - C2 断言净化面板有「反选」—— `#253` 已把批量条改成常驻一条 + 【全选】三态复选框。
 *  - B2 在选区菜单一级里找「替换」—— `#255` 已把它收进「更多」二级下拉。
 *  - C 段用 `[data-rr-e-pattern]` / `[data-rr-save]` 建规则 —— 同上，`#260` 换成对话框；
 *    且 C4 断言的 `.rr-sw-track`（启用滑块）已改成复选框 `[data-rr-toggle]`。
 *
 * ⇒ 现役替代：`probe-253-254.mjs`（净化设置页 / 本书级开关 / 起效替换 / 选区菜单一级二级）、
 *    `probe-144-replace-rules.mjs`（净化规则 CRUD + 阅读时生效，2026-10-04 已按对话框修好）、
 *    `probe-257-js-replace.mjs`（`@js:` 替换）。
 *
 * 端到端探针：用户 2026-09-30/10-01 Add 的四组修正
 * ① 书架/影视封面卡片：有真实封面时不在卡片下方重复书名/作者
 * ② 阅读界面选区菜单新增「替换」入口；点已有划线弹出样式菜单（不再直接删除）
 * ③ 设置→净化：拷贝/粘贴规则、双击编辑、每行启用滑块、全选/反选与批量操作
 * ④ 阅读样式浮层：翻页动画、文字/背景预设、共用布局入口
 *
 * 跑法：
 *   PORT=3427 YUEDU_DATA_DIR=tmp/e2e-ui4 YUEDU_BOOK_DIR=tmp/e2e-ui4-src YUEDU_CMS_DIR=tmp/e2e-ui4-cms \
 *     node apps/desktop/server-bundle.mjs &
 *   APP=http://127.0.0.1:3427 node scripts/probe-ui-fixes4-20261001.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? '9281');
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
  // 加入书架（为了让「本书样式」可用）
  await evaluate(`(() => { const c=document.querySelectorAll('.item-card')[0]; const b=[...c.querySelectorAll('.foot button')].find(x=>/详情/.test(x.textContent)); (b || c.querySelector('.title')).click(); })()`);
  await sleep(1200);
  await evaluate(`(() => { const b=[...document.querySelectorAll('.se-head button')].find(x=>/加入书架/.test(x.textContent)); if(b) b.click(); })()`);
  await sleep(600);
  await evaluate(`(() => { const b=[...document.querySelectorAll('.gd-btn, .btn')].find(x=>/确定|确认/.test(x.textContent)); if(b) b.click(); })()`);
  await sleep(600);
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

  console.log('===== A. 阅读样式浮层：翻页动画 / 预设 / 共用布局 =====');
  const opened = await openDemoChapter();
  if (!opened) { finish(); return; }

  await evaluate(`(() => { const btns=[...document.querySelectorAll('.rd-toolbar button')]; const b=btns.find(x=>/样式/.test(x.textContent)); if(b) b.click(); })()`);
  await sleep(700);
  const a1 = await evaluate(`(() => {
    const cats = [...document.querySelectorAll('.rd-dlg-style .rsp-cat')].map(x=>x.textContent.trim());
    const share = document.querySelector('.rd-dlg-style .rsp-share input');
    return { cats, hasShare: !!share };
  })()`);
  check(a1.cats.includes('动画'), 'A1 样式浮层存在「动画」分类入口');
  check(a1.cats.includes('预设'), 'A2 样式浮层存在「预设」分类入口');
  check(a1.hasShare, 'A3 样式浮层存在「共用布局」开关');

  // 切到动画，选「覆盖」
  await evaluate(`(() => { const b=[...document.querySelectorAll('.rd-dlg-style .rsp-cat')].find(x=>x.textContent.includes('动画')); if(b) b.click(); })()`);
  await sleep(400);
  const a2 = await evaluate(`(() => {
    const btns = [...document.querySelectorAll('.rd-dlg-style .rsp-btn')].map(x=>x.textContent.trim());
    return { btns };
  })()`);
  check(a2.btns.includes('覆盖') && a2.btns.includes('滚动'), 'A4 动画分类提供 5 档翻页动画按钮');
  await evaluate(`(() => { const b=[...document.querySelectorAll('.rd-dlg-style .rsp-btn')].find(x=>x.textContent.includes('覆盖')); if(b) b.click(); })()`);
  await sleep(900);
  const a3 = await evaluate(`(() => ({
    open: !!document.querySelector('.rd-dlg-style'),
    on: [...document.querySelectorAll('.rsp-btn')].some(x => x.className.includes('on') && x.textContent.includes('覆盖')),
  }))()`);
  check(a3 && a3.open === true && a3.on === true, 'A5 选择「覆盖」后按钮呈选中态');

  // 切到预设，点第一个预设
  await evaluate(`(() => { const b=[...document.querySelectorAll('.rd-dlg-style .rsp-cat')].find(x=>x.textContent.includes('预设')); if(b) b.click(); })()`);
  await sleep(1200);
  const a4dbg = await evaluate(`(() => ({
    cats: [...document.querySelectorAll('.rsp-cat')].map(x=>x.textContent.trim() + (x.className.includes('on') ? '*' : '')),
    presets: document.querySelectorAll('.rsp-preset').length,
    open: !!document.querySelector('.rd-dlg-style'),
  }))()`);
  check(a4dbg && a4dbg.open && a4dbg.presets >= 6, 'A6 预设分类提供 ≥6 套文字/背景预设');
  await evaluate(`(() => { document.querySelector('.rd-dlg-style .rsp-preset').click(); })()`);
  await sleep(400);
  const a5 = await evaluate(`(() => {
    const c = document.querySelector('.rd-content');
    return c ? c.className : '';
  })()`);
  check(a5.includes('rd-anim-cover'), 'A7 选择「覆盖」后正文带 rd-anim-cover 动画类');

  await evaluate(`(() => { const b=document.querySelector('.rd-dlg-style .rd-dlg-head button'); if(b) b.click(); })()`);
  await sleep(300);

  console.log('\n===== B. 选区菜单新增「替换」入口 =====');
  // 用 JS 在正文里造一个选区，再触发 mouseup 让菜单弹出
  await evaluate(`(() => {
    const ps = [...document.querySelectorAll('.rd-content p[data-p]')];
    const p = ps.sort((a,b)=>b.textContent.length-a.textContent.length)[0] ?? document.querySelector('.rd-content p');
    if (!p) return;
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  })()`);
  await sleep(200);
  await evaluate(`(() => {
    const p = [...document.querySelectorAll('.rd-content p[data-p]')].sort((a,b)=>b.textContent.length-a.textContent.length)[0] ?? document.querySelector('.rd-content p');
    const ev = new MouseEvent('mouseup', { bubbles: true, clientX: 300, clientY: 300 });
    p?.dispatchEvent(ev);
  })()`);
  await sleep(600);
  const b1 = await evaluate(`(() => {
    const btns = [...document.querySelectorAll('.rd-selmenu button')].map(x=>x.textContent.trim());
    return { btns, open: !!document.querySelector('.rd-selmenu') };
  })()`);
  check(b1.open, 'B1 选区菜单弹出');
  check(b1.btns.includes('替换'), 'B2 选区菜单包含「替换」按钮');

  // 点「替换」→ 弹新建规则对话框
  await evaluate(`(() => { const b=[...document.querySelectorAll('.rd-selmenu button')].find(x=>x.textContent.includes('替换')); if(b) b.click(); })()`);
  await sleep(600);
  const b2 = await evaluate(`(() => {
    const dlg = document.querySelector('.rd-dlg-replace');
    const pat = dlg?.querySelector('[data-rr-quick-pattern]');
    return { open: !!dlg, pattern: pat?.value ?? '' };
  })()`);
  check(b2.open, 'B3 点「替换」弹出新建规则对话框');
  check(b2.pattern.length > 0, 'B4 对话框的「查找内容」已预填选中文字');
  await evaluate(`(() => { const b=[...document.querySelectorAll('.rd-dlg-replace button')].find(x=>/取消/.test(x.textContent)); if(b) b.click(); })()`);
  await sleep(300);

  console.log('\n===== C. 设置→净化：拷贝/粘贴/批量/滑块/双击 =====');
  await nav('#/settings');
  await sleep(700);
  await evaluate(`(() => { const it=[...document.querySelectorAll('.settings-nav-item')].find(x=>x.textContent.trim()==='净化'); if(it) it.click(); })()`);
  await sleep(600);
  const c1 = await evaluate(`(() => {
    const btns = [...document.querySelectorAll('.rr-batch button')].map(x=>x.textContent.trim());
    const head = [...document.querySelectorAll('.rr-actions button')].map(x=>x.textContent.trim());
    return { btns, head };
  })()`);
  check(c1.head.includes('拷贝') && c1.head.includes('粘贴'), 'C1 净化面板有「拷贝 / 粘贴」按钮');
  check(c1.btns.includes('全选') && c1.btns.includes('反选'), 'C2 净化面板有「全选 / 反选」');

  // 新建一条规则（用界面按钮），再验证滑块与双击
  await evaluate(`(() => { const b=document.querySelector('[data-rr-new]'); if(b) b.click(); })()`);
  await sleep(500);
  await evaluate(`(() => {
    const p=document.querySelector('[data-rr-e-pattern]');
    if(p){ p.value='测试广告'; p.dispatchEvent(new Event('input',{bubbles:true})); }
    const r=document.querySelector('[data-rr-e-replacement]');
    if(r){ r.value=''; r.dispatchEvent(new Event('input',{bubbles:true})); }
  })()`);
  await sleep(300);
  await evaluate(`(() => { const b=document.querySelector('[data-rr-save]'); if(b) b.click(); })()`);
  await sleep(600);
  const c2 = await evaluate(`(() => {
    const rows = document.querySelectorAll('[data-rr-row]');
    const first = rows[0];
    return {
      count: rows.length,
      hasSlider: !!first?.querySelector('.rr-sw-track'),
      hasEdit: !!first?.querySelector('[data-rr-edit]'),
    };
  })()`);
  check(c2.count > 0, 'C3 新建后列表出现规则');
  check(c2.hasSlider, 'C4 每条规则有启用/禁用滑块');
  check(c2.hasEdit, 'C5 每条规则仍有「编辑」按钮');

  // 双击进入编辑
  await evaluate(`(() => {
    const row = document.querySelector('[data-rr-row]');
    const ev = new MouseEvent('dblclick', { bubbles: true });
    row?.dispatchEvent(ev);
  })()`);
  await sleep(500);
  const c3 = await evaluate(`(() => !!document.querySelector('[data-rr-editor]'))`);
  check(c3, 'C6 双击规则行进入编辑区');
  await evaluate(`(() => { const b=document.querySelector('[data-rr-cancel]'); if(b) b.click(); })()`);
  await sleep(300);

  // 全选 → 批量禁用
  await evaluate(`(() => { const b=[...document.querySelectorAll('.rr-batch button')].find(x=>x.textContent.includes('全选')); if(b) b.click(); })()`);
  await sleep(400);
  const c4 = await evaluate(`(() => {
    const batch = [...document.querySelectorAll('.rr-batch button')].map(x=>x.textContent.trim());
    const info = document.querySelector('.rr-batch-info')?.textContent ?? '';
    return { batch, info };
  })()`);
  check(c4.batch.includes('启用所选') && c4.batch.includes('禁用所选'), 'C7 选中后出现批量启用/禁用按钮');
  check(c4.batch.includes('置顶所选') && c4.batch.includes('置底所选'), 'C8 选中后出现置顶/置底按钮');
  check(c4.batch.includes('导出所选'), 'C9 选中后出现导出所选按钮');
  check(/已选\s*\d+\s*条/.test(c4.info), 'C10 批量条显示已选数量');
  await evaluate(`(() => { const b=[...document.querySelectorAll('.rr-batch button')].find(x=>x.textContent.includes('禁用所选')); if(b) b.click(); })()`);
  await sleep(500);
  const c5 = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-rr-row]')];
    return rows.map(r => r.getAttribute('data-rr-on'));
  })()`);
  check(c5.length > 0 && c5.every((v) => v === '0'), 'C11 批量禁用后所有规则均为停用态（防空转）');

  finish();
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(async () => {
  try { await send('Browser.close'); } catch { /* ignore */ }
  chrome.kill();
});
