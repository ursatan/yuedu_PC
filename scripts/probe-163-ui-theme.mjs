/**
 * `#163` 界面主题 + 封面配置 —— 真浏览器端到端验收。
 *
 * ## 跑法（必须指**临时数据目录**起的实例，探针会改 prefs）
 * ```bash
 * PORT=3421 YUEDU_DATA_DIR=tmp/e2e-163 node apps/desktop/server-bundle.mjs &
 * APP=http://127.0.0.1:3421 node scripts/probe-163-ui-theme.mjs
 * ```
 *
 * ## 关键的确定性手段
 * 演示源（id=`demo`）的封面是 `https://picsum.photos/…` —— 依赖外网 ⇒ **非确定性**。
 * 这里用 CDP `Fetch` 域把所有 picsum 请求**本地补全**成 1×1 PNG（不联网、必定成功），
 * 于是「真封面分支」和「生成封面分支」的切换完全可以断言。这比「等图片加载成功」可靠得多，
 * 也符合本仓「模拟外部服务不必杀进程」的一贯做法（见技能 §5d）。
 *
 * ## 阶段（各自能独立失败；★ = 防空转）
 *  A. **★ 契约真的上服务端**：`GET /api/user/prefs` 必须带 `uiDayTheme` / `uiThemes` / `cover`。
 *     没有这三样，后面所有断言都在测一个不存在的功能。
 *  B. **默认观感不变**：全新 localStorage ⇒ `--bg-0` = `#0B0D12`（本仓深色）、`html.dark` 在、
 *     `color-scheme: dark`。★ 这条锁的是「深色（本仓）」存在的理由 —— 没有它，系统偏好浅色的
 *     机器上界面会突然变亮。
 *  C. **服务端 → 界面**：PATCH prefs 把日槽换成「典雅蓝」+ `themeMode:'1'` ⇒ 整页刷新 ⇒
 *     `--bg-0` 变 `#F5F5F5`、`html.dark` **消失**、`color-scheme: light`（Element Plus 的暗色变量必须摘掉）。
 *  D. **界面 → 服务端**：在设置页点「深色（本仓）」chip ⇒ 服务端 `themeMode` 变 `'2'` 且
 *     `uiNightTheme.themeName` 对得上 —— ★ 按上游 `AppConfig.isNightTheme` 的 setter，
 *     应用 `isNightTheme=true` 的主题**必须回写 themeMode**，不回写就是「切了主题界面不动」。
 *  E. **改色即时生效（不刷新）**：设置页把主色改成 `#03A9F4` ⇒ `html` 的 `--brand` 立刻变。
 *  F. **另存命名主题**：输入名字 ⇒ 服务端 `uiThemes` 里出现（同名覆盖语义另见单测）。
 *  G. **封面分支切换（★ 成对）**：`useDefaultCover=false` ⇒ 卡片必须有 `.cv-img`（真封面路径**真的在走**）；
 *     开关打开 ⇒ `.cv-img` 必须**一个都不许剩**（上游 `BookCover.load()` 是无视真实封面，不是「优先」）。
 *  H. **封面文字清洗**：`.cv-gen .t` 的文字 = 去标点后的书名；关掉「显示书名」⇒ 文字消失。
 *  I. **默认封面底图 / 壁纸**：`defaultCoverPath` 给 data URL ⇒ `.cv-gen` 的 background-image 变；
 *     壁纸给 data URL ⇒ `--ui-wallpaper` 生效且 `body::before` 真的画出来了（不是只改了变量）。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9261;
const APP = process.env.APP ?? 'http://127.0.0.1:3421';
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

const api = (p, init) => fetch(APP + p, init);
const getPrefs = () => api('/api/user/prefs').then((r) => r.json());
const patchPrefs = (b) => api('/api/user/prefs', {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b),
}).then((r) => r.json());

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws;
let msgId = 0;
const pending = new Map();
const consoleWarns = [];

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
const nav = async (hash, ms = 4500) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(expr, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 页面跳转中求值会抛，忽略 */ }
    await sleep(400);
  }
  return false;
}
/** 读 `<html>` 上某个 CSS 变量的**计算值**（inline style 写的变量，computed 能拿到） */
const cssVar = (name) => evaluate(`getComputedStyle(document.documentElement).getPropertyValue('${name}').trim()`);

