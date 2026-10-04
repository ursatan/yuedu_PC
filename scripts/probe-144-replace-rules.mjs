/**
 * `#144` 用户全局净化（替换）规则 —— 真浏览器端到端验收。
 *
 * ## 跑法
 * ```bash
 * PORT=3427 YUEDU_DATA_DIR=tmp/e2e-144 YUEDU_BOOK_DIR=tmp/e2e-144-src \
 *   YUEDU_CMS_DIR=tmp/e2e-144-cms node apps/desktop/server-bundle.mjs &
 * APP=http://127.0.0.1:3427 node scripts/probe-144-replace-rules.mjs
 * ```
 * 用**内置 demo 引擎**（`apps/server/src/demo-engine.ts`）：不碰外网、正文稳定 ⇒ 完全确定性。
 * 源目录可以**不存在**（缺源目录是受支持状态；demo 引擎不读源目录）。
 *
 * ## 判据（★ = 防空转）
 *  A 段（设置页）：
 *   A1 新建规则后**列表真的出现这一行**（`data-rr-pattern`）；
 *   A2 ★ **服务端真值**：`GET /api/user/replace-rules` 里真的有它（界面上出现 ≠ 存住了）；
 *   A3 停用 ⇒ 服务端 `isEnabled=false`（只测「界面上变灰」会漏掉没写库的情况）；
 *   A4 删除 ⇒ 服务端**没有**它（只测「行消失」会漏掉本地删了、服务端还在）。
 *  B 段（阅读应用，**决定性**）：
 *   B1 ★ **先记原文**：没有规则时正文必须含「演示正文段落」—— 否则后面「变了」不知道变之前是什么；
 *   B2 ★ 加规则后**重新打开同一章** ⇒ 正文出现「PURIFIED」、且不再含「演示正文段落」；
 *   B3 ★ **防空转（最关键的一条）**：关掉全局开关（`replaceEnableDefault`）后重开该章
 *      ⇒ 正文**回到原文**。没有这条的话，「正文里没有演示正文段落」也可能是
 *      「这一章压根没加载出来 / 选择器抓错了元素」造成的假通过。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9276);
const APP = process.env.APP ?? 'http://127.0.0.1:3427';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 规则替换的目标串与替换结果（demo 引擎正文里**恒定**出现「演示正文段落」） */
const FIND = '演示正文段落';
const REP = 'PURIFIED';

let pass = 0;
let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass++; console.log('  ✅', msg); } else { fail++; console.log('  ❌', msg); }
};

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws;
let msgId = 0;
const pending = new Map();
const consoleLines = [];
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

/** 服务端真值：拉取全部规则（**不**看界面，界面是另一回事） */
async function serverRules() {
  const r = await fetch(`${APP}/api/user/replace-rules`);
  const j = await r.json();
  return (j.rules ?? []);
}

