/**
 * `#164` 阅读样式全面化 + 每本覆盖 —— 真浏览器端到端验收。
 *
 * ## 为什么必须有这一条（单测锁不住的那一段）
 * `#145` 的排版设置里，「段距 / 首行缩进」两项**在界面上改了没反应**，而且不报错、控制台干净：
 * 根因是 `.rd-content p` 在样式表里有**两条同权重规则**，后一条硬编码 `margin:0 0 14px; text-indent:2em`，
 * 把 `--rd-ps` / `--rd-indent` 整个压掉。当时的单测（只验函数输出）与探针（只验 4 档颜色 + 同步）
 * **都没有断言「排版真的生效」** ⇒ 只有读**计算样式**才能发现。本探针就是补这一环。
 *
 * ## 跑法（**必须指临时数据目录**，探针会改 prefs / 改书架里那本书的覆盖）
 * ```bash
 * mkdir -p tmp/e2e-164-empty
 * PORT=3422 YUEDU_DATA_DIR=tmp/e2e-164 YUEDU_BOOK_DIR=tmp/e2e-164-empty \
 *   node apps/desktop/server-bundle.mjs &
 * APP=http://127.0.0.1:3422 node scripts/probe-164-read-style.mjs
 * ```
 * ★ `YUEDU_BOOK_DIR` 指到**空目录** ⇒ 只加载「演示源」⇒ 搜索既快又确定（不联网、不看站点脸色）。
 *
 * ## 阶段（★ = 防空转对子，两侧都要成立才算过）
 *  A. **★ 契约真的上服务端**：`GET /api/user/prefs` 必须带 `paddingTop` / `bgStr` / `underlineMode` /
 *     `titleMode`。没有它们，后面全在测不存在的东西。
 *  B. **★ 段距真的进 CSS**：设 25 ⇒ `.rd-content p` 的 `margin-bottom` === `25px`
 *     （这一条同时是 `#145` 那个 bug 的**回归锁**：被压掉时算出来是 `14px`）。
 *  C. **★ 缩进真的进 CSS**：设「无缩进」⇒ `text-indent` === `0px`（被压掉时恒为 `2em`）。
 *  D. 正文边距 44 ⇒ `.rd-content` 的 `padding-left` === `44px`。
 *  E. 字号 30 ⇒ `.rd-content` 的 `font-size` === `30px`。
 *  F. **★ 下划线成对**：mode=1 ⇒ `text-decoration-line` 含 `underline`；mode=0 ⇒ `none`。
 *  G. 背景 + 透明度：`#112233` + 50 ⇒ `background-color` 是 `rgba(17, 34, 51, 0.5)`。
 *  H. **★ 标题成对**：mode=2 ⇒ `.rd-book-title` 的 `display` 是 `none`；mode=3 ⇒ `text-align: right`。
 *  I. **★ 夜间槽真的按主题取色**（锁一个真 bug）：`themeMode:'2'` ⇒ 正文色 === `textColorNight`
 *     （第一版实现三个槽都读白天那组键 ⇒ 夜间配色设置**整体失效**且不报错）。
 *  J. **★ 每本覆盖成对**：在阅读界面的「样式」tab 里把字号改成 40 ⇒ 立刻 40px；
 *     再点「恢复跟随全局」⇒ 回到全局值。**只测「改了生效」会漏掉「覆盖永久粘住、退不回全局」**。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

/**
 * CDP 端口 —— **可配**，且默认值每次换一个不常用的号。
 *
 * ⚠️ 为什么做成可配（踩过）：上一轮探针被 `timeout` 杀掉时，SIGTERM **不会执行 `finally` 里的
 * `chrome.kill()`** ⇒ 孤儿 `chrome-headless-shell` **继续占着这个端口**；
 * 下一次跑，`/json/list` 拿到的是**那个孤儿实例的陈旧页面**，于是所有 `evaluate` 都对着
 * 一个没有应用的空白页跑 ⇒ **挂死**（日志一片空白，看起来像产品坏了）。
 * 换端口 / 先清孤儿都能解；探针里两件事都做：端口可配 + 起 chrome 前先探一次端口是否已被占。
 */
