/**
 * ① 发现页分类区重构的**浏览器内验证**（2026-09-23）。
 *
 * 用本机已有的 `chrome-headless-shell`（Playwright 缓存里那份）+ CDP 裸协议
 * （Node ≥22 自带全局 WebSocket，零依赖）：
 *   1. 打开 `#/discovery/books`；
 *   2. 左栏点「七猫四合一本地版」→ 读组件区（分组选择器/交互控件）与分类条 chip；
 *   3. 点第 2 个分组 → 分类条 chip 必须**整体换一批**（纯前端过滤，不发请求）；
 *   4. 再切「七猫[官方]v3.1」→ 组件区应出现 select/text/button，分类条是它的 41 个 url 项；
 *   5. 每步截图落盘。
 *
 * 用法：node tmp/probe-explore-ui.mjs
 */
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9222;
const APP = 'http://127.0.0.1:3000/#/discovery/books';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const OUT = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`,
  '--headless=old',
  '--no-sandbox',
  '--disable-gpu',
  '--window-size=1500,950',
  'about:blank',
], { stdio: 'ignore' });

let ws;
let msgId = 0;
const pending = new Map();

function send(method, params = {}, sessionId) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`页面内异常：${JSON.stringify(r.exceptionDetails).slice(0, 300)}`);
  return r.result?.value;
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.data, 'base64'));
  console.log(`   📷 ${name}.png`);
}

try {
  // 等 CDP 端点
  let info;
  for (let i = 0; i < 40; i++) {
    try {
      info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      break;
    } catch {
      await sleep(300);
    }
  }
  if (!info) throw new Error('chrome-headless-shell 未起来（CDP 连不上）');
  console.log('浏览器:', info.Browser);

  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(APP)}`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message));
      else resolve(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');

  // 等 SPA 挂载
  for (let i = 0; i < 40; i++) {
    const ok = await evaluate(`!!document.querySelector('.src-list .src-row')`).catch(() => false);
    if (ok) break;
    await sleep(400);
  }
  console.log('SPA 已挂载');

  async function pickSource(nameFragment, waitMs = 16000) {
    const clicked = await evaluate(`(() => {
      const rows = [...document.querySelectorAll('.src-list .src-row')];
      const r = rows.find((e) => e.textContent.includes(${JSON.stringify(nameFragment)}));
      if (!r) return false;
      r.scrollIntoView({ block: 'center' });
      r.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`左栏找不到源：${nameFragment}`);
    await sleep(waitMs);
    return clicked;
  }
  /** 读组件区 + 分类条现状 */
  async function readUi() {
    return evaluate(`(() => {
      const tb = document.querySelector('.cat-toolbar');
      const grp = [...document.querySelectorAll('.cat-toolbar .tb-group')].map((e) => e.textContent.trim());
      const ctrls = [...document.querySelectorAll('.cat-toolbar .tb-chip')]
        .filter((e) => !e.classList.contains('tb-group'))
        .map((e) => (e.tagName === 'SELECT' ? 'select:' + [...e.options].map((o) => o.text).join('/') : e.textContent.trim() || e.placeholder));
      const chips = [...document.querySelectorAll('.cs-track .cs-chip')].map((e) => e.textContent.trim());
      const rest = [...document.querySelectorAll('.rest-cats .cat-chip')].map((e) => e.textContent.trim());
      return {
        hasToolbar: !!tb,
        header: (document.querySelector('.right-head h3') || {}).textContent || '',
        ctrls,
        groups: grp,
        chipCount: chips.length,
        chipHead: chips.slice(0, 12),
        restCount: rest.length,
        activeChip: (document.querySelector('.cs-track .cs-chip.on') || {}).textContent || '(无)',
      };
    })()`);
  }

  for (const [label, srcName, shotName] of [
    ['七猫四合一本地版', '七猫四合一', '01-分组源-默认分组'],
    ['七猫[官方]v3.1', '七猫[官方]', '03-控件源-默认分组'],
  ]) {
    console.log(`\n=== 切到【${label}】 ===`);
    await pickSource(srcName);
    let ui = await readUi();
    console.log('  组件区控件:', JSON.stringify(ui.ctrls));
    console.log('  分组选择器:', JSON.stringify(ui.groups));
    console.log(`  分类条 chip=${ui.chipCount} 前12=${JSON.stringify(ui.chipHead)}`);
    console.log(`  当前高亮=${JSON.stringify(ui.activeChip)} | 次级筛选组 chip=${ui.restCount}`);
    await shot(shotName);

    if (ui.groups.length > 1) {
      console.log(`  → 点第 2 个分组「${ui.groups[1]}」`);
      await evaluate(`document.querySelectorAll('.cat-toolbar .tb-group')[1].click()`);
      await sleep(800);
      const ui2 = await readUi();
      const changed = JSON.stringify(ui2.chipHead) !== JSON.stringify(ui.chipHead);
      console.log(`  切换后 chip=${ui2.chipCount} 前12=${JSON.stringify(ui2.chipHead)}`);
      console.log(`  ✅ 分类条已换一批 = ${changed}`);
      await shot(shotName + '-切到第二分组');
    }
  }

  console.log('\n浏览器内验证完成');
} catch (e) {
  console.error('验证失败:', String(e && e.message ? e.message : e));
  process.exitCode = 1;
} finally {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  chrome.kill();
}
