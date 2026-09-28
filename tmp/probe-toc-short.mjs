/**
 * 调整：目录浮层在**章节很少**（1~2 章）时被撑高。
 *
 * 用法：APP=http://127.0.0.1:3405 node tmp/probe-toc-short.mjs
 *
 * 手法：不去找一个"只有 1 章的书"（难找且不可复现），而是在**真实页面上做受控实验** ——
 * 把目录里的项除了前 N 个全部 `display:none`，量剩下项的高度：
 *   · 若项被拉高到接近容器高度 ⇒ 就是 grid 容器 `align-content` 默认 stretch 把 auto 行拉高（复现）
 *   · 若项保持自然高度（~33px）⇒ 已修
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9261;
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

/** 把样式注入页面：只留前 keep 个目录项可见 */
const injectKeep = (scope, keep) => evaluate(`(() => {
  document.getElementById('probe-keep')?.remove();
  const st = document.createElement('style');
  st.id = 'probe-keep';
  st.textContent = ${JSON.stringify(scope)} + ' .rd-ch:nth-child(n+' + (${keep} + 1) + ') { display: none !important; }';
  document.head.appendChild(st);
  return 1;
})()`);
const clearKeep = () => evaluate(`(() => { document.getElementById('probe-keep')?.remove(); return 1; })()`);

const measure = (scope) => evaluate(`(() => {
  const box = document.querySelector(${JSON.stringify(scope)});
  if (!box) return null;
  const items = [...box.querySelectorAll('.rd-ch')].filter((el) => el.offsetParent !== null);
  const br = box.getBoundingClientRect();
  const first = items[0]?.getBoundingClientRect();
  return {
    containerH: Math.round(br.height),
    visible: items.length,
    itemH: first ? Math.round(first.height) : null,
    itemW: first ? Math.round(first.width) : null,
    alignContent: getComputedStyle(box).alignContent,
    rowTracks: getComputedStyle(box).gridTemplateRows,
    scrollH: Math.round(box.scrollHeight),
  };
})()`);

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
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/books` });
  await waitFor(`document.querySelectorAll('.src-row').length > 0`, 30000);
  await evaluate(`(() => {
    const r = [...document.querySelectorAll('.src-row')].find((x) => x.textContent.includes(${JSON.stringify(SRC)}));
    r?.click(); return 1;
  })()`);
  check(await waitFor(`document.querySelectorAll('.pcard').length > 0`, 120000), `发现页出卡片（${SRC}）`);
  await sleep(1500);
  await evaluate(`(() => { const c = document.querySelector('.pcard'); (c.querySelector('.poster-wrap') || c)?.click(); return 1; })()`);
  check(await waitFor(`document.querySelectorAll('.se-mask .rd-ch').length > 0`, 90000), '详情视图出现目录');
  await sleep(900);

  // ---------- ① 详情视图的目录网格 ----------
  console.log('\n===== ① 详情视图目录（受控：只留 2 项） =====');
  const d0 = await measure('.se-mask .se-body .rd-toc');
  console.log('  全量:', JSON.stringify(d0));
  await injectKeep('.se-mask .se-body .rd-toc', 2);
  await sleep(300);
  const d2 = await measure('.se-mask .se-body .rd-toc');
  console.log('  留 2 项:', JSON.stringify(d2));
  await clearKeep();
  await sleep(200);
  check(d0 !== null && d0.itemH !== null && d0.itemH >= 30, `详情目录：多章节时行高正常不被压扁（项高 ${d0?.itemH}px）`);
  check(d2 !== null && d2.itemH !== null && d2.itemH <= 60, `详情目录：留 2 项时不被拉高（项高 ${d2?.itemH}px，容器 ${d2?.containerH}px）`);

  // ---------- ② 侧滑目录浮层 ----------
  console.log('\n===== ② 侧滑目录浮层（受控：只留 2 项） =====');
  await evaluate(`document.querySelectorAll('.se-mask .rd-ch')[0]?.click()`);
  check(await waitFor(`document.querySelectorAll('.se-mask .rd-toolbar').length > 0`, 90000), '进入正文视图');
  await sleep(700);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /目录/.test(x.textContent)); b?.click(); return 1; })()`);
  check(await waitFor(`!!document.querySelector('.se-mask .rd-toc-side')`, 10000), '侧滑目录浮层打开');
  await sleep(600);
  const s0 = await measure('.se-mask .rd-toc-side');
  console.log('  全量:', JSON.stringify(s0));
  await injectKeep('.se-mask .rd-toc-side', 2);
  await sleep(300);
  const s2 = await measure('.se-mask .rd-toc-side');
  console.log('  留 2 项:', JSON.stringify(s2));
  await clearKeep();
  const clipped = await evaluate(`(() => {
    const box = document.querySelector('.se-mask .rd-toc-side');
    const items = [...box.querySelectorAll('.rd-ch')].slice(0, 5);
    return items.map((it) => ({ rectH: Math.round(it.getBoundingClientRect().height), scrollH: it.scrollHeight }));
  })()`);
  console.log('  前 5 项 rect/scroll 高:', JSON.stringify(clipped));
  check(clipped.every((x) => x.scrollH <= x.rectH + 1), '侧滑目录：目录项内容**没有被垂直裁掉**（scrollHeight ≤ 高度）');

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/toc-short.png`, Buffer.from(shot.data, 'base64'));
  check(s0 !== null && s0.itemH !== null && s0.itemH >= 30, `侧滑目录：多章节时行高正常**不被压扁**（项高 ${s0?.itemH}px；修前是 16px，内容要 24px ⇒ 文字被裁）`);
  check(s2 !== null && s2.itemH !== null && s2.itemH <= 60, `侧滑目录：留 2 项时**不被撑开**（项高 ${s2?.itemH}px，容器 ${s2?.containerH}px；修前是 403px）`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
process.exit(0);