const PORT = Number(process.env.CDP_PORT ?? 9271);
const APP = process.env.APP ?? 'http://127.0.0.1:3422';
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

const getPrefs = () => fetch(`${APP}/api/user/prefs`).then((r) => r.json());
const patchPrefs = (b) =>
  fetch(`${APP}/api/user/prefs`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b),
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
const nav = async (hash, ms = 7000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(expr, ms = 40000, step = 500) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 页面切换中 */ }
    await sleep(step);
  }
  return false;
}

/** 读某个元素的计算样式（**只看算出来的值** —— 这正是「变量有没有被消费」的判据） */
const cs = (sel, prop) =>
  evaluate(`(() => {
    const e = document.querySelector(${JSON.stringify(sel)});
    if (!e) return null;
    return getComputedStyle(e)[${JSON.stringify(prop)}];
  })()`);

/** 打开搜索页 → 搜索 → 点第一张卡 → 点目录第一项进正文 */
async function openFirstBookToRead() {
  console.log('    · nav #/search …');
  await nav('#/search', 6500);
  const kwSet = await evaluate(`(() => {
    const el = document.querySelector('.toolbar.searchbar .kw');
    if (!el) return 'no-kw';
    el.value = '测试';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`);
  console.log(`    · 填关键词=${kwSet}，点搜索…`);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent));
    if (b) b.click(); return 1;
  })()`);
  const got = await waitFor(`document.querySelectorAll('.item-card').length > 0`, 45000, 1000);
  console.log(`    · 卡片出现=${got}`);
  if (!got) return { ok: false, why: '搜索无结果（源池里可能没有演示源）' };
  await sleep(800);
  /**
   * ⚠️ 点**卡片根节点**不会开详情（没有处理器）—— 必须点 `.foot` 里的「详情」按钮
   * （或退到 `.title`）。这条照抄 `probe-147` 里已经跑通的那一份，别自己发明。
   */
  const clicked = await evaluate(`(() => {
    const card = document.querySelectorAll('.item-card')[0];
    if (!card) return 'no-card';
    card.scrollIntoView({ block: 'center' });
    const b = [...card.querySelectorAll('.foot button')].find((x) => /详情/.test(x.textContent));
    const t = b || card.querySelector('.title');
    if (!t) return 'no-target';
    t.click();
    return b ? 'detail-btn' : 'title';
  })()`);
  console.log(`    · 点卡片=${clicked}`);
  const detailOk = await waitFor(`document.querySelector('.se-mask .rd-toc') !== null`, 30000, 500);
  console.log(`    · 详情浮层=${detailOk}`);
  if (!detailOk) return { ok: false, why: '详情浮层没出现' };
  /**
   * ⚠️ 必须**等目录行真的渲染出来**再点（踩过）：`.rd-toc` 容器在**乐观填充**阶段就存在
   * （标题+「目录（0 章）」），此时 `.rd-ch` 还是 0 个 ⇒ 点了个空、后续全红。
   * 这只是探针的竞态，不是产品问题 —— 与 `probe-147` 里那条「等真实 detail 响应」同一个坑。
   */
  const tocReady = await waitFor(`document.querySelectorAll('.se-mask .rd-toc .rd-ch').length > 0`, 40000, 400);
  const rows = await evaluate(`(() => {
    const list = [...document.querySelectorAll('.se-mask .rd-toc .rd-ch')];
    const t = list.find((x) => !x.classList.contains('rd-vol'));
    if (t) t.click();
    return list.length;
  })()`);
  console.log(`    · 目录就绪=${tocReady} 行=${rows}，等正文…`);
  if (!tocReady) return { ok: false, why: '目录行一直是 0（detail 响应没到 / 目录为空）' };
  const readOk = await waitFor(`document.querySelector('.se-mask .rd-content') !== null`, 30000, 500);
  console.log(`    · 正文区=${readOk}`);
  return { ok: readOk, why: readOk ? '' : '正文区没出现' };
}

/** 让界面重新读一遍 prefs：整页刷新后再打开同一本书（store 不会自动跟随外部 PATCH） */
async function reloadAndOpen() {
  const r = await openFirstBookToRead();
  if (!r.ok) throw new Error('进入阅读界面失败：' + r.why);
}

/**
 * 上游 `Config()` 的默认值（探针**开头先显式复位**再断言）。
 *
 * ⚠️ 为什么必须先复位：本探针会改 prefs，而**中途被打断**（超时 / Ctrl-C）会留下脏状态。
 * 第一版直接断言「默认值」⇒ 第二次跑必红，而且**红的是探针自己**、看起来却像产品坏了。
 * 复位后本探针**可重复运行**，也让「A 段断言默认值」这件事重新变得有意义。
 */
const DEFAULTS = {
  textSize: 20, titleSize: 0, textBold: 0, letterSpacing: 0.1, lineSpacingExtra: 12,
  paragraphSpacing: 2, paragraphIndent: '　　', textFont: '', titleFont: '',
  bgStr: '#EEEEEE', bgStrNight: '#000000', bgStrEInk: '#FFFFFF', bgAlpha: 100,
  textColor: '#3E3D3B', textColorNight: '#ADADAD', textColorEInk: '#000000',
  textAccentColor: '#E53935', textAccentColorNight: '#FE4D55', textAccentColorEInk: '#000000',
  paddingTop: 6, paddingLeft: 16, paddingRight: 16, paddingBottom: 6,
  titleMode: 0, titleColor: null, titleTopSpacing: 0, titleBottomSpacing: 0, titleLineSpacingExtra: 0,
  underlineMode: 0, underlineColor: null, underlineWidth: 1, underlineDistance: 4,
  underlineBodyEnabled: true, underlineTitleEnabled: true,
  themeMode: '0',
};

/**
 * **把状态复位到「干净」** —— 本探针可以反复跑（前两版都不行，各踩了一次）：
 *  1. 浏览器的 `localStorage`：里面有 `yuedu-bookshelf` 等**本地缓存**。服务端书架被清空后，
 *     启动时的「一次性搬迁」会把本地缓存**搬回服务端**，于是「书不在书架」这个前提永远不成立。
 *  2. 服务端书架：`DELETE /api/user/books`。
 * 顺序不能反：先清本地，再清服务端，这样启动时两处都是空的。
 */
async function resetState() {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}` });
  await sleep(3000);
  const cleared = await evaluate(`(() => { const n = localStorage.length; localStorage.clear(); return n; })()`);
  const listed = await fetch(`${APP}/api/user/books`).then((r) => r.json()).catch(() => []);
  const books = Array.isArray(listed) ? listed : (listed.books ?? []);
  for (const b of books) {
    await fetch(`${APP}/api/user/books?bookUrl=${encodeURIComponent(String(b.bookUrl ?? ''))}`, { method: 'DELETE' });
  }
  console.log(`  · 复位：清掉 localStorage ${cleared} 项、服务端书架 ${books.length} 本`);
}

