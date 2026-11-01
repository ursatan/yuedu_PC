// #700 源管理：只有源列表滚动，顶部工具区 + 表头不动
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const PORT = 9321;
const APP = process.env.APP ?? 'http://127.0.0.1:3415';
const SHELL = path.join(homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox',
  '--disable-gpu', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });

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

/** 量一次几何：工具区 / 表头 / 首行 / 两个滚动盒 */
const GEO = `(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect();
    return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height) }; };
  const list = document.querySelector('.sm-list');
  const main = document.querySelector('.omni-content');
  const topCard = document.querySelector('.sm-root > .card');
  const th = document.querySelector('.sm-list .tbl thead th');
  const row1 = document.querySelector('.sm-list .tbl tbody tr');
  return {
    winH: window.innerHeight,
    topCard: r(topCard),
    th: r(th),
    row1: r(row1),
    list: list ? { ...r(list), st: Math.round(list.scrollTop), sh: list.scrollHeight, ch: list.clientHeight,
      overflow: getComputedStyle(list).overflowY, flexGrow: getComputedStyle(list).flexGrow } : null,
    main: main ? { st: Math.round(main.scrollTop), sh: main.scrollHeight, ch: main.clientHeight,
      overflow: getComputedStyle(main).overflowY } : null,
    thPos: th ? getComputedStyle(th).position : null,
    thBg: th ? getComputedStyle(th).backgroundColor : null,
    rowCount: document.querySelectorAll('.sm-list .tbl tbody tr').length,
  };
})()`;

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
  check(await waitFor(`!!document.querySelector('.sm-root .sm-list .tbl')`), '源管理页已渲染');
  await sleep(800);

  const before = await evaluate(GEO);
  console.log('  初始 =', JSON.stringify(before));

  // ---------- ① 结构 ----------
  check(before.list !== null, '列表卡片存在（.sm-list）');
  check(before.rowCount > 30, '源列表有足够行数（可滚动）', before.rowCount);
  check(before.list.overflow === 'auto', '列表卡片自己是滚动盒（overflow:auto）', before.list.overflow);
  check(before.list.sh > before.list.ch + 40, '列表内容确实溢出（scrollHeight > clientHeight）', [before.list.sh, before.list.ch]);
  check(before.thPos === 'sticky', '表头 position:sticky', before.thPos);
  check(before.thBg !== 'rgba(0, 0, 0, 0)', '表头有不透明底色（否则行会透出来）', before.thBg);

  // ---------- ② 滚列表 ⇒ 工具区 / 表头不动，行上移 ----------
  await evaluate(`(() => { const el = document.querySelector('.sm-list'); el.scrollTop = 900; return el.scrollTop; })()`);
  await sleep(300);
  const after = await evaluate(GEO);
  console.log('  滚动后 =', JSON.stringify(after));

  check(after.list.st >= 800, '列表内部真的滚了（scrollTop ≥ 800）', after.list.st);
  check(after.main.st === 0, '外层 .omni-content 没跟着滚（整页不滚）', after.main.st);
  check(
    Math.abs(after.topCard.top - before.topCard.top) <= 1,
    '顶部工具区原位不动',
    [before.topCard.top, after.topCard.top],
  );
  check(
    Math.abs(after.th.top - before.th.top) <= 1,
    '表头吸顶不动',
    [before.th.top, after.th.top],
  );
  check(after.row1.top < before.row1.top - 500, '数据行确实向上移动了', [before.row1.top, after.row1.top]);

  /**
   * 「行从表头底下穿过」是**期望行为**（表头不透明、盖住行），所以不能断言
   * 「首行 top ≥ 表头 bottom」—— 首行早就滚出视口上方了。
   * 真正的判据是**命中测试**：在表头带中间取一点，`elementFromPoint` 必须落到表头单元格，
   * 而不是被滚上来的行盖住。
   */
  const hit = await evaluate(`(() => {
    const th = document.querySelector('.sm-list .tbl thead th');
    const b = th.getBoundingClientRect();
    const el = document.elementFromPoint(Math.round(b.left + 120), Math.round(b.top + b.height / 2));
    return { tag: el?.tagName ?? null, inHead: !!(el && el.closest('thead')), text: (el?.textContent ?? '').trim().slice(0, 12) };
  })()`);
  check(hit.inHead, '表头带中间命中表头本身（行在其下穿过、不盖住）', hit);

  // ---------- ③ 列表贴到底部（吃掉剩余高度，不留大空白） ----------
  check(before.list.bottom <= before.winH + 1, '列表下沿不超出视口', [before.list.bottom, before.winH]);
  check(before.list.bottom >= before.winH - 80, '列表下沿贴近视口底部（剩余高度被吃掉）', [before.list.bottom, before.winH]);
  check(before.topCard.h > 40, '工具区高度正常（没被压扁）', before.topCard.h);

  // ---------- ④ 滚回顶部后几何复原 ----------
  await evaluate(`(() => { const el = document.querySelector('.sm-list'); el.scrollTop = 0; return true; })()`);
  await sleep(250);
  const back = await evaluate(GEO);
  check(Math.abs(back.row1.top - before.row1.top) <= 2, '滚回顶部 ⇒ 首行回到原位', [before.row1.top, back.row1.top]);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('tmp/r700-source-mgr.png', Buffer.from(shot.data, 'base64'));
  console.log('  截图 => tmp/r700-source-mgr.png');

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); }).finally(() => { try { chrome.kill(); } catch { /* ignore */ } });
