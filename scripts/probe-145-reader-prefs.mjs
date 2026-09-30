/**
 * `#145` 阅读主题 + 排版 + 偏好上服务端 —— 真浏览器端到端验收。
 *
 * ## 为什么用**内置演示源（id=`demo`）**跑阅读链路
 * 演示引擎（`apps/server/src/demo-engine.ts`）**不碰外网**、`search` 恒定返回
 * 1 本书 + 1 个视频、`detail` 恒定 30 章 ⇒ 本探针**完全确定性**，不受站点抖动影响
 * （`#147` 那类探针必须打真站点，这里没必要）。搜索页把「源类型」收窄到 `demo` 即可
 * （池子会变成 `本次将搜索 1 源`，可断言）。
 *
 * ## 四个阶段（各自能独立失败）
 *  A. **4 档主题 → 颜色**：逐档切，读 `.rd-content` 的 computed `color` / `background-color`，
 *     与上游 `Config()` 的取值（`ReadBookConfig.kt:870-885`）**逐个比 RGB**。
 *     「跟随系统」用 `Emulation.setEmulatedMedia` **真的**把系统偏好切到 dark / light 各验一次
 *     —— 否则「跟随系统」这一档等于没测。
 *  B. **UI → 服务端（防空转）**：点工具栏 `A+`，断言 **服务端** `GET /api/user/prefs` 的 `textSize`
 *     真的跟着变了。只断言「界面数字变了」是假通过（localStorage 里改一下就满足）。
 *  C. **服务端 → UI**：直接 `PATCH` 服务端 prefs，**刷新整页**，再断言界面字号/主题跟着变
 *     —— 证明「服务端为准」这条路径真的生效（B 只证了单向）。
 *  D. **旧设备项一次性迁移**：清掉新缓存键 + 播下旧键（`yuedu-reader-font=26` / `yuedu-reader-theme=sepia`）
 *     + 把服务端 prefs 重置为默认值 ⇒ 断言迁移结果（`textSize=26`、`themeMode='1'`）、
 *     服务端真的收到了、且**旧键被移除**。
 *
 * ## 用法
 * ```bash
 * APP=http://127.0.0.1:3407 node scripts/probe-145-reader-prefs.mjs
 * ```
 * ⚠️ **会写用户数据**（prefs + localStorage）⇒ 必须指到**临时实例 + 临时数据目录**，
 *    不要打用户日常的 3000。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9253;
const APP = process.env.APP ?? 'http://127.0.0.1:3407';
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

/** 上游 `Config()` 的取值 → CSS 期望值（`ReadBookConfig.kt:870-885`）。
 *  探针里**独立写一份字面量**是有意的：拿被测代码自己的常量来比就是空转。 */
const EXPECT = {
  day: { bg: 'rgb(238, 238, 238)', text: 'rgb(62, 61, 59)' }, // #EEEEEE / #3E3D3B
  night: { bg: 'rgb(0, 0, 0)', text: 'rgb(173, 173, 173)' }, // #000000 / #ADADAD
  eink: { bg: 'rgb(255, 255, 255)', text: 'rgb(0, 0, 0)' }, // #FFFFFF / #000000
};

/** `emptyGlobalReaderPrefs()` 的字面量副本（重置用；17 项，见契约 `user-data.ts`） */
const DEFAULT_PREFS = {
  themeMode: '0',
  chineseConverterType: 0,
  bookshelfSort: 0,
  replaceEnableDefault: true,
  readBodyToLh: true,
  autoReadSpeed: 10,
  audioSkipOpenCredits: 0,
  audioSkipCloseCredits: 0,
  textSize: 20,
  titleSize: 0,
  textBold: 0,
  letterSpacing: 0.1,
  lineSpacingExtra: 12,
  paragraphSpacing: 2,
  paragraphIndent: '　　',
  textFont: '',
  titleFont: '',
};