async function putRule(patch) {
  const r = await fetch(`${APP}/api/user/replace-rules`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return r.json();
}

async function delRule(id) {
  const r = await fetch(`${APP}/api/user/replace-rules?id=${encodeURIComponent(String(id))}`, { method: 'DELETE' });
  return r.json();
}

/** 按文本点一个元素（返回 'ok' 或诊断串） */
const clickByText = (sel, text) => evaluate(`(() => {
  const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.trim() === ${JSON.stringify(text)});
  if (!b) return 'no-el:' + [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.textContent.trim()).slice(0, 8).join('/');
  b.click();
  return 'ok';
})()`);

/**
 * 按文本**包含**点（源 chip 的实际文案是「🧪 demo 1」这类带图标与计数的串，
 * 精确匹配会 no-el —— 第一版就撞了；诊断串里带全部候选，便于下次直接看出该匹配什么）。
 */
const clickByTextHas = (sel, text) => evaluate(`(() => {
  const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.includes(${JSON.stringify(text)}));
  if (!b) return 'no-el:' + [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.textContent.trim()).slice(0, 8).join('/');
  b.click();
  return 'ok';
})()`);

/** 打开 demo 源的第一本书的第一章（不联网；照 `probe-146-book-search.mjs` 的同款路径） */
async function openDemoChapter() {
  await nav('#/search', 4000);
  const chip = await clickByTextHas('.cat-chip', 'demo');
  if (chip !== 'ok') return `no-demo-chip(${chip})`;
  await sleep(600);
  await evaluate(`(() => {
    const el = document.querySelector('.toolbar.searchbar .kw');
    el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1;
  })()`);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent));
    b.click(); return 1;
  })()`);
  if (!(await waitFor(`document.querySelectorAll('.item-card').length > 0`, 30000))) return 'no-items';
  await evaluate(`(() => {
    const c = document.querySelectorAll('.item-card')[0];
    const b = [...c.querySelectorAll('.foot button')].find((x) => /详情/.test(x.textContent));
    (b || c.querySelector('.title')).click(); return 1;
  })()`);
  if (!(await waitFor(`!!document.querySelector('.se-mask .rd-ch')`, 30000))) return 'no-toc';
  await evaluate(`(() => { document.querySelector('.se-mask .rd-ch').click(); return 1; })()`);
  if (!(await waitFor(`!!document.querySelector('.rd-content')`, 30000))) return 'no-content';
  await sleep(800);
  return 'ok';
}

/**
 * 重新打开同一章（走 `openChapter` —— 净化就发生在那条路径上）。
 *
 * ⚠️ 用「**↻ 刷新正文**」按钮，不要走目录（踩过两版）：
 * ① 点完一章后目录面板会收起，`.se-mask .rd-ch` 不存在；
 * ② 阅读工具栏（`.rd-toolbar`）里**没有**「目录」按钮（只有 上一章 / 搜索 / 下一章）。
 * 「↻ 刷新正文」按注释就是「走与点目录完全相同的那条路径（`openChapter`）」，且**绕过缓存**
 * （`cache:'refresh'`）⇒ 一定重新跑一遍净化，正是本探针要验的那条。
 */
async function reopenChapter() {
  const clicked = await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /刷新正文/.test(x.textContent));
    if (!b) return 'no-btn:' + [...document.querySelectorAll('.rd-head button, .btn.mini')].map((x) => x.textContent.trim()).slice(0, 8).join('/');
    b.click();
    return 'ok';
  })()`);
  if (clicked !== 'ok') return clicked;
  await sleep(2000);
  if (!(await waitFor(`!!document.querySelector('.rd-content')`, 20000))) return 'no-content';
  await sleep(600);
  return 'ok';
}

/** 当前正文全文（拼起来，避免只抓到第一个段落就下结论） */
const bodyText = () => evaluate(`(() => {
  const c = document.querySelector('.rd-content');
  return c ? c.textContent || '' : null;
})()`);

