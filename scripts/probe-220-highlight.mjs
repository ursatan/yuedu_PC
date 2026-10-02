/**
 * `#220` 朗读高亮同步 / 滚动定位 / 开播时机 —— 浏览器级验收。
 *
 * 覆盖（每条对应用户 2026-10-02 21:3x 的反馈）：
 *   A. ★★ **高亮与朗读位置始终一致**（用户报「读的是第 2 段，高亮却跑到第 3 段；
 *      读下一段时高亮会回来，然后自己又向下跑」）。
 *      ★ 本轮修的是 `onBoundary` 的**累加** bug：Web Speech 规范明确 `charIndex` 是
 *      「相对**本次 utterance 文本**的绝对索引」，而代码写的是 `innerPos + charIndex`
 *      ⇒ 位置成倍放大。替身引擎必须**按规范回调 onBoundary** 才验得到。
 *      ★ 判据用「高亮段号 == store 的 currentParagraph」，并**额外反向断言位置在推进**
 *        （否则「始终一致」在位置卡死时是永真）。
 *   B. **滚动不抖**：推进多句时滚动方向**不反转**，且当前段落在可视区。
 *   C. ★ **点「🔊 朗读」= 展开控制条 + 立即开播**（原先还要再点工具条的朗读按钮）。
 *
 * ★ 造书走**真实 UI**（书架的导入对话框）—— 服务端会采纳调用方算的 bookUrl，
 *   手拼形态与前端算法不一致 ⇒ 书架认不出这本书 ⇒ 验的是「我构造的数据」而非用户路径。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9360);
const APP = process.env.APP ?? 'http://127.0.0.1:3414';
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

const FILE_NAME = '高亮验证.txt';
const FIX = path.resolve('tmp/probe220');
fs.mkdirSync(FIX, { recursive: true });
const TXT = path.join(FIX, FILE_NAME);
/** 每段 3 句 —— 只有「句」比「段」细，才能验出「句推进 vs 段高亮」是否同步 */
function makeTxt() {
  const body = [];
  for (let i = 1; i <= 12; i++) body.push(`第${i}段第一句。`);
  for (let i = 1; i <= 12; i++) body.push(`第${i}段第二句。`);
  for (let i = 1; i <= 12; i++) body.push(`第${i}段第三句。`);
  for (let i = 1; i <= 12; i++) body.push(`下${i}段第一句。`);
  fs.writeFileSync(TXT, '第一章 起\n' + body.join('\n') + '\n', 'utf8');
  return TXT;
}

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0; const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result?.value;
}
const nav = async (hash, ms = 4200) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
const clickText = (scope, re) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(scope)})]
    .find((x) => new RegExp(${JSON.stringify(re)}).test((x.textContent || '')));
  if (!el) return 'not-found';
  el.click();
  return 'ok';
})()`);
async function waitFor(fn, ms = 25_000, step = 250) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}
const getJson = async (p) => (await fetch(`${APP}${p}`)).json();

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  if (!info) throw new Error('chrome 未就绪');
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
  await send('DOM.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });

  const txt = makeTxt();
  for (const b of await getJson('/api/user/books')) {
    await fetch(`${APP}/api/user/books?bookUrl=${encodeURIComponent(b.bookUrl)}`, { method: 'DELETE' });
  }

  console.log('\n【准备：走 UI 导入一本多段本地书】');
  await nav('#/shelf', 4500);
  await waitFor(async () => evaluate(`!!document.querySelector('.bs-tools button, .empty-btns button')`), 20_000);
  const opened = await evaluate(`(() => {
    for (const sc of ['.bs-tools button', '.empty-btns button']) {
      const b = [...document.querySelectorAll(sc)].find((x) => (x.textContent || '').includes('导入本地书'));
      if (b) { b.click(); return sc; }
    }
    return 'not-found';
  })()`);
  check(opened !== 'not-found', `点开「＋ 导入本地书」（命中 ${opened}）`);
  await waitFor(async () => evaluate(`!!document.querySelector('.ats-panel')`));
  const fi = await send('Runtime.evaluate', { expression: `document.querySelector('.ats-panel input[type=file]')` });
  if (!fi.result?.objectId) throw new Error('找不到文件输入框');
  await send('DOM.setFileInputFiles', { files: [txt], objectId: fi.result.objectId });
  await waitFor(async () => evaluate(`document.querySelectorAll('.imp-item').length === 1`));
  check((await clickText('.ats-foot .btn.primary', '导入')) === 'ok', '点「导入」');
  const seeded = await waitFor(async () => {
    const b = await getJson('/api/user/books');
    return b.length === 1 ? b[0] : null;
  }, 25_000);
  check(!!seeded, `★ UI 导入成功（${seeded?.name}）`);

  await waitFor(async () => evaluate(`[...document.querySelectorAll('.book-card .cover-btn')].length > 0`), 20_000);
  check((await clickText('.book-card .cover-btn', '开始|继续')) === 'ok', '点「▶ 开始」打开阅读器');
  await waitFor(async () => evaluate(`(() => { const s = window.__pinia?._s?.get('reader'); return s?.open && (s?.detail?.chapters?.length ?? 0) > 0; })()`), 30_000);
  const paraN = await waitFor(async () => {
    const n = await evaluate(`document.querySelectorAll('.rd-content p').length`);
    return n > 5 ? n : null;
  }, 20_000);
  check(!!paraN, `★ 正文已渲染多段（${paraN} 个 <p>）—— 否则下面的同步断言无意义`);

  /* ===== C. 点入口即开播 ===== */
  console.log('\n【C. 点「🔊 朗读」= 展开控制条 + 立即开播】');
  /* ===== 装替身引擎（按规范回调 onBoundary） ===== */
  await evaluate(`(() => {
    const st = window.__pinia._s.get('readAloud');
    window.__cb = null;
    window.__marks = [];
    st.__setEngine({
      available: () => true,
      voices: () => [{ id: 'f', name: 'Fake', lang: 'zh-CN' }],
      // 规范：charIndex 是相对本次 utterance 文本的**绝对**索引
      speak(text, o) {
        window.__cb = o;
        const n = text.length;
        window.__marks = [Math.floor(n * 0.3), Math.floor(n * 0.6), Math.max(0, n - 1)];
        try { o.onStart(); } catch (e) {}
      },
      cancel() { window.__cb = null; },
    });
    window.__scrollLog = [];
    const b = document.querySelector('.se-body');
    if (b) { window.__scrollLog.push(Math.round(b.scrollTop)); b.addEventListener('scroll', () => window.__scrollLog.push(Math.round(b.scrollTop))); }
    return true;
  })()`);

  const beforeEntry = await evaluate(`(() => { const s = window.__pinia._s.get('readAloud'); return { active: s.active, playing: s.isPlaying }; })()`);
  check(beforeEntry?.active === false, `前置：还没在朗读（active=${beforeEntry?.active}）`);
  check((await evaluate(`(() => { const b = document.querySelector('[data-al-open]'); if (!b) return 'no-entry'; b.click(); return 'ok'; })()`)) === 'ok', '点工具条入口「🔊 朗读」');
  const alErr = await evaluate('window.__pinia._s.get("readAloud").error || "(none)"');
  const started = await waitFor(async () => evaluate(`window.__pinia._s.get('readAloud').isPlaying === true`), 15_000);
  check(!!started, '★ 点一次就**已经开始朗读**（原先还要再点工具条的朗读按钮）');
  check(await evaluate(`!!document.querySelector('[data-al-bar]')`), '★ 同时朗读控制条已展开（一个动作完成两件事）');

  /* ===== B2. 入口三态：停止会收起整条 / 暂停后点入口是「继续」 ===== */
  console.log('\n【B2. 入口三态判据（active vs isPlaying/isPaused）】');
  // ① 正在念时点入口 ⇒ 停止，且**整条收起**（含右下角 FAB）
  await evaluate(`(() => { const b = document.querySelector('[data-al-open]'); if (b) b.click(); return !!b; })()`);
  await sleep(600);
  const afterStop = await evaluate(`(() => {
    const s = window.__pinia._s.get('readAloud');
    return { state: s.state, active: s.active, bar: !!document.querySelector('[data-al-bar]'), fab: !!document.querySelector('[data-al-fab]') };
  })()`);
  check(afterStop?.state === 'idle', `正在念时点入口 → 停止（实得 ${afterStop?.state}）`);
  check(afterStop?.bar === false && afterStop?.fab === false,
    `★ 停止后**整条收起**（含右下角 FAB）—— 挂载条件是 (alOpen || al.active)，只 stop() 会留下 alOpen=true 的空面板`);

  // ② 重新开播 → 暂停 → 点入口 ⇒ 必须**继续**（不是停止）
  await evaluate(`(() => { const b = document.querySelector('[data-al-open]'); if (b) b.click(); return !!b; })()`);
  await sleep(600);
  for (let i = 0; i < 2; i += 1) {
    await evaluate(`(() => { const cb = window.__cb; if (!cb) return; window.__cb = null; try { cb.onEnd(); } catch (e) {} })()`);
    await sleep(360);
  }
  const idxBeforePause = await evaluate('window.__pinia._s.get("readAloud").currentParagraph');
  await evaluate(`(() => { const b = document.querySelector('[data-al-toggle]'); if (b) b.click(); return !!b; })()`);
  await sleep(500);
  check(await evaluate('window.__pinia._s.get("readAloud").isPaused === true'), '点「⏸ 暂停」后状态是 paused');
  const entryLabel = await evaluate(`(() => { const b = document.querySelector('[data-al-open]'); return b ? b.textContent.trim() : '(无)'; })()`);
  check(String(entryLabel).includes('已暂停'), `入口按钮文案提示「点此继续」（实得「${entryLabel}」）`);

  await evaluate(`(() => { const b = document.querySelector('[data-al-open]'); if (b) b.click(); return !!b; })()`);
  await sleep(700);
  const afterResume = await evaluate(`(() => {
    const s = window.__pinia._s.get('readAloud');
    return { state: s.state, isPlaying: s.isPlaying, idx: s.currentParagraph };
  })()`);
  check(afterResume?.isPlaying === true,
    `★ 点「已暂停（点此继续）」后**真的恢复朗读**（实得 state=${afterResume?.state}）—— 原先走的是「停止」分支`);
  // ★ 防空转：位置必须**接着往下**（若被 stop+play 就会回到段 0）
  check(Number(afterResume?.idx) >= Number(idxBeforePause),
    `★ 恢复后位置**接着往下没回退**（暂停段 ${idxBeforePause} → 恢复段 ${afterResume?.idx}）—— 否则「继续」其实是「从头重念」`);

  /* ===== A. 高亮与朗读位置一致 ===== */
  console.log('\n【A. 高亮与朗读位置始终一致】');
  const mismatches = [];
  const samples = [];
  for (let step = 0; step < 12; step += 1) {
    await evaluate(`(() => {
      const cb = window.__cb; if (!cb) return;
      for (const m of (window.__marks || [])) { try { cb.onBoundary(m); } catch (e) {} }
    })()`);
    await sleep(140);
    const snap = await evaluate(`(() => {
      const st = window.__pinia._s.get('readAloud');
      const el = document.querySelector('.rd-content p.rd-speaking');
      return { hl: el ? el.getAttribute('data-p') : null, para: st.currentParagraph, top: Math.round(document.querySelector('.se-body').scrollTop) };
    })()`);
    samples.push(snap);
    if (String(snap.hl) !== String(snap.para)) mismatches.push({ step, hl: snap.hl, para: snap.para });
    await evaluate(`(() => { const cb = window.__cb; if (!cb) return; window.__cb = null; try { cb.onEnd(); } catch (e) {} })()`);
    await sleep(380);
  }
  console.log(`     采样（高亮段/朗读段）：${samples.slice(0, 8).map((s) => `${s.hl}/${s.para}`).join(' ')}`);
  check(mismatches.length === 0,
    `★ 高亮段号与朗读位置**始终一致**（${mismatches.length} 次不一致${mismatches.length ? '：' + JSON.stringify(mismatches.slice(0, 3)) : ''}）`);
  const uniq = new Set(samples.map((s) => String(s.para)));
  check(uniq.size >= 2, `★ 位置确实在推进（出现过的段号：${[...uniq].join(',')}）—— 否则上一条是永真`);

  /* ===== B. 滚动不抖 ===== */
  console.log('\n【B. 滚动定位不抖】');
  const trace = await evaluate(`window.__scrollLog || []`);
  let flips = 0; let dir = 0;
  for (let i = 1; i < trace.length; i++) {
    const d = Math.sign(trace[i] - trace[i - 1]);
    if (d !== 0) { if (dir !== 0 && d !== dir) flips++; dir = d; }
  }
  check(flips <= 1, `★ 滚动没有来回跳（方向反转 ${flips} 次；共 ${trace.length} 条轨迹）`);
  const inView = await evaluate(`(() => {
    const el = document.querySelector('.rd-content p.rd-speaking');
    const sc = document.querySelector('.se-body');
    if (!el || !sc) return null;
    const er = el.getBoundingClientRect(); const sr = sc.getBoundingClientRect();
    return { top: Math.round(er.top - sr.top), bottom: Math.round(sr.bottom - er.bottom), h: Math.round(sr.height), ok: er.top >= sr.top - 2 && er.bottom <= sr.bottom + 2 };
  })()`);
  check(inView?.ok === true, `★ 当前朗读段在可视区内（上边距 ${inView?.top}px / 下边距 ${inView?.bottom}px / 视口高 ${inView?.h}px）`);

  console.log(`\n${'='.repeat(56)}`);
  console.log(`  通过 ${pass} · 失败 ${fail}`);
  console.log('='.repeat(56));
  if (fail) process.exitCode = 1;
} catch (e) {
  console.error('\n💥 探针异常：', e?.message ?? e);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
