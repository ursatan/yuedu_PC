/**
 * 阅读浮层「最大化」的几何验证（用户 2026-09-28）。
 *
 * 需求原文：「关闭按钮左侧增加最大化按钮，点击占满整个界面（**不是全屏**）；
 *           阅读区域**不扩张**，保持目前的正文区域宽度；底部半透明条（含进度条那个）宽度**不扩张**。」
 *
 * 因此断言三件事：
 *  ① 点最大化后**浮层铺满视口**（panel 的 left/top/right/bottom 贴住视口四边）；
 *  ② 面板变大之后，**正文宽度与最大化前逐像素一致**（这是用户最核心的要求）；
 *  ③ **底部浮动进度条宽度也一致**；再点「还原」⇒ 回到原来的面板宽度。
 *
 * 用法：APP=http://127.0.0.1:3000 node tmp/probe-reader-max.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9275;
const APP = process.env.APP ?? 'http://127.0.0.1:3000';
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
const shot = async (name) => {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/${name}.png`, Buffer.from(s.data, 'base64'));
};

/** 量一组几何：面板四边、正文宽度、浮动条宽度、视口尺寸 */
const MEASURE = `(() => {
  const panel = document.querySelector('.se-panel');
  const body = document.querySelector('.se-body');
  const content = document.querySelector('.se-mask .rd-content');
  const fb = document.querySelector('.se-mask .rd-floatbar');
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), rr: Math.round(b.right), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
  return {
    panel: r(panel), body: r(body), content: r(content), fb: r(fb),
    vw: window.innerWidth, vh: window.innerHeight,
    maxed: !!document.querySelector('.se-panel.maxed'),
    btnText: (() => { const bs = [...document.querySelectorAll('.se-mask .se-head button')]; const i = bs.findIndex((b) => /最大化|还原/.test(b.textContent)); return i < 0 ? null : { text: bs[i].textContent.trim(), idxFromEnd: bs.length - 1 - i }; })(),
  };
})()`;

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
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });

  console.log('===== 准备：进入正文视图 =====');
  let ready = false;
  for (let attempt = 0; attempt < 2 && !ready; attempt += 1) {
    await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/books` });
    let cards = 0;
    for (let i = 0; i < 600; i += 1) {
      cards = await evaluate(`document.querySelectorAll('.pcard').length`).catch(() => 0);
      if (cards > 0) break;
      await sleep(100);
    }
    if (!cards) continue;
    await evaluate(`(() => { const c = document.querySelector('.pcard'); if (c) (c.querySelector('.poster-wrap') || c).click(); return 1; })()`);
    for (let i = 0; i < 600; i += 1) {
      const n = await evaluate(`document.querySelectorAll('.se-mask .rd-ch').length`).catch(() => 0);
      if (n > 0) break;
      await sleep(100);
    }
    await evaluate(`document.querySelectorAll('.se-mask .rd-ch')[0]?.click()`);
    for (let i = 0; i < 600; i += 1) {
      if (await evaluate(`!!document.querySelector('.se-mask .rd-content p')`).catch(() => false)) { ready = true; break; }
      await sleep(100);
    }
  }
  check(ready, '已进入正文视图（有 .rd-content 段落）');
  if (!ready) { console.log(`\n===== 结果：pass=${pass} fail=${fail}（站点波动）=====`); process.exit(1); }
  // 滚一点，让浮动条与工具栏都处于 sticky 状态
  await evaluate(`(() => { const b = document.querySelector('.se-mask .se-body'); b.scrollTop = 400; return 1; })()`);
  await sleep(400);

  console.log('\n===== ① 按钮位置：在「关闭」左侧 =====');
  const before = await evaluate(MEASURE);
  console.log('  最大化前:', JSON.stringify(before));
  check(!!before.btnText, `找到最大化按钮（文本「${before.btnText?.text}」）`);
  check(before.btnText?.idxFromEnd === 1, '它在头部按钮里**紧挨「关闭」的左侧**（离末尾 1 位）');
  check(before.maxed === false, '初始不是最大化状态');
  check(!!before.fb, '正文视图有底部浮动进度条（.rd-floatbar）');
  check(before.panel.w < before.vw, `最大化前面板**未**铺满视口（面板 ${before.panel.w}px < 视口 ${before.vw}px）`);

  console.log('\n===== ② 点「最大化」：铺满整个界面 =====');
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /最大化/.test(x.textContent)); b.click(); return 1; })()`);
  await sleep(500);
  const after = await evaluate(MEASURE);
  console.log('  最大化后:', JSON.stringify(after));
  check(after.maxed === true, '面板带上 `maxed` 类（状态已切换）');
  check(after.panel.l <= 1 && after.panel.t <= 1 && after.panel.rr >= after.vw - 1 && after.panel.b >= after.vh - 1,
    `面板**贴住视口四边**（${after.panel.l},${after.panel.t} → ${after.panel.rr},${after.panel.b}，视口 ${after.vw}×${after.vh}）`);
  check(after.panel.w >= after.vw - 1 && after.panel.h >= after.vh - 1, `面板尺寸 = 视口（${after.panel.w}×${after.panel.h}）`);
  check(after.btnText?.text.includes('还原'), `按钮文案变为「${after.btnText?.text}」（再点可还原）`);
  await shot('reader-maximized');

  console.log('\n===== ③ 核心：正文宽度**不扩张**、浮动条宽度**不扩张** =====');
  check(after.content.w === before.content.w,
    `正文宽度逐像素一致：${before.content.w}px → ${after.content.w}px（面板从 ${before.panel.w} 拉到 ${after.panel.w}）`);
  check(after.fb.w === before.fb.w, `底部浮动条宽度一致：${before.fb.w}px → ${after.fb.w}px`);
  check(after.fb.w < after.panel.w - 40, `浮动条**没有**被拉满（${after.fb.w}px < 面板 ${after.panel.w}px − 40）`);
  // ★ 注意：正文在面板里**本来就不居中**（右侧有 15px 滚动条占位）⇒ 断言「位置与最大化前一致」才是对的
  check(Math.abs(after.content.l - before.content.l) <= 1 && Math.abs(after.content.rr - before.content.rr) <= 1,
    `正文水平位置与最大化前一致（左 ${before.content.l}→${after.content.l}，右 ${before.content.rr}→${after.content.rr}）`);
  check(after.content.l > after.panel.l + 100, `正文左侧留出了留白（${after.content.l - after.panel.l}px）—— 不是贴边铺开`);
  // 滚动容器（.se-body）居中于视口 ⇒ 内容整体在正中
  check(Math.abs((after.body.l + after.body.rr) / 2 - (after.panel.l + after.panel.rr) / 2) <= 2,
    `滚动容器居中于面板（容器中心 ${Math.round((after.body.l + after.body.rr) / 2)} vs 面板中心 ${Math.round((after.panel.l + after.panel.rr) / 2)}）`);

  console.log('\n===== ④ 点「还原」：恢复原尺寸 =====');
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /还原/.test(x.textContent)); b.click(); return 1; })()`);
  await sleep(500);
  const restored = await evaluate(MEASURE);
  console.log('  还原后:', JSON.stringify(restored.panel), '| 正文', JSON.stringify(restored.content));
  check(restored.maxed === false, '`maxed` 类已移除');
  check(restored.panel.w === before.panel.w && restored.panel.l === before.panel.l,
    `面板恢复原宽度与位置（${before.panel.w}px@${before.panel.l} → ${restored.panel.w}px@${restored.panel.l}）`);
  check(restored.content.w === before.content.w, `正文宽度仍一致（${restored.content.w}px）`);

  console.log('\n===== ⑤ 关闭浮层后再打开 ⇒ 不残留最大化状态 =====');
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /最大化/.test(x.textContent)); b.click(); return 1; })()`);
  await sleep(400);
  check((await evaluate(`!!document.querySelector('.se-panel.maxed')`)) === true, '先切到最大化');
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /关闭/.test(x.textContent)); b.click(); return 1; })()`);
  await sleep(500);
  check((await evaluate(`!document.querySelector('.se-mask')`)) === true, '浮层已关闭');
  await evaluate(`(() => { const c = document.querySelector('.pcard'); (c.querySelector('.poster-wrap') || c).click(); return 1; })()`);
  await waitFor(`document.querySelectorAll('.se-mask .rd-ch').length > 0`, 60000);
  const reopened = await evaluate(`(() => ({ maxed: !!document.querySelector('.se-panel.maxed'),
    panelW: Math.round(document.querySelector('.se-panel').getBoundingClientRect().width) }))()`);
  check(reopened.maxed === false, `重新打开后**不是**最大化状态（面板 ${reopened.panelW}px）—— 上次的状态已复原`);

  console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
  process.exitCode = fail ? 1 : 0;
} catch (e) {
  console.error('探针异常:', e);
  process.exitCode = 2;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
