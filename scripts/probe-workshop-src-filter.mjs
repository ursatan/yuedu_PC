/**
 * 源筛选的**跨视图保持**与**分类↔分组联动**（2026-09-28 用户实测三条）。
 *
 * 覆盖面（每条都能单独失败）：
 *  ① 规则工坊：筛选框输入的文字，**切走再回来必须还在**（用户：「点书院，再回来会被清空」）；
 *  ② 规则工坊：新增的**分组筛选**同样要跨视图保持，且筛选确实生效；
 *  ③ 源管理：分组下拉 = 与书院/影院/工坊**共用同一个组件**（2026-09-29 用户实测 ①）：
 *     项数/顺序、每项计数、**「未分组」兜底桶**都要与预言机一致，且切源分类后整份清单跟着换
 *     （用户：「点击源分类后，筛选框右侧分类列表未对应切换」）。
 *     其中「**下拉里的计数 == 选中后真能筛出的条数**」是最强的一条口径断言。
 *
 * ★ ③ 的期望值**不取自界面**，而是探针自己去 `/api/sources?kind=…` 算出来（独立预言机）——
 *   否则「界面自己和自己一致」也能过，测不出口径错。
 *
 * 用法（服务端只读用户数据，但仍建议用临时 `YUEDU_DATA_DIR`，源语料照常加载）：
 *   PORT=3407 YUEDU_DATA_DIR=tmp/e2e-x YUEDU_BOOK_DIR=data/sources/book-482 … node server-bundle.mjs
 *   APP=http://127.0.0.1:3407 node scripts/probe-workshop-src-filter.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9243;
const APP = process.env.APP ?? 'http://127.0.0.1:3407';
const KW = process.env.KW ?? '小说';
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
const nav = async (hash, ms = 4200) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
/**
 * **应用内**路由跳转（点侧栏「书院」的真实语义）。
 *
 * ⚠️ 不能用 `Page.navigate` 代替：那是**整页重载**，Pinia 会被重建 ⇒
 * 「切走再回来筛选词还在吗」这个命题被换成了「刷新后还在吗」，测的不是同一件事
 * （第一版就栽在这里：4 条断言全红，而代码是对的）。
 * 改 `location.hash` 是 hash 路由下的同文档跳转 ⇒ 触发 `hashchange` ⇒ vue-router 换页、不重载。
 */
