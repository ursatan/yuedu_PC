/**
 * `#885` 空库引导（公开仓库首启）真浏览器验收。
 *
 * 背景：公开树不含任何源语料 ⇒ 首次启动 `yuedu.db` 自动建好但**没有任何源**（只有内置演示源 demo）。
 * 工作区里已有一版「空库引导」改动（源管理 + 书院/影院/RSS 发现页各一段常驻说明），
 * 本探针把它当验收门禁：文案在不在、可见不可见、会不会被窄窗裁掉、老的空态文案有没有残留。
 *
 * 断言只认几何与文本，不认「看起来对」。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { writeFileSync } from 'node:fs';

const PORT = 9257; // 探针专用调试端口，别跟别的探针抢
const APP = process.env.APP ?? 'http://127.0.0.1:3415';
const OUT = 'F:/yuedu_PC/tmp/probeTmp';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const WIN = process.env.WIN ?? '1440,1000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const check = (ok, msg, extra) => {
  if (ok) pass++;
  else fail++;
  console.log(ok ? '  ✅' : '  ❌', msg, extra === undefined ? '' : `  → ${JSON.stringify(extra)}`);
};

const chrome = spawn(
  SHELL,
  [
    `--remote-debugging-port=${PORT}`,
    '--headless=old',
    '--no-sandbox',
    '--disable-gpu',
    `--window-size=${WIN}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

let ws;
let msgId = 0;
const pending = new Map();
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
const waitFor = async (expr, timeoutMs = 15000) => {
  const t0 = Date.now();
  for (;;) {
    if (await evaluate(expr)) return true;
    if (Date.now() - t0 > timeoutMs) return false;
    await sleep(150);
  }
};

async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const file = `${OUT}/${name}.png`;
  writeFileSync(file, Buffer.from(r.data, 'base64'));
  return file;
}

/** 把某页的空库引导量一遍：存在 / 可见 / 文案 / 几何 / 老文案残留 */
const MEASURE = (sel, oldText) => `(() => {
  const g = document.querySelector(${JSON.stringify(sel)});
  const vis = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom),
      display: cs.display, visibility: cs.visibility, opacity: Number(cs.opacity) }; };
  const body = document.body.innerText || '';
  return {
    exists: !!g,
    box: vis(g),
    text: g ? (g.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 300) : '',
    buttons: g ? [...g.querySelectorAll('button')].map((b) => (b.textContent || '').trim()) : [],
    oldTextShown: ${JSON.stringify(oldText)} ? body.includes(${JSON.stringify(oldText)}) : false,
    innerH: window.innerHeight,
    listBox: g ? vis(g.closest('.sm-list') || g.closest('.src-list')) : null,
  };
})()`;

async function goto(url) {
  await send('Page.navigate', { url });
  await sleep(900);
}

