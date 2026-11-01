// #701 源管理「更多操作」菜单：靠底行不再溢出 / 不再撑高列表
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const PORT = 9322;
const APP = process.env.APP ?? 'http://127.0.0.1:3415';
const SHELL = path.join(homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 窗口尺寸可用 `WIN=1200,520` 覆盖：矮窗口用来验「上下都放不下 ⇒ maxHeight + 菜单内部滚」
const WIN = process.env.WIN ?? '1440,900';
const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox',
  '--disable-gpu', `--window-size=${WIN}`, 'about:blank'], { stdio: 'ignore' });

let ws; let msgId = 0; const pending = new Map();
const send = (method, params = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} :: ${r.exceptionDetails.exception?.description}`);
  return r.result?.value;
};
let pass = 0, fail = 0;
const check = (ok, msg, extra) => { ok ? pass++ : fail++; console.log(ok ? '  OK  ' : '  FAIL', msg, extra === undefined ? '' : JSON.stringify(extra)); };
const waitFor = async (expr, ms = 20000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await evaluate(expr)) return true; await sleep(200); }
  return false;
};

/** 点第 idx 行的 ⋯ 按钮（返回该行的按钮矩形 + 行文本） */
const clickOps = (idx) => evaluate(`(() => {
  const rows = [...document.querySelectorAll('.sm-list .tbl tbody tr')];
  const row = rows[${idx}];
  if (!row) return null;
  const btn = row.querySelector('.src-ops .btn.mini[title="更多操作"]');
  if (!btn) return null;
  btn.click();
  return { text: (row.textContent || '').trim().slice(0, 24) };
})()`);

/** 菜单几何 + 命中测试 */
const menuGeo = () => evaluate(`(() => {
  const m = document.querySelector('.src-ops-menu');
  if (!m) return null;
  const b = m.getBoundingClientRect();
  const list = document.querySelector('.sm-list');
  const lb = list.getBoundingClientRect();
  const hit = document.elementFromPoint(Math.round(b.left + b.width / 2), Math.round(b.top + Math.min(12, b.height / 2)));
  return {
    top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right),
    h: Math.round(b.height), w: Math.round(b.width),
    winH: window.innerHeight, winW: window.innerWidth,
    pos: getComputedStyle(m).position,
    listTop: Math.round(lb.top), listBottom: Math.round(lb.bottom),
    listScrollH: list.scrollHeight, listClientH: list.clientHeight,
    inViewport: b.top >= 0 && b.bottom <= window.innerHeight && b.left >= 0 && b.right <= window.innerWidth,
    insideList: b.top >= lb.top - 1 && b.bottom <= lb.bottom + 1,
    hitIsMenu: !!(hit && hit.closest('.src-ops-menu')),
    hitTag: hit?.tagName ?? null,
    items: m.querySelectorAll('.src-ops-mi').length,
  };
})()`);
const closeMenu = () => evaluate(`(() => { document.body.click(); return true; })()`);

async function main() {
  for (let i = 0; i < 40; i++) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(200); }
  }
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id).res(m.result); pending.delete(m.id); }
  };
  await new Promise((r) => (ws.onopen = r));
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: `${APP}/#/source-mgr` });
  check(await waitFor(`!!document.querySelector('.sm-root .sm-list .tbl tbody tr')`), '源管理页已渲染');
  await sleep(600);

  // ---------- ① 顶部行：往下弹（常规路径不退化） ----------
  const topRow = await clickOps(1);
  await sleep(150);
  const g1 = await menuGeo();
  console.log('  首行菜单 =', JSON.stringify(g1));
  check(!!g1, '首行 ⋯ 点开有菜单', topRow);
  check(g1.pos === 'fixed', '菜单是 position:fixed（不受滚动盒裁剪/撑高）', g1.pos);
  check(g1.inViewport, '首行菜单完整在视口内', g1);
  const btnTopRect = await evaluate(`(() => {
    const b = document.querySelector('[data-ops-btn]');
    return null;
  })()`);
  check(g1.hitIsMenu, '菜单区域命中菜单本身（没被别的层盖住）', [g1.hitTag]);
  await closeMenu();
  await sleep(120);

  // ---------- ② 最后一行：必须不溢出视口 ----------
  await evaluate(`(() => { const l = document.querySelector('.sm-list'); l.scrollTop = l.scrollHeight; return l.scrollTop; })()`);
  await sleep(300);
  const rowCount = await evaluate(`document.querySelectorAll('.sm-list .tbl tbody tr').length`);
  const lastIdx = rowCount - 1;
  const lastInfo = await clickOps(lastIdx);
  await sleep(180);
  const g2 = await menuGeo();
  console.log('  末行菜单 =', JSON.stringify(g2));
  check(!!g2, '最后一行 ⋯ 能点开', lastInfo);
  check(g2.inViewport, '最后一行菜单**不超出视口**（用户报的「被遮挡」）', [g2.bottom, g2.winH]);
  check(g2.insideList, '最后一行菜单不超出列表卡片', [g2.bottom, g2.listBottom]);
  check(g2.hitIsMenu, '末行菜单区域命中菜单本身', g2.hitTag);
  // 末行空间不够 ⇒ 应该往上翻（菜单底部不超过按钮顶部）
  const lastBtn = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.sm-list .tbl tbody tr')];
    const btn = rows[rows.length - 1].querySelector('.src-ops .btn.mini[title="更多操作"]');
    const b = btn.getBoundingClientRect();
    return { top: Math.round(b.top), bottom: Math.round(b.bottom) };
  })()`);
  check(g2.bottom <= lastBtn.top + 1, '末行菜单向上翻（底部不压过按钮）', [g2.bottom, lastBtn.top]);

  // ---------- ③ 不再撑高列表 ----------
  const shOpen = g2.listScrollH;
  await closeMenu();
  await sleep(200);
  const shClosed = await evaluate(`document.querySelector('.sm-list').scrollHeight`);
  check(Math.abs(shOpen - shClosed) <= 2, '菜单开着/关着时列表 scrollHeight 不变（不再被撑高）', [shOpen, shClosed]);

  // ---------- ④ 中途滚动 ⇒ 菜单跟随或自动收起，绝不错位 ----------
  await evaluate(`(() => { const l = document.querySelector('.sm-list'); l.scrollTop = l.scrollHeight; return true; })()`);
  await sleep(200);
  await clickOps(rowCount - 6);
  await sleep(200);
  const g3 = await menuGeo();
  await evaluate(`(() => { const l = document.querySelector('.sm-list'); l.scrollTop -= 120; return true; })()`);
  await sleep(250);
  const g4 = await menuGeo();
  console.log('  滚动前 =', JSON.stringify(g3 && { top: g3.top, bottom: g3.bottom }), '滚动后 =', JSON.stringify(g4 && { top: g4.top, bottom: g4.bottom }));
  check(
    !g4 || g4.inViewport,
    '滚动后菜单要么跟随重定位、要么自动收起（不会挂在错位处/溢出）',
    g4 && { top: g4.top, bottom: g4.bottom, winH: g4.winH },
  );
  await closeMenu();

  // ---------- ⑤ 同按钮再点 = 收起（先滚回顶部：锚点不在可视区时菜单会自动收起，那是另一条断言） ----------
  await evaluate(`(() => { document.querySelector('.sm-list').scrollTop = 0; return true; })()`);
  await sleep(250);
  await clickOps(2);
  await sleep(150);
  const opened = await evaluate(`!!document.querySelector('.src-ops-menu')`);
  await clickOps(2);
  await sleep(150);
  const closed = await evaluate(`!!document.querySelector('.src-ops-menu')`);
  check(opened && !closed, '同一行再点一次 ⇒ 收起', { opened, closed });

  /*
   * 补充：点一个**已经滚出列表可视区**的行 ⇒ 菜单立刻收起，而不是「凭空」挂在一个
   * 看不见的按钮旁边（fixed 菜单不会被滚动盒裁掉，不主动收就会飘在屏幕中间）。
   */
  await evaluate(`(() => { document.querySelector('.sm-list').scrollTop = document.querySelector('.sm-list').scrollHeight; return true; })()`);
  await sleep(250);
  await clickOps(1);
  await sleep(250);
  const ghost = await evaluate(`!!document.querySelector('.src-ops-menu')`);
  check(!ghost, '点可视区外的行 ⇒ 菜单不残留（自动收起）', ghost);

  // ---------- 截图（末行菜单） ----------
  await evaluate(`(() => { const l = document.querySelector('.sm-list'); l.scrollTop = l.scrollHeight; return true; })()`);
  await sleep(200);
  await clickOps(lastIdx);
  await sleep(250);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('tmp/r701-ops-menu.png', Buffer.from(shot.data, 'base64'));
  console.log('  截图 => tmp/r701-ops-menu.png');

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); }).finally(() => { try { chrome.kill(); } catch { /* ignore */ } });