async function main() {
  console.log('\n===== A. 设置页：规则的增删改（含服务端真值）=====');
  // 清干净，避免上一轮残留影响断言
  for (const r of await serverRules()) await delRule(r.id);

  await nav('#/settings', 5000);
  const toPurify = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => x.textContent.trim() === '净化');
    if (!b) return 'no-nav:' + [...document.querySelectorAll('.settings-nav-item')].map((x) => x.textContent.trim()).join('/');
    b.click();
    return 'ok';
  })()`);
  check(toPurify === 'ok', `设置页有「净化」分区（${toPurify}）`);
  if (toPurify !== 'ok') { finish(); return; }
  await sleep(600);

  const opened = await evaluate(`(() => {
    const b = document.querySelector('[data-rr-new]');
    if (!b) return 'no-btn';
    b.click();
    return 'ok';
  })()`);
  check(opened === 'ok', `点「＋ 新建规则」打开了编辑对话框（${opened}）`);
  // ⚠️ `#260` 起规则编辑是**对话框**（`ReplaceRuleDialog.vue`）：老的 `[data-rr-e-*]` 已不存在
  //    ⇒ 本探针当时随之失效（2026-10-04 修好）。填完必须点 `[data-rr-dlg-save]` 才落库。
  if (!(await waitFor(`!!document.querySelector('[data-rr-dlg]')`, 6000))) {
    check(false, '对话框没弹出来（`[data-rr-dlg]` 不存在）');
    finish();
    return;
  }

  /**
   * 填表单。**用原生 input 事件**（不是直接改 value）：Vue 的 v-bind 只在事件里同步，
   * 直接赋值不会进组件状态 ⇒ 保存时还是空的，而界面上看不出来。
   */
  const fill = (sel, val) => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return 'no-el';
    el.value = ${JSON.stringify(val)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`);
  const f1 = await fill('[data-rr-dlg-name]', '探针规则');
  const f2 = await fill('[data-rr-dlg-pattern]', FIND);
  const f3 = await fill('[data-rr-dlg-replacement]', REP);
  check(f1 === 'ok' && f2 === 'ok' && f3 === 'ok', `填好名称 / 查找 / 替换为（${f1},${f2},${f3}）`);
  await sleep(300);
  const saved = await evaluate(`(() => {
    const b = document.querySelector('[data-rr-dlg-save]');
    if (!b || b.disabled) return 'no-btn-or-disabled';
    b.click();
    return 'ok';
  })()`);
  check(saved === 'ok', `点对话框「保存」（${saved}）`);
  await sleep(900);

  const row = await evaluate(`(() => {
    const r = document.querySelector('[data-rr-row]');
    if (!r) return null;
    return { id: r.dataset.rrRow, on: r.dataset.rrOn, pat: r.querySelector('[data-rr-pattern]')?.textContent ?? '' };
  })()`);
  check(!!row && row.pat === FIND, `A1 列表里出现了这条规则（${JSON.stringify(row)}）`);

  const s1 = await serverRules();
  const hit = s1.find((r) => r.pattern === FIND);
  check(!!hit, `A2 ★ 服务端真的存住了（GET /api/user/replace-rules 命中 ${s1.length} 条里的 pattern=${JSON.stringify(FIND)}）`);
  if (!hit) { finish(); return; }
  const rid = hit.id;

  await evaluate(`(() => { document.querySelector('[data-rr-toggle]').click(); return 1; })()`);
  await sleep(900);
  const s2 = await serverRules();
  check(
    s2.find((r) => r.id === rid)?.isEnabled === false,
    `A3 界面停用后服务端 isEnabled=false（${JSON.stringify(s2.find((r) => r.id === rid)?.isEnabled)}）`,
  );
  await evaluate(`(() => { document.querySelector('[data-rr-toggle]').click(); return 1; })()`);
  await sleep(900);

  // 删掉（confirm 会阻塞 ⇒ 先把 window.confirm 换成直接通过）
  await evaluate(`(() => { window.confirm = () => true; return 1; })()`);
  await evaluate(`(() => { document.querySelector('[data-rr-del]').click(); return 1; })()`);
  await sleep(900);
  const s3 = await serverRules();
  check(!s3.some((r) => r.id === rid), `A4 删除后服务端也没有了（剩 ${s3.length} 条）`);

  /* ---------------- B. 阅读：规则真的作用在正文上 ---------------- */
  console.log('\n===== B. 阅读时应用（决定性 + 成对）=====');

  /**
   * ⚠️ **规则必须走界面建，不能用接口直接 PUT**（踩过：B2 恒红）：
   * 规则列表在**启动时** hydrate 一次；接口直接写服务端，页面内的 store **并不知情**
   * ⇒ `applyContent()` 拿到的是空列表 ⇒ 正文没变化，而服务端明明有数据
   * （这不是产品缺陷 —— 真实用户是在设置页建规则的，界面一保存 store 就有了）。
   */
  async function createRuleViaUi() {
    await nav('#/settings', 3500);
    await evaluate(`(() => {
      const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => x.textContent.trim() === '净化');
      if (b) b.click();
      return 1;
    })()`);
    await sleep(600);
    await evaluate(`(() => { document.querySelector('[data-rr-new]').click(); return 1; })()`);
    if (!(await waitFor(`!!document.querySelector('[data-rr-dlg]')`, 6000))) return null;
    const fill = (sel, val) => evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return 'no-el';
      el.value = ${JSON.stringify(val)};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })()`);
    const fs = [await fill('[data-rr-dlg-name]', '探针·净化'),
      await fill('[data-rr-dlg-pattern]', FIND),
      await fill('[data-rr-dlg-replacement]', REP)];
    if (fs.some((x) => x !== 'ok')) return null;
    await sleep(300);
    await evaluate(`(() => { document.querySelector('[data-rr-dlg-save]').click(); return 1; })()`);
    await sleep(900);
    return (await serverRules()).find((r) => r.pattern === FIND)?.id ?? null;
  }

  /* B1：规则**停用**时必须是原文 —— 先建规则再停用它，保证「同一本书、同一章」只差这一个开关 */
  const ridB = await createRuleViaUi();
  check(ridB !== null, `界面新建规则（id=${ridB}）`);
  await evaluate(`(() => { document.querySelector('[data-rr-toggle]').click(); return 1; })()`);
  await sleep(800);
  check(
    (await serverRules()).find((r) => r.id === ridB)?.isEnabled === false,
    'B0 先把它停用（下面用它测「没启用时是原文」）',
  );

  const openedBook = await openDemoChapter();
  check(openedBook === 'ok', `打开 demo 书的第一章（${openedBook}）`);
  if (openedBook !== 'ok') { finish(); return; }
  const base = await bodyText();
  check(
    !!base && base.includes(FIND) && !base.includes(REP),
    `B1 ★ 没加规则时是原文（含「${FIND}」=${!!base?.includes(FIND)}，不含 ${REP}=${!base?.includes(REP)}）`,
  );

  // 启用规则（走界面 ⇒ store 立刻有它），再刷新正文
  await nav('#/settings', 3500);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => x.textContent.trim() === '净化');
    if (b) b.click();
    return 1;
  })()`);
  await sleep(600);
  await evaluate(`(() => { document.querySelector('[data-rr-toggle]').click(); return 1; })()`);
  await sleep(800);
  const again = await openDemoChapter();
  check(again === 'ok', `重新打开这本书的第一章（${again}）`);
  const after = await bodyText();
  check(
    !!after && after.includes(REP) && !after.includes(FIND),
    `B2 ★ 加规则后正文被净化（含 ${REP}=${!!after?.includes(REP)}，不再含「${FIND}」=${!after?.includes(FIND)}）`,
  );

  /** ★ 防空转：关掉全局开关 ⇒ 必须回到原文 */
  await nav('#/settings', 4000);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => x.textContent.trim() === '净化');
    if (b) b.click();
    return 1;
  })()`);
  await sleep(700);
  const toggled = await evaluate(`(() => {
    const el = document.querySelector('[data-rr-global] input');
    if (!el) return 'no-el';
    el.click();
    return 'ok';
  })()`);
  check(toggled === 'ok', `关掉「正文默认启用净化」（${toggled}）`);
  await sleep(900);

  const back = await openDemoChapter();
  check(back === 'ok', `重开这本书的第一章（${back}）`);
  const off = await bodyText();
  check(
    !!off && off.includes(FIND) && !off.includes(REP),
    `B3 ★★ 防空转：关掉开关后正文回到原文（含「${FIND}」=${!!off?.includes(FIND)}，不含 ${REP}=${!off?.includes(REP)}）`,
  );

  // 收尾：恢复全局开关 + 清掉规则（别把探针状态留在服务端）
  await nav('#/settings', 4000);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => x.textContent.trim() === '净化');
    if (b) b.click();
    return 1;
  })()`);
  await sleep(700);
  await evaluate(`(() => { const el = document.querySelector('[data-rr-global] input'); if (el) el.click(); return 1; })()`);
  await sleep(600);
  for (const r of await serverRules()) await delRule(r.id);
  console.log(`  收尾：全局开关已恢复、规则已清空（剩 ${(await serverRules()).length} 条）`);

  finish();
}

function finish() {
  if (consoleLines.length) {
    console.log('\n----- 页面 console（截前 10 条）-----');
    for (const l of consoleLines.slice(0, 10)) console.log('   ', l);
  }
  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
  process.exitCode = fail ? 1 : 0;
}

(async () => {
  const busy = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true).catch(() => false);
  if (busy) { console.error(`CDP 端口 ${PORT} 已被占用（孤儿 chrome）。换端口或 taskkill。`); process.exit(1); }
  let target;
  for (let i = 0; i < 60; i++) {
    try {
      target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
      if (target?.webSocketDebuggerUrl) break;
    } catch { /* 还没起来 */ }
    await sleep(500);
  }
  if (!target?.webSocketDebuggerUrl) { console.error('连不上 CDP'); process.exit(1); }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
    if (m.method === 'Runtime.consoleAPICalled') {
      const txt = (m.params?.args ?? []).map((a) => String(a.value ?? a.description ?? '')).join(' ');
      if (txt) consoleLines.push(`[${m.params.type}] ${txt.slice(0, 200)}`);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params?.exceptionDetails ?? {};
      const desc = String(d.exception?.description ?? d.text ?? '').split('\n').slice(0, 3).join(' | ');
      consoleLines.push(`[exception] ${desc.slice(0, 240)}`);
      return;
    }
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