async function main() {
  /* ---------- 0. 复位（幂等；理由见 resetState 注释） ---------- */
  console.log('\n===== 0. 复位 =====');
  await resetState();

  /* ---------- A. ★ 契约真的上服务端（防空转） ---------- */
  console.log('\n===== A. 契约上服务端（防空转）=====');
  await patchPrefs(DEFAULTS); // 复位（可重复跑；理由见 DEFAULTS 注释）
  const p0 = await getPrefs();
  for (const k of ['paddingTop', 'bgStr', 'textColorNight', 'underlineMode', 'titleMode', 'titleColor']) {
    check(k in p0, `prefs 里有 ${k}`);
  }
  check(p0.paddingTop === 6 && p0.underlineMode === 0, `默认值来自上游（paddingTop=${p0.paddingTop}, underlineMode=${p0.underlineMode}）`);

  /* ---------- B~I. 一次 PATCH 设成「非默认且特征明显」的一组值 ---------- */
  console.log('\n===== B~I. 样式真的进 CSS =====');
  const ON = {
    paragraphSpacing: 25,
    paragraphIndent: '',
    paddingLeft: 44,
    paddingTop: 2,
    textSize: 30,
    underlineMode: 1,
    underlineWidth: 3,
    underlineDistance: 6,
    underlineColor: null,
    // ★ **两个槽都设成不同值**，再断言「生效的是**夜间**那个」
    //   —— 这一条同时锁住「槽互不串」（第一版实现三个槽都读 `bgStr`，两值相同就看不出来）
    bgStr: '#445566', // 白天
    bgStrNight: '#112233', // 夜间（下面 themeMode='2' ⇒ 应该用这个）
    bgAlpha: 50,
    titleMode: 3,
    titleColor: '#00ff00',
    themeMode: '2', // 夜间 ⇒ 正文色应取 textColorNight
    textColorNight: '#ABABAB',
  };
  await patchPrefs(ON);
  await reloadAndOpen();

  const mb = await cs('.se-mask .rd-content p', 'marginBottom');
  check(mb === '25px', `★ 段距真的进 CSS：margin-bottom = ${mb}（被硬编码压掉时会是 14px）`);

  const ti = await cs('.se-mask .rd-content p', 'textIndent');
  check(ti === '0px', `★ 缩进真的进 CSS：text-indent = ${ti}（被压掉时恒为 2em）`);

  const pl = await cs('.se-mask .rd-content', 'paddingLeft');
  check(pl === '44px', `正文边距：padding-left = ${pl}`);

  const fs = await cs('.se-mask .rd-content', 'fontSize');
  check(fs === '30px', `字号：font-size = ${fs}`);

  const td = await cs('.se-mask .rd-content p', 'textDecorationLine');
  check(String(td).includes('underline'), `★ 下划线开了：text-decoration-line = ${td}`);
  const tds = await cs('.se-mask .rd-content p', 'textDecorationStyle');
  check(tds === 'solid', `下划线样式 = ${tds}`);

  const bg = await cs('.se-mask .rd-content', 'backgroundColor');
  check(
    /rgba\(17,\s*34,\s*51,\s*0?\.5\)/.test(String(bg)),
    `★ 背景取**夜间槽** + 透明度：background-color = ${bg}（应为 bgStrNight #112233 @50%，而不是白天的 #445566）`,
  );

  const disp = await cs('.se-mask .rd-book-title', 'display');
  const align = await cs('.se-mask .rd-book-title', 'textAlign');
  check(align === 'right' && disp !== 'none', `★ 标题居右：display=${disp} text-align=${align}`);

  const fg = await cs('.se-mask .rd-content', 'color');
  const diagPrefs = await getPrefs();
  // 决定性读数：模板会把「当前生效的配色槽」写成 class `rd-theme-<day|night|eink>`
  // ⇒ 直接看 class 就知道槽选对没有，不必从颜色反推。
  const diagCls = await evaluate(`document.querySelector('.se-mask .rd-content')?.className ?? ''`);
  const diagInlineColor = await evaluate(
    `(() => { const e = document.querySelector('.se-mask .rd-content'); return e ? JSON.stringify({ color: e.style.color, background: e.style.background }) : ''; })()`,
  );
  console.log(
    `    · 诊断：服务端 themeMode=${JSON.stringify(diagPrefs.themeMode)} textColorNight=${JSON.stringify(diagPrefs.textColorNight)}` +
      `\n      元素 class=${JSON.stringify(diagCls)}` +
      `\n      内联 颜色/背景=${diagInlineColor}`,
  );
  check(/171,\s*171,\s*171/.test(String(fg)), `★ 夜间槽取色：正文色 = ${fg}（应等于 textColorNight #ABABAB）`);

  /* ---------- F/H 的反向：关掉之后必须真的关掉 ---------- */
  console.log('\n===== 反向：关掉必须真的关掉 =====');
  await patchPrefs({ underlineMode: 0, titleMode: 2 });
  await reloadAndOpen();
  const td0 = await cs('.se-mask .rd-content p', 'textDecorationLine');
  check(td0 === 'none', `★ 下划线关了：text-decoration-line = ${td0}`);
  const disp0 = await cs('.se-mask .rd-book-title', 'display');
  check(disp0 === 'none', `★ 标题隐藏：display = ${disp0}`);

  /* ---------- J. ★ 每本覆盖（走界面，成对） ---------- */
  console.log('\n===== J. 每本覆盖（阅读界面的「样式」tab）=====');
  const globalFs = await cs('.se-mask .rd-content', 'fontSize');
  /**
   * ⚠️ 「样式」是**侧滑浮层里的 tab** ⇒ 必须先开侧栏。
   * 开侧栏的按钮是顶栏 `.se-head` 里的「☰ 目录」，**不在** `.rd-toolbar` 里
   * （`.rd-toolbar` 是正文上方的「上一章 / A- / A+ / 日间 / 下一章」那条）—— 第一版选错了容器，
   * 结果 click 打空、面板从没打开，四个断言一起红，看起来像「功能没做」。
   */
  const openSide = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /目录/.test(x.textContent));
    if (!b) return 'no-open-btn';
    b.click();
    return 'ok';
  })()`);
  console.log(`    · 开侧栏=${openSide}`);
  await sleep(800);
  const tabInfo = await evaluate(`(() => {
    const tabs = [...document.querySelectorAll('.se-mask .rd-side-tab')].map((x) => x.textContent.trim());
    const b = [...document.querySelectorAll('.se-mask .rd-side-tab')].find((x) => /样式/.test(x.textContent));
    if (b) b.click();
    return { tabs, clicked: !!b };
  })()`);
  console.log(`    · 侧栏 tab=${JSON.stringify(tabInfo)}`);
  await sleep(900);
  const panelThere = await evaluate(`document.querySelector('.se-mask .rsp') !== null`);
  check(panelThere, '「样式」面板出现了');

  /** 在面板里设「正文字号」 */
  const setFontSize = (v) => evaluate(`(() => {
    const rows = [...document.querySelectorAll('.se-mask .rsp .setting-row')];
    const row = rows.find((r) => /正文字号/.test(r.querySelector('.setting-info b')?.textContent ?? ''));
    if (!row) return 'no-row';
    const inp = row.querySelector('input[type=number]');
    if (!inp) return 'no-input';
    inp.value = ${JSON.stringify(String(v))};
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return inp.disabled ? 'disabled' : 'ok';
  })()`);

  /* ---------- J-1. ★ 书**不在书架**时：如实提示 + 控件禁用（不许偷偷写、也不许偷偷入架） ---------- */
  const blockedInfo = await evaluate(`(() => {
    const hint = document.querySelector('.se-mask .rsp .rsp-hint');
    const inp = [...document.querySelectorAll('.se-mask .rsp input[type=number]')][0];
    return { hint: (hint?.textContent ?? '').trim().slice(0, 40), disabled: !!inp?.disabled };
  })()`);
  check(
    blockedInfo.disabled && /不在书架|加入书架/.test(blockedInfo.hint),
    `★ 书不在书架 ⇒ 面板如实说明并禁用（hint=${JSON.stringify(blockedInfo.hint)} disabled=${blockedInfo.disabled}）`,
  );

  /* ---------- J-2. 加进书架后再改：覆盖必须生效，且**能退回全局** ---------- */
  const joined = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.se-mask .se-head button')].find((x) => /加入书架/.test(x.textContent));
    if (!b) return 'no-btn';
    b.click();
    return 'ok';
  })()`);
  console.log(`    · 点「加入书架」=${joined}`);
  await sleep(800);
  const confirmed = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.add-shelf button, .ats-actions button, button')]
      .find((x) => /确认加入/.test(x.textContent));
    if (!b) return 'no-confirm';
    b.click();
    return 'ok';
  })()`);
  console.log(`    · 确认加入=${confirmed}`);
  await sleep(1200);

  const setTo40 = await setFontSize(40);
  check(setTo40 === 'ok', `入架后在面板里把字号改成 40（${setTo40}）`);
  await sleep(900);
  const overFs = await cs('.se-mask .rd-content', 'fontSize');
  check(overFs === '40px', `★ 本书覆盖生效：font-size = ${overFs}（全局是 ${globalFs}）`);

  const restored = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.se-mask .rsp button')].find((x) => /恢复跟随全局/.test(x.textContent));
    if (!b) return 'no-btn';
    b.click();
    return 'ok';
  })()`);
  check(restored === 'ok', `点了「恢复跟随全局」（${restored}）`);
  await sleep(900);
  const backFs = await cs('.se-mask .rd-content', 'fontSize');
  check(backFs === globalFs, `★ 覆盖能退回去：font-size 回到 ${backFs}（= 全局 ${globalFs}）`);

  /* ---------- 收尾：还原成默认（同一份 DEFAULTS，开头结尾都用它，别写两份） ---------- */
  await patchPrefs(DEFAULTS);
  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
  process.exitCode = fail ? 1 : 0;
}

