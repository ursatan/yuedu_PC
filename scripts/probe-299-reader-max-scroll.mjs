/**
 * `#299` 阅读界面最大化布局改版的**几何取证**（用户 2026-10-06 截图划红框）。
 *
 * 改动：最大化 + 滚动模式下 `.se-body` 拉满（滚动条贴窗口右缘）、直接子元素限宽 918 居中；
 * 分页模式维持窄格（列宽几何不能动）。
 *
 * 断言（全部 getBoundingClientRect 视口坐标，逐像素语义）：
 *  A 脚手架：demo 书打开、正文出现（防空转）；
 *  B 非最大化基线：窄卡片（记录 w/l/rr，供 E 段还原后对照）；
 *  C 最大化 + 滚动（视口 1200×560 保证滚动条出现）：
 *     C1 `.se-body` 右缘 ≈ 视口宽（滚动条贴窗口右缘）
 *     C2 `.se-body` 有竖向滚动条（rect.w - clientW ≈ 15）
 *     C3 `.rd-content` 宽 ≈ 918 且水平居中
 *     C4 页眉全宽（贴窗口左右缘）
 *  D 最大化 + 分页：`.se-body` 回窄格居中、column-width < 918（列宽没被拉满）；
 *  E 切回滚动 + 还原：`.se-body` 与 B 段基线一致（无 inline/宽度残留）。
 *
 * ★ 临时数据目录（probeTmp → 系统 %TEMP%，不进仓库 tmp/，`#295`）。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { probeTmp } from './_probe-env.mjs';
import { pageSrc } from './_page.mjs';
import * as PG from './pages/probe-299-reader-max-scroll.mjs';

const PORT = 9301;
const APP = 'http://127.0.0.1:9302';
const SHELL = path.join(homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dataDir = probeTmp('probe-299');
const server = spawn(process.execPath, ['apps/desktop/server-bundle.mjs'], {
  env: {
    ...process.env,
    PORT: '9302',
    YUEDU_DATA_DIR: dataDir,
    YUEDU_WEB_DIST: 'apps/web/dist',
    YUEDU_KV_FILE: path.join(dataDir, 'kv.json'),
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});

let pass = 0; let fail = 0;
const check = (ok, m) => { ok ? pass++ : fail++; console.log(ok ? '  ✅' : '  ❌', m); };

let ws; let msgId = 0; const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  // CDP 响应：{id, result: {result: RemoteObject, exceptionDetails}} —— result 嵌两层
  const payload = r.result ?? {};
  if (payload.exceptionDetails) throw new Error(JSON.stringify(payload.exceptionDetails).slice(0, 300));
  return payload.result?.value;
}
const evalJs = (fn, ...args) => evaluate(pageSrc(fn, ...args));
async function waitFor(expr, ms = 30000, step = 400) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 页面切换中 */ }
    await sleep(step);
  }
  return false;
}
/** 压视口（技能：验滚动/溢出必须压小视口，否则 demo 短章节一屏放下 ⇒ 滚动条根本不出现） */
const setViewport = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

async function cleanup() {
  try { if (ws) ws.close(); } catch { /* 已关 */ }
  try { chrome.kill(); } catch { /* 已退 */ }
  try { server.kill(); } catch { /* 已退 */ }
}
process.on('exit', cleanup);