const api = (p, init) => fetch(APP + p, init);
const getPrefs = () => api('/api/user/prefs').then((r) => r.json());
const patchPrefs = (body) =>
  api('/api/user/prefs', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.json());

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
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
const nav = async (hash, ms = 5000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(expr, ms = 30000, step = 400) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 页面切换中 */ }
    await sleep(step);
  }
  return false;
}
const clickText = (selector, re) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
    .find((x) => ${re}.test(x.textContent || ''));
  if (!el) return 'no-el';
  el.scrollIntoView({ block: 'center' }); el.click(); return 'ok';
})()`);

/** `.rd-content` 的 computed 颜色 */
const readContentColors = () => evaluate(`(() => {
  const el = document.querySelector('.rd-content');
  if (!el) return null;
  const cs = getComputedStyle(el);
  return { color: cs.color, bg: cs.backgroundColor, fs: cs.fontSize, lh: cs.lineHeight };
})()`);

/** 点主题按钮直到显示目标档位文案（4 档循环） */
async function setTheme(label) {
  for (let i = 0; i < 5; i += 1) {
    const cur = await evaluate(`(() => {
      const b = [...document.querySelectorAll('.rd-toolbar button')].find((x) => /主题|跟随系统|亮色|暗色|墨水屏/.test(x.title || ''));
      return b ? (b.textContent || '').trim() : '';
    })()`);
    if (cur.includes(label)) return true;
    const clicked = await evaluate(`(() => {
      const b = [...document.querySelectorAll('.rd-toolbar button')].find((x) => /主题/.test(x.title || ''));
      if (!b) return 'no-btn';
      b.click(); return 'ok';
    })()`);
    if (clicked !== 'ok') return false;
    await sleep(700);
  }
  return false;
}

/** 走「搜索页 → demo 源 → 打开第一本书 → 点第一章 → 正文出现」 */
async function openDemoChapter() {
  await nav('#/search', 4500);
  const chip = await clickText('.cat-chip', /demo/);
  if (chip !== 'ok') return `no-demo-chip(${chip})`;
  await sleep(700);
  const pool = await evaluate(`document.querySelector('.catbar .tag.acc')?.textContent.trim() ?? ''`);
  if (!/1\s*源/.test(pool)) return `pool=${pool}`;
  await evaluate(`(() => {
    const el = document.querySelector('.toolbar.searchbar .kw');
    el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1;
  })()`);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent));
    b.click(); return 1;
  })()`);
  if (!(await waitFor(`document.querySelectorAll('.item-card').length > 0`, 30000))) return 'no-items';
  // 第一张卡片是**书**（演示引擎固定：第 2 条才是视频），点它的「详情」
  await evaluate(`(() => {
    const c = document.querySelectorAll('.item-card')[0];
    const b = [...c.querySelectorAll('.foot button')].find((x) => /详情/.test(x.textContent));
    (b || c.querySelector('.title')).click(); return 1;
  })()`);
  if (!(await waitFor(`!!document.querySelector('.se-mask .rd-ch')`, 30000))) return 'no-toc';
  // 点第一章 → 正文出现（`.rd-content` 只在 `r.chapter` 存在时渲染）
  await evaluate(`(() => { document.querySelector('.se-mask .rd-ch').click(); return 1; })()`);
  if (!(await waitFor(`!!document.querySelector('.rd-content')`, 30000))) return 'no-content';
  await sleep(900);
  return 'ok';
}