(async () => {
  /**
   * ★ 前置闸门：端口已被占 ⇒ **立刻退出并说明**，不要连上去。
   * 连上去会拿到别人（通常是上次被 kill 的孤儿实例）的陈旧页面，然后所有断言都在测一个空白页
   * —— 表现为**挂死 + 日志空白**，最坏的一种失败（看不出在测什么）。
   */
  const busy = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true).catch(() => false);
  if (busy) {
    console.error(
      `CDP 端口 ${PORT} 已被占用（多半是上一次探针被 kill 后留下的孤儿 chrome-headless-shell）。\n` +
        `处置：taskkill /PID <PID> /F（PID 从 \`netstat -ano | findstr :${PORT}\` 拿），` +
        `或换一个端口：CDP_PORT=9272 node scripts/probe-164-read-style.mjs`,
    );
    process.exit(1);
  }

  /**
   * 连 CDP。
   *
   * ⚠️ **两处必须照 `probe-147-ui-toc-error.mjs` 的写法，别自己改**（2026-09-30 踩了 40 分钟）：
   *  ① Node ≥22 的**全局 `WebSocket`** 是 **EventTarget**，只有 `onopen`/`onmessage`/`onerror`，
   *     **没有 `.on()`**。写成 `ws.on('open', …)` 会抛 `TypeError`，而它又落在「等 chrome 起来」的
   *     `try/catch` 里 ⇒ **被静默吞掉**；`ws` 此时已赋值 ⇒ `if (!ws)` 判否 ⇒ 继续跑，
   *     但**响应监听器从没装上** ⇒ 每条 `send()` 都发得出去、`pending` **永不 resolve** ⇒
   *     表现为**挂在第一个 CDP 命令上、日志一片空白**（看着像产品坏了）。
   *  ② 用它自己的 `?about:blank` 目标（`PUT /json/new`），并在开跑前 `Runtime.enable` + `Page.enable`
   *     —— 少了 `Page.enable`，`Page.navigate` 在 `--headless=old` 下会**不回响应**（同一类挂死）。
   */
  let target;
  for (let i = 0; i < 60; i++) {
    try {
      target = await (
        await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })
      ).json();
      if (target?.webSocketDebuggerUrl) break;
    } catch { /* 还没起来 */ }
    await sleep(500);
  }
  if (!target?.webSocketDebuggerUrl) { console.error('连不上 CDP'); process.exit(1); }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error)));
      else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  try {
    await main();
  } catch (e) {
    console.error('\n探针异常：', e);
    process.exitCode = 1;
  } finally {
    try { chrome.kill(); } catch { /* ignore */ }
  }
})();