try {
  // 就绪门：服务 + CDP
  let up = false;
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${APP}/api/engines`).then((r) => r.ok).catch(() => false);
      if (res) { up = true; break; }
    } catch { /* 还没起 */ }
    await sleep(500);
  }
  if (!up) throw new Error('服务 30s 未就绪');
  let cdpUp = false;
  for (let i = 0; i < 20; i += 1) {
    try { await fetch(`http://127.0.0.1:${PORT}/json/version`); cdpUp = true; break; } catch { await sleep(400); }
  }
  if (!cdpUp) throw new Error('CDP 未就绪');

  const targets = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json());
  ws = new WebSocket(targets.webSocketDebuggerUrl); // Node 22 内置 WebSocket（旧探针同款，不用 ws 包）
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) { pending.get(m.id).res(m); pending.delete(m.id); }
  };
  await send('Page.enable');
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/` });
  await sleep(4500);

  console.log('\n== A 脚手架（防空转） ==');
  const opened = await evalJs(PG.fragOpenDemo);
  check(opened && opened.hasChapter, `demo 书打开并进入正文（${JSON.stringify(opened).slice(0, 120)}）`);
  check(opened && opened.viewMode === 'scroll', `起始为滚动模式（viewMode=${opened && opened.viewMode}）`);
  if (!(opened && opened.hasChapter)) throw new Error('脚手架失败：书没打开，后续断言无意义');

  console.log('\n== B 非最大化基线（1440×1000 窄卡片） ==');
  const B = await evalJs(PG.fragMeasure);
  check(B.panel && B.panel.w < 1000, `面板是窄卡片（w=${B.panel && B.panel.w} < 1000）`);

  console.log('\n== C 最大化 + 滚动模式（视口 1200×560） ==');
  await setViewport(1200, 560);
  await sleep(700);
  const t1 = await evalJs(PG.fragToggleMaxed);
  check(t1 === 'ok', '最大化按钮可点');
  check(await waitFor(`!!document.querySelector('.se-mask.maxed')`, 8000), '.se-mask.maxed 出现');
  await sleep(600);
  const C = await evalJs(PG.fragMeasure);
  // C1 滚动条贴窗口右缘：.se-body 右缘 ≈ 视口宽（滚动条画在滚动容器右缘内侧）
  check(Math.abs(C.body.r - C.vw) <= 2, `C1 .se-body 右缘贴窗口右缘（right=${C.body.r} vs vw=${C.vw}）`);
  // C2 滚动条真实存在（内容超高才出现）
  const sbw = C.body.w - C.bodyExtra.clientW;
  check(C.bodyExtra.scrollH > C.bodyExtra.clientH + 100, `C2-前置 内容超高（scrollH=${C.bodyExtra.scrollH} > clientH=${C.bodyExtra.clientH}）`);
  check(sbw > 8 && sbw < 25, `C2 .se-body 有竖向滚动条（占宽 ${sbw}px）`);
  // C3 正文限宽 918 且居中
  check(Math.abs(C.content.w - 918) <= 4, `C3a .rd-content 宽 ≈918（${C.content.w}）`);
  const padL = C.content.l - C.body.l;
  const padR = C.body.r - C.content.r;
  // ★ 正文相对**内容区**（除去滚动条）居中 ⇒ 左距 = (vw-滚动条-918)/2，左右差恒 = 滚动条宽。
  //   （第一版写成 |padL-padR|<=4，把「差 15px」判成了失败 —— 那正是正确行为，`5h` 教训。）
  check(Math.abs(Math.abs(padL - padR) - sbw) <= 3, `C3b 正文相对内容区居中（左距 ${padL} 右距 ${padR}，差≈滚动条宽 ${sbw}）`);
  check(padL > 0, `C3c 正文没有拉满容器（左距 ${padL} > 0）`);
  // C4 页眉全宽
  check(C.head && Math.abs(C.head.l) <= 2 && Math.abs(C.head.r - C.vw) <= 2,
    `C4 页眉全宽贴边（l=${C.head && C.head.l} r=${C.head && C.head.r} vw=${C.vw}）`);

  console.log('\n== D 最大化 + 分页模式（列宽几何不能动） ==');
  const sw = await evalJs(PG.fragSetViewMode, 'paged');
  check(sw && sw.pagedClass === true, `切到分页（viewMode=${sw && sw.viewMode}）`);
  await sleep(700);
  const D = await evalJs(PG.fragMeasure);
  check(Math.abs(D.body.w - Math.min(918, D.vw)) <= 4, `D1 分页下 .se-body 仍窄格（w=${D.body.w} ≈918）`);
  check(Math.abs((D.body.l - (D.vw - D.body.w) / 2)) <= 4, `D2 分页下窄格居中（l=${D.body.l}）`);
  const colW = parseFloat(D.bodyExtra.colW);
  check(colW > 0 && colW < D.body.w, `D3 column-width 量自窄格（${colW} < ${D.body.w}）`);

  console.log('\n== E 切回滚动 + 还原（无残留） ==');
  const sw2 = await evalJs(PG.fragSetViewMode, 'scroll');
  check(sw2 && sw2.pagedClass === false, '切回滚动模式');
  await sleep(500);
  const E1 = await evalJs(PG.fragMeasure);
  check(Math.abs(E1.body.r - E1.vw) <= 2, `E1 滚动模式下 .se-body 仍全宽（right=${E1.body.r}）`);
  const t2 = await evalJs(PG.fragToggleMaxed);
  check(t2 === 'ok', '还原按钮可点');
  check(await waitFor(`!document.querySelector('.se-mask.maxed')`, 8000), '.se-mask.maxed 已移除');
  await setViewport(1440, 1000);
  await sleep(700);
  const E2 = await evalJs(PG.fragMeasure);
  check(Math.abs(E2.body.w - B.body.w) <= 3, `E2a 还原后 .se-body 宽度回基线（${E2.body.w} vs ${B.body.w}）`);
  check(Math.abs(E2.body.l - B.body.l) <= 3, `E2b 还原后位置回基线（l=${E2.body.l} vs ${B.body.l}）`);

  console.log(`\n结果：${pass} pass / ${fail} fail`);
  process.exitCode = fail ? 1 : 0;
} catch (e) {
  console.error('探针异常：', e.message || e);
  process.exitCode = 1;
} finally {
  await cleanup();
}