/** 1×1 透明 PNG（本地补全封面请求用，不依赖外网） */
const PNG1x1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function main() {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error)));
      else res(m.result);
      return;
    }
    // ★ Fetch 域：把演示源的外网封面请求本地补全成 1×1 PNG（确定性，不联网）
    if (m.method === 'Fetch.requestPaused') {
      const { requestId } = m.params;
      ws.send(JSON.stringify({
        id: ++msgId, method: 'Fetch.fulfillRequest', params: {
          requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'content-type', value: 'image/png' }],
          body: PNG1x1,
        },
      }));
      return;
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'warning') {
      consoleWarns.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  // 拦截所有 picsum（演示源的封面），本地补全 —— 必须在导航**之前**开
  await send('Fetch.enable', { patterns: [{ urlPattern: '*picsum.photos*', requestStage: 'Request' }] });

  /* ---------------- 0：自重置（探针可重复跑：临时目录里可能留着上一轮的 prefs）---------------- */
  console.log('\n0. 自重置');
  const d0 = await getPrefs();
  const DARK0 = d0.uiThemes?.find((t) => t.themeName === '深色（本仓）');
  check(!!DARK0, '★ 防空转：默认列表里有「深色（本仓）」');
  await patchPrefs({
    themeMode: '0', uiDayTheme: DARK0, uiNightTheme: DARK0,
    cover: { ...d0.cover, useDefaultCover: false, defaultCoverPath: null, defaultCoverDarkPath: null },
  });

  /* ---------------- A：★ 契约真的上服务端 ---------------- */
  console.log('\nA. 契约（防空转）');
  const p0 = await getPrefs();
  check('uiDayTheme' in p0 && 'uiNightTheme' in p0, 'prefs 带 uiDayTheme / uiNightTheme（新契约在服务端）');
  check(Array.isArray(p0.uiThemes) && p0.uiThemes.length >= 5, `保存的主题列表 >= 5 套（实得 ${p0.uiThemes?.length}）`);
  check('cover' in p0 && 'useDefaultCover' in p0.cover, 'prefs 带 cover.useDefaultCover');
  check(p0.uiDayTheme?.themeName === '深色（本仓）' && p0.uiNightTheme?.themeName === '深色（本仓）',
    '日/夜两槽默认都是「深色（本仓）」（刻意选择：默认观感不变）');

  /* ---------------- B：默认观感不变 ---------------- */
  console.log('\nB. 默认观感（系统未做任何设置时）');
  await nav('#/shelf', 5000);
  await waitFor(`!!document.querySelector('.omni-nav')`);
  check((await cssVar('--bg-0')).toUpperCase() === '#0B0D12', `--bg-0 = #0B0D12（实得 ${await cssVar('--bg-0')}）`);
  check(await evaluate(`document.documentElement.classList.contains('dark')`), 'html.dark 在（Element Plus 暗色变量生效）');
  check(await cssVar('color-scheme') === 'dark', `color-scheme: dark（实得 ${await cssVar('color-scheme')}）`);
  check(await cssVar('--ui-wallpaper') === 'none', '默认无壁纸');

  /* ---------------- C：服务端 → 界面（整页刷新） ---------------- */
  console.log('\nC. 服务端 → 界面（换成亮色主题「典雅蓝」）');
  const lan = p0.uiThemes.find((t) => t.themeName === '典雅蓝');
  check(!!lan, '★ 防空转：内置列表里真有「典雅蓝」');
  await patchPrefs({ uiDayTheme: lan, themeMode: '1' });
  await nav('#/shelf', 5000);
  await waitFor(`!!document.querySelector('.omni-nav')`);
  check((await cssVar('--bg-0')).toUpperCase() === '#F5F5F5', `--bg-0 = #F5F5F5（实得 ${await cssVar('--bg-0')}）`);
  check((await cssVar('--bg-1')).toUpperCase() === '#EEEEEE', `--bg-1 = #EEEEEE（bottomBackground 映射侧栏，实得 ${await cssVar('--bg-1')}）`);
  check(await evaluate(`!document.documentElement.classList.contains('dark')`), 'html.dark 摘掉了（Element Plus 跟着变亮）');
  check(await cssVar('color-scheme') === 'light', 'color-scheme: light');
  check((await cssVar('--text-0')).toUpperCase() === '#1B1E24', '亮底 ⇒ 文字换到亮色那组（深字）');

  /* ---------------- D：界面 → 服务端（点主题 chip，按上游语义回写 themeMode） ---------------- */
  console.log('\nD. 界面 → 服务端（应用夜间主题必须回写 themeMode）');
  await nav('#/settings', 4500);
  await waitFor(`document.querySelectorAll('.theme-chip').length > 0`);
  const clicked = await evaluate(`(() => {
    const el = [...document.querySelectorAll('.theme-chip')].find((x) => /深色（本仓）/.test(x.textContent || ''));
    if (!el) return false;
    el.click();
    return true;
  })()`);
  check(clicked, '★ 防空转：设置页真的点到了「深色（本仓）」chip');
  await sleep(1200); // 等推送
  const p1 = await getPrefs();
  check(p1.themeMode === '2', `应用 isNightTheme=true 的主题 ⇒ themeMode 回写 '2'（实得 ${p1.themeMode}）`);
  check(p1.uiNightTheme.themeName === '深色（本仓）', `夜间槽被写入（实得 ${p1.uiNightTheme?.themeName}）`);
  check(p1.uiNightTheme.backgroundColor === '#0B0D12', '夜间槽的背景色对');

  /* ---------------- E：改色即时生效（不刷新） ---------------- */
  console.log('\nE. 改主色 ⇒ CSS 变量即时变（不刷新）');
  const before = await cssVar('--brand');
  await evaluate(`(() => {
    const el = document.querySelector('.color-item input[type="color"]');
    el.value = '#03A9F4';
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 1;
  })()`);
  await sleep(900);
  const after = await cssVar('--brand');
  check(before.toUpperCase() === '#4F8CFF', `★ 防空转：改前 --brand 是旧值（实得 ${before}）`);
  check(after.toUpperCase() === '#03A9F4', `改后 --brand = #03A9F4（实得 ${after}）`);
  const p2 = await getPrefs();
  check((p2.uiNightTheme.primaryColor ?? '').toUpperCase() === '#03A9F4', '改色也写进了服务端');

  /* ---------------- F：另存命名主题 ---------------- */
  console.log('\nF. 另存命名主题');
  await evaluate(`(() => {
    const inp = document.querySelector('input[placeholder="主题名"]');
    inp.value = '探针主题';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return 1;
  })()`);
  await sleep(200);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /另存/.test(x.textContent || ''));
    b.click();
    return 1;
  })()`);
  await sleep(1200);
  const p3 = await getPrefs();
  const saved = p3.uiThemes.find((t) => t.themeName === '探针主题');
  check(!!saved, '服务端 uiThemes 里出现「探针主题」');
  check((saved?.primaryColor ?? '').toUpperCase() === '#03A9F4', '另存的是**当前**配色（主色 #03A9F4，不是旧值）');
  // 清掉，别污染后续
  await patchPrefs({ uiThemes: p3.uiThemes.filter((t) => t.themeName !== '探针主题') });

  /* ---------------- G：封面分支切换（★ 成对） ---------------- */
  console.log('\nG. 封面：强制默认封面 开 / 关（成对断言）');
  await patchPrefs({ cover: { ...p0.cover, useDefaultCover: false } });
  await nav('#/search', 4500);
  await evaluate(`(() => { const el = [...document.querySelectorAll('.cat-chip')].find((x) => /demo/i.test(x.textContent || '')); if (el) el.click(); return 1; })()`);
  await sleep(700);
  await evaluate(`(() => { const el = document.querySelector('.toolbar.searchbar .kw'); el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent)); b.click(); return 1; })()`);
  check(await waitFor(`document.querySelectorAll('.item-card').length > 0`), '★ 防空转：搜索真的出了结果');
  await sleep(1500); // 等 1×1 PNG 补全回来
  const g0 = await evaluate(`(() => ({
    img: document.querySelectorAll('.item-card .cv-img').length,
    gen: document.querySelectorAll('.item-card .cv-gen').length,
    card: document.querySelectorAll('.item-card').length,
  }))()`);
  check(g0.card > 0 && g0.img > 0, `★ 防空转：真封面路径在走（.cv-img=${g0.img} / 卡片=${g0.card}）`);
  check(g0.gen === 0, `开关关闭 ⇒ 不应出现生成封面（实得 .cv-gen=${g0.gen}）`);

  await patchPrefs({ cover: { ...p0.cover, useDefaultCover: true, coverShowName: true, coverShowAuthor: true } });
  await nav('#/search', 4500);
  await evaluate(`(() => { const el = [...document.querySelectorAll('.cat-chip')].find((x) => /demo/i.test(x.textContent || '')); if (el) el.click(); return 1; })()`);
  await sleep(700);
  await evaluate(`(() => { const el = document.querySelector('.toolbar.searchbar .kw'); el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent)); b.click(); return 1; })()`);
  await waitFor(`document.querySelectorAll('.item-card').length > 0`);
  await sleep(1500);
  const g1 = await evaluate(`(() => ({
    img: document.querySelectorAll('.item-card .cv-img').length,
    gen: document.querySelectorAll('.item-card .cv-gen').length,
    t: document.querySelector('.item-card .cv-gen .t')?.textContent ?? null,
    card: document.querySelector('.item-card .title')?.textContent ?? null,
  }))()`);
  check(g1.img === 0, `强制默认封面 ⇒ 真封面一个不许剩（实得 .cv-img=${g1.img}）`);
  check(g1.gen > 0, `生成封面出现（.cv-gen=${g1.gen}）`);
  check(g1.t !== null && g1.t.length > 0, `生成封面画了书名（实得 ${JSON.stringify(g1.t)}）`);
  check(g1.t !== null && !/[！!？?，,。·「」《》（）()]/.test(g1.t), '标点被去掉（normalizeCoverText：\\p{P}）');

  /* ---------------- H：封面开关逐项生效 ---------------- */
  console.log('\nH. 封面文字开关');
  // ★ themeMode 已被 D 阶段回写成 '2' ⇒ 生效的是夜槽；测「开关本身」就日夜一起设
  await patchPrefs({ cover: { ...p0.cover, useDefaultCover: true, coverShowName: false, coverShowAuthor: false, coverShowNameN: false, coverShowAuthorN: false } });
  await nav('#/search', 4500);
  await evaluate(`(() => { const el = [...document.querySelectorAll('.cat-chip')].find((x) => /demo/i.test(x.textContent || '')); if (el) el.click(); return 1; })()`);
  await sleep(700);
  await evaluate(`(() => { const el = document.querySelector('.toolbar.searchbar .kw'); el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent)); b.click(); return 1; })()`);
  await waitFor(`document.querySelectorAll('.item-card').length > 0`);
  await sleep(1500);
  const h0 = await evaluate(`(() => ({
    gen: document.querySelectorAll('.item-card .cv-gen').length,
    t: document.querySelectorAll('.item-card .cv-gen .t').length,
  }))()`);
  check(h0.gen > 0 && h0.t === 0, '关掉「显示书名」⇒ 生成封面不再画字（但封面还在）');

  /* ---------------- I：默认封面底图 + 壁纸 ---------------- */
  console.log('\nI. 默认封面底图 / 壁纸');
  const dataPng = `data:image/png;base64,${PNG1x1}`;
  await patchPrefs({ cover: { ...p0.cover, useDefaultCover: true, defaultCoverPath: dataPng, defaultCoverDarkPath: dataPng } });
  await nav('#/search', 4500);
  await evaluate(`(() => { const el = [...document.querySelectorAll('.cat-chip')].find((x) => /demo/i.test(x.textContent || '')); if (el) el.click(); return 1; })()`);
  await sleep(700);
  await evaluate(`(() => { const el = document.querySelector('.toolbar.searchbar .kw'); el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent)); b.click(); return 1; })()`);
  await waitFor(`document.querySelectorAll('.item-card').length > 0`);
  await sleep(1200);
  const i0 = await evaluate(`(() => document.querySelector('.item-card .cv-gen')?.style.backgroundImage ?? '')()`);
  check(i0.includes('data:image/png'), `默认封面用上了用户给的底图（实得 ${i0.slice(0, 40)}…）`);

  const wall = { backgroundImgPath: 'data:image/png;base64,' + PNG1x1, backgroundImgBlur: 3 };
  await patchPrefs({ uiDayTheme: { ...lan, ...wall }, uiNightTheme: { ...p1.uiNightTheme, ...wall } });
  await nav('#/shelf', 5000);
  await waitFor(`!!document.querySelector('.omni-nav')`);
  check((await cssVar('--ui-wallpaper')).startsWith('url("data:image/png'), '壁纸变量生效');
  check(await evaluate(`getComputedStyle(document.body, '::before').backgroundImage.includes('data:image/png')`),
    'body::before 真的画出了壁纸（不只是改了变量）');
  check(await cssVar('--ui-wallpaper-blur') === '3px', `模糊半径传到 CSS（实得 ${await cssVar('--ui-wallpaper-blur')}）`);

  /* ---------------- 收尾 ---------------- */
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (consoleWarns.length) console.log('（页面 console.warn 记录：', consoleWarns.slice(0, 3), '）');
  process.exit(fail ? 1 : 0);
}

main()
  .catch((e) => { console.error('异常：', e); process.exit(1); })
  .finally(() => { try { chrome.kill(); } catch { /* */ } });