async function main() {
  console.log(`#145 阅读主题/排版/偏好上服务端 → ${APP}\n`);
  const up = await api('/api/sources').then(() => true).catch(() => false);
  if (!up) { console.log('服务端不可达，终止'); process.exit(1); }

  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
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
  await send('Runtime.enable');
  await send('Page.enable');

  /* ---------------- A. 4 档主题 → 颜色 ---------------- */
  console.log('===== A. 4 档主题的颜色（与上游 Config() 逐个比 RGB）=====');
  const opened = await openDemoChapter();
  check(opened === 'ok', `打开演示书的正文（${opened}）`);
  if (opened !== 'ok') { finish(); return; }

  // 先固定系统偏好为 light，使「跟随系统」可预期
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await sleep(600);

  for (const [label, key] of [['亮色', 'day'], ['暗色', 'night'], ['墨水屏', 'eink']]) {
    const set = await setTheme(label);
    await sleep(600);
    const got = await readContentColors();
    check(set && !!got, `A/${label}：切到该档并读到正文样式`);
    if (got) {
      check(got.bg === EXPECT[key].bg, `A/${label}：背景 ${got.bg} == 上游 ${EXPECT[key].bg}`);
      check(got.color === EXPECT[key].text, `A/${label}：文字 ${got.color} == 上游 ${EXPECT[key].text}`);
    }
  }

  // 「跟随系统」两向都要验（否则这一档等于没测）
  await setTheme('跟随系统');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await sleep(800);
  let got = await readContentColors();
  check(got?.bg === EXPECT.night.bg, `A/跟随系统+系统深色 ⇒ 暗色背景（实得 ${got?.bg}）`);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await sleep(800);
  got = await readContentColors();
  check(got?.bg === EXPECT.day.bg, `A/跟随系统+系统浅色 ⇒ 亮色背景（实得 ${got?.bg}）`);

  /* ---------------- B. UI → 服务端（防空转） ---------------- */
  console.log('\n===== B. UI 改字号 ⇒ 服务端真的收到（防空转）=====');
  await setTheme('亮色');
  const before = await getPrefs();
  const beforeSize = Number(before.textSize);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.rd-toolbar button')].find((x) => (x.textContent || '').trim().startsWith('A+'));
    b.click(); return 1;
  })()`);
  await sleep(1500);
  const after = await getPrefs();
  check(Number(after.textSize) === beforeSize + 1, `服务端 textSize ${beforeSize} → ${after.textSize}（点一次 A+ 应 +1）`);
  check(await evaluate(`getComputedStyle(document.querySelector('.rd-content')).fontSize`) === `${after.textSize}px`,
    `界面字号跟着变成 ${after.textSize}px`);

  /* ---------------- C. 服务端 → UI（刷新整页） ---------------- */
  console.log('\n===== C. 直接改服务端 ⇒ 刷新后界面跟着变 =====');
  await patchPrefs({ textSize: 34, themeMode: '3' });
  const opened2 = await openDemoChapter(); // 内含 Page.navigate（**整页重载**，不是 SPA 跳转）
  check(opened2 === 'ok', `刷新后重新打开正文（${opened2}）`);
  if (opened2 === 'ok') {
    await sleep(800);
    const c = await readContentColors();
    check(c?.fs === '34px', `服务端 textSize=34 ⇒ 界面字号 34px（实得 ${c?.fs}）`);
    check(c?.bg === EXPECT.eink.bg, `服务端 themeMode='3' ⇒ 墨水屏背景（实得 ${c?.bg}）`);
    const cached = await evaluate(`(() => { try { return JSON.parse(localStorage.getItem('yuedu-reader-prefs')).textSize } catch { return null } })()`);
    check(Number(cached) === 34, `本地缓存也被服务端的值覆盖（${cached}）`);
  }

  /* ---------------- D. 旧设备项一次性迁移 ---------------- */
  console.log('\n===== D. 旧设备项（font/theme）一次性迁移 =====');
  await patchPrefs(DEFAULT_PREFS); // 把服务端重置为默认 ⇒ 模拟「服务端还没存过」
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try {
      localStorage.removeItem('yuedu-reader-prefs');
      localStorage.setItem('yuedu-reader-font', '26');
      localStorage.setItem('yuedu-reader-theme', 'sepia');
    } catch (e) {}`,
  });
  await nav('#/', 4500); // 触发一次真正的加载 ⇒ 注入脚本在应用启动前生效
  await sleep(1500);
  const migrated = await getPrefs();
  check(Number(migrated.textSize) === 26, `迁移：旧字库 26 ⇒ 服务端 textSize=26（实得 ${migrated.textSize}）`);
  check(migrated.themeMode === '1', `迁移：'sepia' ⇒ themeMode '1' 亮色（实得 ${migrated.themeMode}）`);
  const legacyGone = await evaluate(`(() => ({
    font: localStorage.getItem('yuedu-reader-font'),
    theme: localStorage.getItem('yuedu-reader-theme'),
  }))()`);
  check(legacyGone?.font === null && legacyGone?.theme === null,
    `迁移后旧键被移除（font=${JSON.stringify(legacyGone?.font)} theme=${JSON.stringify(legacyGone?.theme)}）`);
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });

  finish();
}

function finish() {
  console.log('\n===== 结论 =====');
  console.log(`\n  pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
}

main()
  .catch((e) => { console.error('探针异常：', e); process.exit(1); })
  .finally(() => { try { chrome.kill(); } catch { /* ignore */ } });