const goto = async (hash, ms = 2500) => {
  await evaluate(`(() => { location.hash = ${JSON.stringify(hash.replace(/^#/, ''))}; return location.hash; })()`);
  await sleep(ms);
};
async function waitFor(fn, ms = 20_000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

/* ---------------- 页面内的小工具（都在 evaluate 里跑） ---------------- */

const JS = {
  /** 源列表条数（工坊是 `.ws-item`；源管理是带 title 的表行） */
  wsCount: `document.querySelectorAll('.ws-item').length`,
  mgrRows: `document.querySelectorAll('table tr[title]').length`,
  wsInput: `document.querySelector('.src-panel .disc-search')`,
  /** Vue 的 v-model 认 `input` 事件；直接赋 value 不触发，必须手动派发 */
  setInput: (sel, v) => `(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return 'no-input';
    el.value = ${JSON.stringify(v)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`,
};

/** 分组下拉：打开 → 读选项 → 选第 n 项（给工坊用，`.sg-*` 由 SourceGroupFilter 渲染） */
const sgOpen = `(() => {
  const b = document.querySelector('.sg-btn');
  if (!b) return 'no-btn';
  b.click();
  return 'ok';
})()`;
const sgOptions = `[...document.querySelectorAll('.sg-menu li')].map((li) => ({
  nm: (li.querySelector('.nm')?.textContent || '').trim(),
  n: Number((li.querySelector('em')?.textContent || '0').trim()),
}))`;
const sgPick = (idx) => `(() => {
  const lis = [...document.querySelectorAll('.sg-menu li')];
  const li = lis[${idx}];
  if (!li) return 'no-li';
  li.click();
  return (li.querySelector('.nm')?.textContent || '').trim();
})()`;
const sgBtnText = `(document.querySelector('.sg-text')?.textContent || '').trim()`;

/**
 * 源管理：分组下拉（2026-09-29 起改用与书院/影院/规则工坊**共用的组件**，
 * 不再是原生 `<select>` ⇒ 选择器按 `.src-group-filter` 作用域限定）。
 *
 * ⚠️ 旧写法是 `.toolbar select[0]`——改成共用组件后，toolbar 里的第一个 `<select>`
 * 变成了「排序」，探针会**静默测错对象**（还能跑出结果、但断言的是无关控件）。
 */
const mgrOpenGroup = `(() => {
  const b = document.querySelector('.src-group-filter .sg-btn');
  if (!b) return 'no-btn';
  b.click();
  return 'ok';
})()`;
const mgrGroupMenu = `(() => {
  const lis = [...document.querySelectorAll('.src-group-filter .sg-menu li')];
  if (!lis.length) return null;
  return lis.map((li) => ({
    nm: (li.querySelector('.nm')?.textContent || '').trim(),
    n: Number((li.querySelector('em')?.textContent || '').trim()),
  }));
})()`;
/** 当前选中的分组名（按钮文案形如「源 · 全部分组」） */
const mgrActiveGroup = `(() => {
  const t = (document.querySelector('.src-group-filter .sg-text')?.textContent || '').trim();
  const i = t.indexOf('·');
  return i >= 0 ? t.slice(i + 1).trim() : t;
})()`;
const mgrPickGroup = (idx) => `(() => {
  const lis = [...document.querySelectorAll('.src-group-filter .sg-menu li')];
  const li = lis[${idx}];
  if (!li) return 'no-li';
  const nm = (li.querySelector('.nm')?.textContent || '').trim();
  li.click();
  return nm;
})()`;
const mgrPickKind = (kind) => `(() => {
  const c = [...document.querySelectorAll('.cat-chip')].find((x) => (x.textContent || '').includes(${JSON.stringify(kind)}));
  if (!c) return 'no-chip';
  c.click();
  return 'ok';
})()`;

/* ---------------- 独立预言机：直接从接口算分组集合 ---------------- */
const groupsOfStr = (g) => String(g ?? '').split(/[,，&]/).map((x) => x.trim()).filter(Boolean);
async function apiGroups(kind) {
  const r = await fetch(`${APP}/api/sources${kind ? `?kind=${kind}` : ''}`);
  const j = await r.json();
  const list = j.sources ?? [];
  const set = new Set();
  let ungrouped = 0;
  for (const s of list) {
    const gs = groupsOfStr(s.group);
    if (!gs.length) ungrouped += 1;
    for (const g of gs) set.add(g);
  }
  return { count: list.length, groups: [...set].sort((a, b) => a.localeCompare(b, 'zh')), ungrouped };
}
/** 打开源管理的分组下拉并取回菜单项（每次都要重新开，选完会收起） */
async function mgrMenu() {
  await evaluate(mgrOpenGroup);
  await sleep(320);
  return (await evaluate(mgrGroupMenu)) ?? [];
}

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

  /* ================= ① 规则工坊：筛选框跨视图保持 ================= */
  console.log('\n【① 规则工坊：筛选框切走再回来要还在】');
  await nav('#/workshop', 5000);
  const total = await waitFor(async () => {
    const n = await evaluate(JS.wsCount);
    return n > 0 ? n : null;
  });
  check(!!total, `工坊源列表已渲染（${total} 条）`);

  const e1 = await evaluate(JS.setInput('.src-panel .disc-search', KW));
  await sleep(500);
  const narrowed = await evaluate(JS.wsCount);
  check(e1 === 'ok' && narrowed > 0 && narrowed < total, `输入「${KW}」后列表收窄：${total} → ${narrowed}`);

  // ⚠️ 用 goto（应用内跳转）而不是 nav（整页重载）—— 见 goto 的注释
  await goto('/discovery/books');
  const onDiscover = await evaluate(`!!document.querySelector('.left-panel')`);
  check(onDiscover, '中间步骤：确实切到了书院（否则下面两条「保持」是空转断言）');
  await goto('/workshop');
  const backVal = await evaluate(`(${JS.wsInput})?.value ?? null`);
  const backCount = await evaluate(JS.wsCount);
  check(backVal === KW, `★ 切走再回来，筛选框仍是「${KW}」（实得 ${JSON.stringify(backVal)}）`);
  check(backCount === narrowed, `★ 列表仍是筛过的 ${narrowed} 条（实得 ${backCount}）`);

  /* ================= ② 规则工坊：分组筛选（新增项）也保持 ================= */
  console.log('\n【② 规则工坊：新增的分组筛选】');
  await evaluate(JS.setInput('.src-panel .disc-search', ''));   // 先清掉关键词，专测分组
  await sleep(400);
  const openOk = await evaluate(sgOpen);
  await sleep(350);
  const opts = await evaluate(sgOptions);
  check(openOk === 'ok' && Array.isArray(opts) && opts.length > 1, `分组下拉打开且有 ${opts?.length ?? 0} 项（含「全部分组」）`);
  const firstGroup = opts?.[1] ?? null;
  const picked = await evaluate(sgPick(1));
  await sleep(500);
  const afterPick = await evaluate(JS.wsCount);
  check(
    !!firstGroup && picked === firstGroup.nm && afterPick === firstGroup.n,
    `★ 选「${firstGroup?.nm}」后列表条数 = 下拉计数（界面 ${afterPick} / 下拉 ${firstGroup?.n}）`,
  );

  await goto('/discovery/books');
  const onDiscover2 = await evaluate(`!!document.querySelector('.left-panel')`);
  check(onDiscover2, '中间步骤：确实切到了书院');
  await goto('/workshop');
  const btnText = await evaluate(sgBtnText);
  const afterBackCount = await evaluate(JS.wsCount);
  check(btnText.includes(firstGroup?.nm ?? '\u0000'), `★ 切回来按钮仍显示「${firstGroup?.nm}」（实得「${btnText}」）`);
  check(afterBackCount === afterPick, `★ 切回来仍是该分组的 ${afterPick} 条（实得 ${afterBackCount}）`);

  /* ================= ③ 源管理：分组下拉（未分组 + 计数 + 分类联动） ================= */
  console.log('\n【③ 源管理：分组下拉要与书院/影院/工坊一致（含「未分组」与每项计数）】');
  const legacy = await apiGroups('legado');
  const mac = await apiGroups('maccms');
  /** 「全部分类」那一档的预言机 —— 必须取**不带 kind** 的全量列表（别漏掉 demo 等其它引擎的源） */
  const all = await apiGroups('');
  console.log(
    `     预言机：全部 ${all.count} 源 / ${all.groups.length} 组 / 未分组 ${all.ungrouped}；` +
    `legado ${legacy.count} 源 / ${legacy.groups.length} 组；maccms ${mac.count} 源 / ${mac.groups.length} 组 / 未分组 ${mac.ungrouped}`,
  );
  check(mac.groups.length !== legacy.groups.length, '两个分类的分组数不同（否则下面的「联动」断言测不出东西）');
  check(all.ungrouped > 0, `语料里确实有「未分组」的源（${all.ungrouped} 个，否则测不到用户报的那条）`);

  await nav('#/source-mgr', 5000);
  const hasBtn = await waitFor(async () => ((await evaluate(`!!document.querySelector('.src-group-filter .sg-btn')`)) ? 'y' : null));
  check(hasBtn === 'y', '源管理页的分组下拉已渲染（共用组件 `.src-group-filter .sg-btn`）');

  // ① 默认（全部分类）：1（全部分组）+ 全部分组名 + （有未分组则 1）
  const menuAll = await mgrMenu();
  const expectCount = 1 + all.groups.length + (all.ungrouped ? 1 : 0);
  check(menuAll[0]?.nm === '全部分组', `第一项是「全部分组」（实得「${menuAll[0]?.nm}」）`);
  check(
    menuAll.length === expectCount,
    `★ 菜单项数 = ${expectCount}（1 全部分组 + ${all.groups.length} 分组 + ${all.ungrouped ? 1 : 0} 未分组），实得 ${menuAll.length}`,
  );
  const lastItem = menuAll[menuAll.length - 1];
  check(
    !all.ungrouped || lastItem?.nm === '未分组',
    `★ 末项是「未分组」（实得「${lastItem?.nm}」）—— 这就是用户报的「少了未分组」`,
  );
  check(
    !all.ungrouped || lastItem?.n === all.ungrouped,
    `「未分组」计数 = ${all.ungrouped}（实得 ${lastItem?.n}）`,
  );
  check(menuAll.every((o) => Number.isFinite(o.n) && o.n > 0), '每一项都带正整数计数（用户报的「每项后面要跟源总数」）');
  check(
    menuAll[0].n === all.count,
    `「全部分组」计数 = 源总数 ${all.count}（实得 ${menuAll[0].n}）`,
  );

  // ② 计数必须等于「选中后真能筛出多少条」—— 最强的口径断言
  const pickIdx = menuAll.findIndex((o) => o.nm === legacy.groups[0]);
  const pickedGroupName = await evaluate(mgrPickGroup(pickIdx));
  await sleep(600);
  const rowsAfterPick = await evaluate(JS.mgrRows);
  check(
    pickedGroupName === menuAll[pickIdx]?.nm && rowsAfterPick === menuAll[pickIdx]?.n,
    `★ 选「${pickedGroupName}」后列表条数 ${rowsAfterPick} = 下拉里的计数 ${menuAll[pickIdx]?.n}`,
  );
  const activeAfterPick = await evaluate(mgrActiveGroup);
  check(activeAfterPick === pickedGroupName, `按钮显示选中的分组（实得「${activeAfterPick}」）`);

  // ③ 切分类 → 清单跟着换（且失效的分组要自动回到「全部分组」）
  const chip = await evaluate(mgrPickKind('maccms'));
  await sleep(800);
  check(chip === 'ok', '点中「maccms」分类 chip');
  const menuMac = await mgrMenu();
  const expectMacCount = 1 + mac.groups.length + (mac.ungrouped ? 1 : 0);
  check(
    menuMac.length === expectMacCount,
    `★ 切到 maccms 后菜单项数 = ${expectMacCount}（1 + ${mac.groups.length} 组 + ${mac.ungrouped ? 1 : 0} 未分组），实得 ${menuMac.length}`,
  );
  const namesMac = menuMac.slice(1).map((o) => o.nm).filter((n) => n !== '未分组');
  const missing = mac.groups.filter((g) => !namesMac.includes(g));
  check(missing.length === 0, `maccms 的分组一个不少（缺：${missing.slice(0, 3).join('/') || '无'}）`);
  const stale = namesMac.filter((g) => !mac.groups.includes(g));
  check(stale.length === 0, `也不再混着别的分类的分组（多余：${stale.slice(0, 3).join('/') || '无'}）`);
  const activeAfterKind = await evaluate(mgrActiveGroup);
  check(
    activeAfterKind === '全部分组',
    `★ 原选中的分组在新分类里不存在 ⇒ 自动回到「全部分组」（实得「${activeAfterKind}」）`,
  );
  const macRows = await evaluate(JS.mgrRows);
  check(macRows === mac.count, `列表条数 = maccms 源数 ${mac.count}（实得 ${macRows}）`);
} catch (e) {
  fail++;
  console.log('  ❌ 探针异常：', e.message);
} finally {
  console.log(`\n===== ${pass} 通过 / ${fail} 失败 =====`);
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
  process.exit(fail ? 1 : 0);
}