try {
  // ---- CDP 连接 ----
  // ⚠️ 必须连**页面**目标的 ws（`/json/list` 里的 type==='page'）：
  //   连 `/json/version` 给的是浏览器级端点，`Page.enable` / `Emulation.*` 在那个端点上不存在
  //   （第一版就这么报 `'Page.enable' wasn't found`）。
  let wsUrl = null;
  for (let i = 0; i < 80 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      wsUrl = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)?.webSocketDebuggerUrl ?? null;
    } catch {
      /* 还没起来 */
    }
    if (!wsUrl) await sleep(250);
  }
  if (!wsUrl) throw new Error('CDP 页面目标未就绪');
  ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', rej);
  });
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error)));
      else res(m.result);
    }
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: Number(WIN.split(',')[0]),
    height: Number(WIN.split(',')[1]),
    deviceScaleFactor: 1,
    mobile: false,
  });

  // ---- ① 源管理：空库引导 ----
  console.log('\n【① /source-mgr 空库引导】');
  await goto(`${APP}/?t=${Date.now()}#/source-mgr`);
  const ok = await waitFor(`!!document.querySelector('.sm-list')`);
  check(ok, '源管理页已渲染（.sm-list 存在）');
  /**
   * ⚠️ 还要等**引导本身**出现：源列表是异步拉取的，只等 `.sm-list` 会在 `st.loaded=false`
   * 的半秒里量到旧空态（第一版就这么假红：`oldTextShown:true` 且 `exists:false`，
   * 而同一页多等一会儿就正常）。
   */
  const okGuide = await waitFor(`!!document.querySelector('.sm-list .empty-guide')`, 15000);
  check(okGuide, '空库引导已渲染（等待 store 加载完成）');

  const sm = await evaluate(MEASURE('.sm-list .empty-guide', '没有匹配的源。'));
  console.log('  量到：', JSON.stringify(sm));
  check(sm.exists, '源管理出现空库引导（.sm-list .empty-guide）');
  check(!!sm.box && sm.box.w > 300 && sm.box.h > 120, '引导块有实际尺寸（不是被压成 0 高）', sm.box);
  check(
    !!sm.box && sm.box.display !== 'none' && sm.box.visibility !== 'hidden' && sm.box.opacity > 0.9,
    '引导块可见（display/visibility/opacity 正常）',
    sm.box && { d: sm.box.display, v: sm.box.visibility, o: sm.box.opacity },
  );
  check(
    !!sm.box && sm.box.top >= 0 && sm.box.bottom <= sm.innerH + 1,
    '引导块完整落在视口内（没被裁到屏幕外）',
    sm.box && { top: sm.box.top, bottom: sm.box.bottom, innerH: sm.innerH },
  );
  check(/源库是空的/.test(sm.text), '文案说明「源库是空的」', sm.text.slice(0, 40));
  check(/yuedu\.db/.test(sm.text), '文案给出库文件位置（yuedu\.db）');
  check(/不提供任何源|不内置、也不提供任何源/.test(sm.text), '合规文案：声明不提供任何源');
  check(sm.buttons.length >= 2, '给了两个出口按钮（导入源 / 新建源）', sm.buttons);
  check(sm.buttons.some((b) => /导入源/.test(b)) && sm.buttons.some((b) => /新建源/.test(b)), '按钮文案为「导入源」「新建源」');
  check(!sm.oldTextShown, '旧空态文案「没有匹配的源。」不再出现（避免双份提示）');
  const rows = await evaluate(
    `(() => ({ rows: document.querySelectorAll('.sm-list .tbl tbody tr').length,
      hasDemo: (document.body.innerText || '').includes('演示源') }))()`,
  );
  check(rows.rows === 1 && rows.hasDemo, '列表里只有内置演示源（空库事实与界面一致）', rows);
  console.log('  截图：', await shot('r885-empty-source-mgr'));

  // ---- ② 书院发现页：空库引导 + 窄栏不被裁 ----
  console.log('\n【② /discovery/books 空库引导】');
  await goto(`${APP}/?t=${Date.now()}#/discovery/books`);
  const ok2 = await waitFor(`!!document.querySelector('.src-list')`);
  check(ok2, '书院发现页已渲染（.src-list 存在）');
  await waitFor(`!!document.querySelector('.src-list .empty-guide')`, 15000);
  const dc = await evaluate(MEASURE('.src-list .empty-guide', '没有匹配的源，去源管理导入'));
  console.log('  量到：', JSON.stringify(dc));
  check(dc.exists, '左栏出现空库引导（.src-list .empty-guide）');
  check(!!dc.box && dc.box.w > 150 && dc.box.h >= 80, '左栏窄，但引导块仍有可用尺寸（不被压扁）', dc.box);
  check(
    !!dc.box && dc.box.top >= 0 && dc.box.bottom <= dc.innerH + 1,
    '引导块完整可见（含窄窗下的 min-height 兜底）',
    dc.box && { top: dc.box.top, bottom: dc.box.bottom, innerH: dc.innerH },
  );
  check(/还没有任何源/.test(dc.text), '文案说明「还没有任何源」', dc.text.slice(0, 40));
  check(/源管理/.test(dc.text), '文案指向「源管理」');
  check(dc.buttons.some((b) => /去源管理/.test(b)), '给了「去源管理」按钮', dc.buttons);
  check(!dc.oldTextShown, '旧空态文案不再出现');
  const listH = await evaluate(`Math.round(document.querySelector('.src-list').clientHeight)`);
  check(listH >= 200, '空库时左栏列表有最小高度（≥200px），文案读得到', listH);
  console.log('  截图：', await shot('r885-empty-discover'));

  // ---- ③ 窄窗复核（960×560）：引导仍要看得见 ----
  console.log('\n【③ 窄窗 960×560 复核】');
  await send('Emulation.setDeviceMetricsOverride', { width: 960, height: 560, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  await goto(`${APP}/?t=${Date.now()}#/source-mgr`);
  await waitFor(`!!document.querySelector('.sm-list .empty-guide')`, 15000);
  /**
   * 窄窗（560 高）工具区会换行到很高 ⇒ 引导的上半部分天然落在首屏之外，
   * 这**不是缺陷**：`.sm-list` 是内部滚动盒，能滚到它就够了。
   * 所以判据是「滚进视口后完整可见」，而不是「一进页面就整块在视口内」。
   */
  await evaluate(`(() => { const g = document.querySelector('.sm-list .empty-guide');
    if (g) g.scrollIntoView({ block: 'center' }); return true; })()`);
  await sleep(300);
  const smN = await evaluate(MEASURE('.sm-list .empty-guide', ''));
  check(
    !!smN.box && smN.box.h > 100 && smN.box.top >= -1 && smN.box.bottom <= smN.innerH + 1,
    '窄窗下源管理引导可滚到、且滚到后完整可见',
    smN.box && { h: smN.box.h, top: smN.box.top, bottom: smN.box.bottom, innerH: smN.innerH },
  );
  await goto(`${APP}/?t=${Date.now()}#/discovery/books`);
  await waitFor(`!!document.querySelector('.src-list .empty-guide')`, 15000);
  await evaluate(`(() => { const g = document.querySelector('.src-list .empty-guide');
    if (g) g.scrollIntoView({ block: 'center' }); return true; })()`);
  await sleep(300);
  const dcN = await evaluate(MEASURE('.src-list .empty-guide', ''));
  check(
    !!dcN.box && dcN.box.h > 60 && dcN.box.bottom <= dcN.innerH + 1,
    '窄窗下书院左栏引导仍在视口内',
    dcN.box && { h: dcN.box.h, bottom: dcN.box.bottom, innerH: dcN.innerH },
  );
  console.log('  截图：', await shot('r885-empty-narrow'));
} catch (e) {
  console.error('\n探针异常：', e?.message ?? e);
  fail++;
} finally {
  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  chrome.kill();
  await sleep(200);
  process.exit(fail ? 1 : 0);
}
