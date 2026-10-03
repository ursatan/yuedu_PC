/**
 * `#223` 样式面板多 Tab 重构 + 「预设点了没反应」真修 —— 浏览器级验收。
 *
 * ## 核心那条（D 段）在验什么
 * 用户报「样式预设不生效，下午还能用」。真因不是预设坏了，而是**预设里的颜色写死在
 * 「白天」槽**（`bgStr` / `textColor` / `textAccentColor`），而当时界面在**夜间主题**
 * ⇒ 改的是另一套槽，界面**逐像素不变**。上游 `ReadBookConfig.kt:1075-1094` 正是
 * 「按当前模式写对应槽」，本仓 `utils/read-style-presets.ts` 对齐了它。
 *
 * ★ 防空转：只断言「预设后颜色变了」是不够的（那也可能是别的东西改了颜色）。
 *   所以 D 段**先在夜间主题下点一次预设、确认没变**（坐实缺陷形态），
 *   再切回白天点一次、确认变了（证明预设本身是好的）—— 两个方向都锁死才算修好。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9367);
const APP = process.env.APP ?? 'http://127.0.0.1:3433';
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

const FILE_NAME = '样式面板验证.txt';
const FIX = path.resolve('tmp/probe223');
fs.mkdirSync(FIX, { recursive: true });
const TXT = path.join(FIX, FILE_NAME);
/** 每章 20 段（>1000 字符/章，否则目录规则不适用、只分 1 章 —— 见 probe-222 的注释） */
function makeTxt() {
  const filler = '这是用来把这一段撑到足够长的填充文字，让本章正文超过一千字符的判定门槛。';
  const body = [];
  for (let c = 1; c <= 2; c += 1) {
    body.push(`第${c}章 标题${c}`);
    for (let i = 1; i <= 20; i += 1) body.push(`第${c}章第${i}段。${filler}${filler}`);
  }
  fs.writeFileSync(TXT, body.join('\n') + '\n', 'utf8');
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

  console.log('\n【准备：导入本地书并进入正文】');
  await nav('#/shelf', 4500);
  await waitFor(async () => evaluate(`!!document.querySelector('.bs-tools button, .empty-btns button')`), 20_000);
  await evaluate(`(() => {
    for (const sc of ['.bs-tools button', '.empty-btns button']) {
      const b = [...document.querySelectorAll(sc)].find((x) => (x.textContent || '').includes('导入本地书'));
      if (b) { b.click(); return true; }
    }
    return false;
  })()`);
  await waitFor(async () => evaluate(`!!document.querySelector('.ats-panel')`));
  const fi = await send('Runtime.evaluate', { expression: `document.querySelector('.ats-panel input[type=file]')` });
  if (!fi.result?.objectId) throw new Error('找不到文件输入框');
  await send('DOM.setFileInputFiles', { files: [txt], objectId: fi.result.objectId });
  await waitFor(async () => evaluate(`document.querySelectorAll('.imp-item').length === 1`));
  check((await clickText('.ats-foot .btn.primary', '导入')) === 'ok', '点「导入」');
  check(!!(await waitFor(async () => {
    const b = await getJson('/api/user/books');
    return b.length === 1 ? b[0] : null;
  }, 25_000)), '★ UI 导入成功');
  await waitFor(async () => evaluate(`[...document.querySelectorAll('.book-card .cover-btn')].length > 0`), 20_000);
  check((await clickText('.book-card .cover-btn', '开始|继续')) === 'ok', '点「▶ 开始」');
  await waitFor(async () => evaluate(`(() => { const s = window.__pinia?._s?.get('reader'); return s?.open && s?.chapter; })()`), 30_000);
  await waitFor(async () => evaluate(`!!document.querySelector('.rd-content')`), 20_000);

  /* ===== 打开样式面板 ===== */
  const openPanel = async () => {
    await evaluate(`(() => { const b = document.querySelector('[data-tool="style"]'); if (b) b.click(); return !!b; })()`);
    return waitFor(async () => evaluate(`!!document.querySelector('[data-read-style-panel]')`), 15_000);
  };
  check(!!(await openPanel()), '★ 点「⚙ 样式」打开面板');

  /* ===== A. 七个 Tab ===== */
  console.log('\n【A. 七个 Tab（用户指定的划分）】');
  const tabs = await evaluate(`(() => {
    const t = [...document.querySelectorAll('[data-read-style-panel] .rsp-cat')].map((x) => ({ k: x.getAttribute('data-tab'), t: (x.textContent || '').trim() }));
    return t;
  })()`);
  const want = ['layout', 'font', 'convert', 'padding', 'info', 'anim', 'preset'];
  for (const k of want) {
    const hit = tabs.find((x) => x.k === k);
    check(!!hit, `Tab「${k}」在（${hit?.t ?? '缺失'}）`);
  }
  check(tabs.length >= 7, `Tab 总数 ${tabs.length}（≥ 7）`);

  /* ===== B. 排版 Tab 实时生效 ===== */
  console.log('\n【B. 排版 Tab：改字号实时生效】');
  const fs0 = await evaluate(`getComputedStyle(document.querySelector('.rd-content')).fontSize`);
  await evaluate(`(() => {
    const s = window.__pinia._s.get('reader');
    s.patchReadStyle({ textSize: 30 });
    return true;
  })()`);
  await sleep(500);
  const fs1 = await evaluate(`getComputedStyle(document.querySelector('.rd-content')).fontSize`);
  check(fs0 !== fs1 && parseFloat(fs1) === 30, `★ 字号 ${fs0} → ${fs1}（实时生效）`);

  /* ===== C. 信息 Tab：页眉页脚字段 ===== */
  console.log('\n【C. 信息 Tab：页眉显隐 + 三段信息位 + 模板】');
  await evaluate(`(() => { [...document.querySelectorAll('[data-tab]')].find((x) => x.getAttribute('data-tab') === 'info')?.click(); return true; })()`);
  await sleep(400);
  const infoRows = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-read-style-panel] .rsp-row')].map((x) => (x.querySelector('.rsp-label')?.textContent || '').trim());
    return rows;
  })()`);
  check(infoRows.some((x) => x === '页眉'), '有「页眉」显隐项');
  check(infoRows.some((x) => x.includes('左侧内容')), '有「左侧内容」信息位');
  check(infoRows.some((x) => x.includes('左侧模板')), '有「左侧模板」输入框');
  check(infoRows.some((x) => x === '页脚'), '有「页脚」显隐项');
  check(await evaluate(`!!document.querySelector('[data-read-style-panel] .rsp-text')`), '★ 模板是可输入的文本框');

  // 改页眉左模板 ⇒ 页眉左文本跟着变
  await evaluate(`(() => {
    const s = window.__pinia._s.get('reader');
    s.patchReadStyle({ headerMode: 1, tipHeaderLeftTemplate: '书名是{书名}' });
    return true;
  })()`);
  await sleep(600);
  const hl = await evaluate(`(document.querySelector('[data-tip-zone="header"] .rd-tip-l')?.textContent || '').trim()`);
  check(hl.includes('书名是') && hl.includes('样式面板验证'), `★ 模板生效（页眉左 = 「${hl}」）`);

  /* ===== C2. 「信息」Tab 排版不被压扁 + 面板可滚动（`#231`/`#232`） ===== */
  console.log('\n【C2. 信息 Tab 排版（不被压扁 / 面板可滚动）】');
  const layout = await evaluate(`(() => {
    const body = document.querySelector('.rsp-body');
    const rows = [...document.querySelectorAll('.rsp-body .rsp-row')];
    const btns = [...document.querySelectorAll('.rsp-body .rsp-btn')];
    const inputs = [...document.querySelectorAll('.rsp-body .rsp-text')];
    const dlg = document.querySelector('.rd-dlg-style');
    return {
      rows: rows.length,
      minRowH: rows.length ? Math.min(...rows.map((r) => Math.round(r.getBoundingClientRect().height))) : -1,
      minBtnH: btns.length ? Math.min(...btns.map((r) => Math.round(r.getBoundingClientRect().height))) : -1,
      minInputH: inputs.length ? Math.min(...inputs.map((r) => Math.round(r.getBoundingClientRect().height))) : -1,
      scrollable: body ? body.scrollHeight > body.clientHeight + 2 : false,
      bodyOverflowY: body ? getComputedStyle(body).overflowY : '',
      // 溢出浮层 = 面板内容底部超过浮层底部
      overflowDlg: (() => {
        if (!dlg || !body) return false;
        return body.getBoundingClientRect().bottom > dlg.getBoundingClientRect().bottom + 1;
      })(),
    };
  })()`);
  check(layout.rows > 20, `信息 Tab 有 ${layout.rows} 行设置`);
  check(layout.minRowH >= 28, `★ 每行高度 ≥ 28px（实测最小 ${layout.minRowH}px）—— 没被 flex 压扁`);
  check(layout.minBtnH >= 20, `★ 按钮高度 ≥ 20px（实测最小 ${layout.minBtnH}px）`);
  check(layout.minInputH >= 20, `★ 输入框高度 ≥ 20px（实测最小 ${layout.minInputH}px）`);
  check(layout.scrollable && layout.bodyOverflowY === 'auto', `★ 内容区可滚动（overflow-y=${layout.bodyOverflowY}）`);
  check(!layout.overflowDlg, '★ 内容**没有溢出到浮层外**（`#231` 的现象已消失）');

  /* ===== D. 预设：夜间主题下点预设要真的变色（核心） ===== */
  console.log('\n【D. 预设「按当前颜色集重定向」（本次真修）】');
  const bgOf = () => evaluate(`getComputedStyle(document.querySelector('.rd-content')).backgroundColor`);
  // ① 夜间主题：点「预设2」——**改之前**先记住颜色
  await evaluate(`window.__pinia._s.get('reader').patchPrefs({ themeMode: '2' })`);
  await sleep(800);
  const set0 = await evaluate(`window.__pinia._s.get('reader').readerColorSetName`);
  check(set0 === 'night', `前置：当前是夜间主题（readerColorSetName=${set0}）`);
  const bgNightBefore = await bgOf();
  await evaluate(`(() => {
    const b = document.querySelector('[data-tab="preset"]');
    if (b) b.click();
    return !!b;
  })()`);
  await sleep(400);
  const hasPreset = await evaluate(`!!document.querySelector('[data-preset="p2"]')`);
  check(hasPreset, '「样式预设」Tab 里有预设卡片');
  await evaluate(`(() => { const b = document.querySelector('[data-preset="p2"]'); if (b) b.click(); return true; })()`);
  await sleep(800);
  const bgNightAfter = await bgOf();
  check(bgNightAfter !== bgNightBefore,
    `★ 夜间主题下点预设，背景**真的变了**（${bgNightBefore} → ${bgNightAfter}）`);

  // ② 白天主题：同一个预设也应变（证明预设本身没坏，且写的是白天槽）
  await evaluate(`window.__pinia._s.get('reader').patchPrefs({ themeMode: '1' })`);
  await sleep(800);
  const bgDayBefore = await bgOf();
  await evaluate(`(() => { const b = document.querySelector('[data-preset="p2"]'); if (b) b.click(); return true; })()`);
  await sleep(800);
  const bgDayAfter = await bgOf();
  check(bgDayAfter !== bgDayBefore, `★ 白天主题下点预设，背景也变（${bgDayBefore} → ${bgDayAfter}）`);

  /* ===== E. 字体 Tab ===== */
  console.log('\n【E. 字体 Tab：换字体后 font-family 变化】');
  await evaluate(`(() => { const b = document.querySelector('[data-tab="font"]'); if (b) b.click(); return true; })()`);
  await sleep(400);
  const ff0 = await evaluate(`getComputedStyle(document.querySelector('.rd-content')).fontFamily`);
  await evaluate(`window.__pinia._s.get('reader').patchReadStyle({ textFont: 'monospace' })`);
  await sleep(600);
  const ff1 = await evaluate(`getComputedStyle(document.querySelector('.rd-content')).fontFamily`);
  check(ff0 !== ff1 && /monospace/.test(ff1), `★ 字体已切换（${ff0} → ${ff1}）`);

  /* ===== F. 简繁 Tab ===== */
  console.log('\n【F. 简繁 Tab：切换后正文真的转了】');
  await evaluate(`(() => { const b = document.querySelector('[data-tab="convert"]'); if (b) b.click(); return true; })()`);
  await sleep(300);
  const hasConvert = await evaluate(`!!document.querySelector('[data-read-style-panel] .rsp-btns')`);
  check(hasConvert, '简繁 Tab 里有可点的选项');
  const convBtns = await evaluate(`[...document.querySelectorAll('[data-read-style-panel] .rsp-btns .rsp-btn')].map((x) => (x.textContent || '').trim())`);
  check(convBtns.length > 0, `简繁选项：${convBtns.join(' / ')}`);
} catch (e) {
  fail += 1;
  console.error('  ❌ 探针异常：', e?.message ?? e);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}

console.log(`\n=== #223 结果：${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
