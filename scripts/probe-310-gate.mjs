/**
 * `#310` 源门控 —— 真浏览器端到端探针（临时实例 + CDP，**不依赖真站网络**）
 *
 * 用户原话（2026-10-07）：
 *  ①「对于RSS订阅源，没有发现概念，所以源管理页面，RSS源，后面的发现滑块按钮，取消。」
 *  ②「发现页；源管理禁用的源，不应该出现在发现页源列表；禁用搜索的源/没有搜索规则的源，
 *     发现页也不应提供搜索按钮；禁用搜索的源/没有搜索规则的源，聚合搜索页源列表不应出现。」
 *  ③「禁用，源不可用，发现，搜索都不可用，且不可更改设置；启用了，可以更改发现/搜索是否禁用；
 *     没有相应发现、搜索规则的，滑块按钮自动禁用态；有规则了，可以自主禁用启用；
 *     禁用搜索 ⇒ ……发现页不提供搜索按钮（**源管理页，源列表，单源后的更多按钮还提供**，
 *     可对该源发起搜索）；禁用发现 ⇒ 不出现在发现页源列表，若搜索未禁用，则还可搜索。」
 *
 * 用法：`node scripts/probe-310-gate.mjs`
 * ⚠️ 起临时实例（端口 3410）+ headless chrome（CDP 9265）。全程走**真页面**：
 *    断言都读 DOM 的 class / title / 文本，不用 `getComputedStyle`（本仓探针铁律）。
 *
 * ## 覆盖与不覆盖（如实写清）
 *  · **覆盖**：源管理页（RSS 无发现滑块 / 无规则自动禁用态 / 源禁用不可改设置 / ⋯更多 里 🔍 的门控）、
 *    发现页（禁用源与无发现规则源不入列表；无搜索规则源不给 ⌕ 搜索按钮）。
 *  · **不覆盖（由单测兜）**：聚合搜索与换源搜索的源列表 —— 它们走同一份
 *    `utils/source-gate.ts#searchUsable`，`apps/web/tests/source-gate.test.ts` 已钉真值表；
 *    另 `apps/server/src/__tests__/source-caps.test.ts` 钉 `hasSearch`/`hasExplore` 的算法。
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const REPO = 'F:/yuedu_PC';
const PORT = 3410;
const APP = `http://127.0.0.1:${PORT}`;
const CDP_PORT = 9265;
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);

const RUN_TAG = `yuedu-310-${Date.now() % 100000}`;
const SRC_DIR = path.join(tmpdir(), RUN_TAG + '-sources');
const CMS_DIR = path.join(tmpdir(), RUN_TAG + '-cms');
const DATA_DIR = path.join(tmpdir(), RUN_TAG + '-data');
const KV = path.join(DATA_DIR, 'kv.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (ok, msg, extra = '') => {
  if (ok) { pass++; console.log('  ✅', msg, extra); }
  else { fail++; console.log('  ❌', msg, extra); }
};

/**
 * 六个探针源：覆盖「能力门 × 用户开关 × 源启用」三层的每种组合。
 * ⚠️ 三个必须注意的导入约束（第一版全踩了，导入阶段就失败 ⇒ 后面 28 条断言都是假失败）：
 *  · **legado 源必须有 `bookSourceUrl`**（导入校验器硬性要求，只给 `searchUrl` 会被判「缺少 bookSourceUrl」）；
 *  · **源唯一键 = `bookSourceUrl`/`sourceUrl` 的规范化值** ⇒ 两个 rss 源不能共用同一个 `sourceUrl`
 *    （共用会被判重复而 `skipped`，于是「无搜源」根本没进库）；
 *  · ★ **`detectBookSource` 不认 `exploreUrl`** ⇒ 只写 `exploreUrl`+`ruleExplore` 的「纯发现源」会被判
 *    「不是 Legado 书源」而导入失败。所以「无搜索源」额外带一个 `ruleBookInfo` 让它能被识别
 *    （**这个判定器缺口本身是真缺陷，已另开编号 `#312`，不在本轮修**）。
 */
const S = {
  full: { name: '探针·全能源', kind: 'legado', bookSourceUrl: 'https://s.test/full/', bookSourceName: '探针·全能源', searchUrl: 'https://s.test/?q={{key}}', exploreUrl: 'https://s.test/class', ruleSearch: { bookList: '.i' }, ruleExplore: { bookList: '.i' } },
  noSearch: { name: '探针·无搜索源', kind: 'legado', bookSourceUrl: 'https://s.test/nosearch/', bookSourceName: '探针·无搜索源', exploreUrl: 'https://s.test/class', ruleExplore: { bookList: '.i' }, ruleBookInfo: { name: 'h1@text' } },
  noExplore: { name: '探针·无发现源', kind: 'legado', bookSourceUrl: 'https://s.test/noexplore/', bookSourceName: '探针·无发现源', searchUrl: 'https://s.test/?q={{key}}', ruleSearch: { bookList: '.i' } },
  disabled: { name: '探针·禁用源', kind: 'legado', bookSourceUrl: 'https://s.test/off/', bookSourceName: '探针·禁用源', searchUrl: 'https://s.test/?q={{key}}', exploreUrl: 'https://s.test/class', ruleSearch: { bookList: '.i' }, ruleExplore: { bookList: '.i' } },
  rssOk: { name: '探针·订阅可搜源', kind: 'rss', sourceUrl: 'https://f.test/ok', searchUrl: 'https://f.test/ok?q={{key}}', sortUrl: `甲::https://f.test/a`, ruleArticles: '.item', ruleTitle: 'a@text' },
  rssNoSearch: { name: '探针·订阅无搜源', kind: 'rss', sourceUrl: 'https://f.test/nosearch', sortUrl: `乙::https://f.test/b`, ruleArticles: '.item', ruleTitle: 'a@text' },
};

mkdirSync(SRC_DIR, { recursive: true });
mkdirSync(CMS_DIR, { recursive: true });
mkdirSync(DATA_DIR, { recursive: true });

// ---------- 临时实例（换端口 + 独立 DATA/KV/BOOK/CMS，绝不动用户的 3000） ----------
const srv = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
  cwd: REPO,
  env: {
    ...process.env,
    PORT: String(PORT),
    YUEDU_DATA_DIR: DATA_DIR,
    YUEDU_KV_FILE: KV,
    YUEDU_BOOK_DIR: SRC_DIR,
    YUEDU_CMS_DIR: CMS_DIR,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += String(d); });
srv.stderr.on('data', (d) => { srvLog += String(d); });

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${APP}/api/engines`)).ok) return true; } catch { /* not yet */ }
    await sleep(500);
  }
  return false;
}

// ---------- chrome / CDP ----------
const chrome = spawn(SHELL, [
  `--remote-debugging-port=${CDP_PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1100', 'about:blank',
], { stdio: 'ignore' });
let ws;
let msgId = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => { pending.set(id, { res, rej }); });
}
async function connect() {
  for (let i = 0; i < 40; i++) {
    try { await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`).then((x) => x.json()); break; } catch { await sleep(300); }
  }
  const t = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.rej(new Error(JSON.stringify(m.error))); else p.res(m.result);
    }
  };
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result?.value;
}
let navSeq = 0;
/**
 * 导航到指定 hash 路由。
 * ⚠️ **必须带随机 query 参数**：`Page.navigate` 到「同 URL（含 hash）」不会重载，
 * 而本探针多处依赖「整页重载把浮层/菜单/store 缓存全部复位」（本仓 `#297` 的教训：
 * store 缓存短路 / UI 自收摊会让第二次断言读到上一次的状态）。
 */
async function goto(hash) {
  await send('Page.navigate', { url: `${APP}/?r=${++navSeq}&t=${Date.now()}#${hash}` });
  await sleep(2600);
}

/* ============================ 页面侧取样脚本 ============================ */

/**
 * 源管理页：按源名找行，取三类信息。
 * ⚠️ DOM 结构（读模板确认，不猜）：行内 `<td>` 顺序 =
 *   0 勾选 · 1 名称 · 2 分组 · 3 类型 · 4 启用滑块 · 5 搜索滑块 · 6 发现(滑块或 `—`) · 7 操作
 */
const MGR_ROWS = `(() => {
  const out = {};
  for (const tr of document.querySelectorAll('tbody tr')) {
    const tds = tr.children;
    const name = (tds[1]?.textContent || '').trim();
    if (!name.startsWith('探针·')) continue;
    const pick = (i) => {
      const td = tds[i];
      if (!td) return { kind: 'none' };
      const na = td.querySelector('.switch-na');
      if (na) return { kind: 'na', title: na.getAttribute('title') || '' };
      const sw = td.querySelector('.switch');
      if (!sw) return { kind: 'none' };
      return {
        kind: 'switch',
        on: sw.classList.contains('on'),
        off: sw.classList.contains('off'),
        title: sw.getAttribute('title') || '',
      };
    };
    out[name] = {
      enabled: pick(4),
      search: pick(5),
      explore: pick(6),
      hasMoreBtn: !!tr.querySelector('button[title="更多操作"]'),
    };
  }
  return out;
})()`;

/** 点开某源的「⋯ 更多」，返回菜单项文本 */
const openMore = (name) => `(() => {
  for (const tr of document.querySelectorAll('tbody tr')) {
    const name = (tr.children[1]?.textContent || '').trim();
    if (name !== ${JSON.stringify(name)}) continue;
    tr.querySelector('button[title="更多操作"]')?.click();
  }
  return true;
})()`;
const MENU_ITEMS = `[...document.querySelectorAll('.src-ops-menu .src-ops-mi')].map((b) => (b.textContent || '').trim())`;

/** 发现页源列表：`.src-row` 的**整段文本**（含首字母头像字符）+ 头部是否有 ⌕ 搜索按钮。
 *  ⚠️ 不能 `.split(/\\s+/)[0]` —— 行首是头像字符，切出来是「探」而不是源名（第一版就踩了）。 */
const DISCOVER = `(() => ({
  rows: [...document.querySelectorAll('.src-list .src-row')].map((r) => (r.textContent || '').trim()),
  hasSearchBtn: [...document.querySelectorAll('button')].some((b) => (b.textContent || '').includes('⌕')),
}))()`;

const clickRow = (name) => `(() => {
  const row = [...document.querySelectorAll('.src-list .src-row')].find((r) => (r.textContent || '').includes(${JSON.stringify(name)}));
  if (row) row.click();
  return !!row;
})()`;

try {
  if (!(await waitReady())) throw new Error('临时实例没起来：\n' + srvLog.slice(-1200));

  // ---------- 导入六个源 ----------
  const ids = {};
  for (const [key, src] of Object.entries(S)) {
    const r = await fetch(`${APP}/api/sources/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: JSON.stringify({ ...src, enabled: true }) }),
    }).then((x) => x.json());
    const id = r.results?.[0]?.id ?? r.id ?? null;
    ids[key] = id;
    check(!!id, `导入 ${src.name}`, JSON.stringify(r).slice(0, 120));
  }
  // 断言「服务端算出的能力事实」—— 这是 UI 判据的数据源，先钉住它
  const pub = await fetch(`${APP}/api/sources`).then((x) => x.json());
  const byName = Object.fromEntries((pub.sources ?? []).map((s) => [s.name, s]));
  check(byName['探针·全能源']?.hasSearch === true && byName['探针·全能源']?.hasExplore === true, '服务端：全能源 hasSearch+hasExplore 均 true');
  check(byName['探针·无搜索源']?.hasSearch === false, '服务端：无搜索源 hasSearch=false', JSON.stringify(byName['探针·无搜索源']?.hasSearch));
  check(byName['探针·无发现源']?.hasExplore === false, '服务端：无发现源 hasExplore=false', JSON.stringify(byName['探针·无发现源']?.hasExplore));
  check(byName['探针·订阅可搜源']?.hasSearch === true, '服务端：订阅可搜源 hasSearch=true');
  check(byName['探针·订阅无搜源']?.hasSearch === false, '服务端：订阅无搜源 hasSearch=false（#310 修复点）');
  check(byName['探针·订阅可搜源']?.hasExplore === true, '服务端：订阅源 hasExplore=true（它没有**开关**，不是没有能力）');

  // 禁用源：把 enabled 关掉（走真接口，不直接改文件）
  const st = await fetch(`${APP}/api/sources/${ids.disabled}/state`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }),
  }).then((x) => x.json());
  check(st.state?.enabled === false, '服务端：禁用源 enabled=false');

  await connect();
  await send('Runtime.enable');
  await send('Page.enable');

  /* ======================= 一、源管理页 ======================= */
  console.log('\n【一】源管理页 `#/source-mgr`');
  await goto('/source-mgr');
  const rows = await evaluate(MGR_ROWS);
  check(Object.keys(rows).length === Object.keys(S).length, `6 个探针源都出现在表里（拿到 ${Object.keys(rows).length} 个）`, Object.keys(rows).join(', '));

  // 需求①：RSS 没有发现滑块
  check(rows['探针·订阅可搜源']?.explore?.kind === 'na', '① RSS 源「发现」列是 `—`（无滑块）', JSON.stringify(rows['探针·订阅可搜源']?.explore));
  check(rows['探针·订阅无搜源']?.explore?.kind === 'na', '① RSS 无搜源的「发现」列同为 `—`');
  // 对偶：legado 源必须有真滑块（否则上面那条「全是 —」也能过）
  check(rows['探针·全能源']?.explore?.kind === 'switch', '①【对偶】legado 源的「发现」是真滑块', JSON.stringify(rows['探针·全能源']?.explore));

  // 需求③：没有规则的滑块 = 自动禁用态
  check(rows['探针·无搜索源']?.search?.off === true, '③ 无搜索规则 ⇒ 搜索滑块呈 off（自动禁用态）', JSON.stringify(rows['探针·无搜索源']?.search));
  check((rows['探针·无搜索源']?.search?.title ?? '').includes('未配置搜索规则'), '③ 无搜索规则 ⇒ title 说明原因', rows['探针·无搜索源']?.search?.title);
  check(rows['探针·无发现源']?.explore?.off === true, '③ 无发现规则 ⇒ 发现滑块呈 off');
  check((rows['探针·无发现源']?.explore?.title ?? '').includes('未配置发现规则'), '③ 无发现规则 ⇒ title 说明原因', rows['探针·无发现源']?.explore?.title);
  // 有规则的源滑块是 on 且可点
  check(rows['探针·全能源']?.search?.on === true && rows['探针·全能源']?.search?.off !== true, '③ 有规则 ⇒ 搜索滑块 on 且非 off');

  // 需求③：源禁用 ⇒ 两个滑块都不可改设置（off + title 提示先启用）
  check(rows['探针·禁用源']?.search?.off === true, '③ 源禁用 ⇒ 搜索滑块不可改设置', JSON.stringify(rows['探针·禁用源']?.search));
  check((rows['探针·禁用源']?.search?.title ?? '').includes('已禁用'), '③ 源禁用 ⇒ 搜索滑块 title 说「已禁用…需先启用源」', rows['探针·禁用源']?.search?.title);
  check(rows['探针·禁用源']?.explore?.off === true, '③ 源禁用 ⇒ 发现滑块不可改设置');
  check((rows['探针·禁用源']?.explore?.title ?? '').includes('已禁用'), '③ 源禁用 ⇒ 发现滑块 title 说「已禁用…需先启用源」', rows['探针·禁用源']?.explore?.title);

  // 需求③：⋯更多 里的 🔍 搜索…，门控 = enabled && canSearch（**不看** searchEnabled）
  // ⚠️ 每验一次都**整页重载**：菜单开合是组件局部状态，连续验容易读到上一次的残留（`#297`）
  const menuFor = async (name) => {
    await goto('/source-mgr');
    await evaluate(openMore(name));
    await sleep(450);
    return evaluate(MENU_ITEMS);
  };

  const menuFull = await menuFor('探针·全能源');
  check(menuFull.some((t) => t.includes('🔍')), '③ 全能源的 ⋯菜单 里**有** 🔍 搜索…', JSON.stringify(menuFull));
  // 对偶：菜单确实打开了（有其它项）⇒ 证明「有 🔍」不是空数组的误判
  check(menuFull.length > 0, '③【对偶】全能源的 ⋯菜单 确实打开了（有其它项）', JSON.stringify(menuFull));

  const menuDisabled = await menuFor('探针·禁用源');
  check(!menuDisabled.some((t) => t.includes('🔍')), '③ 禁用源的 ⋯菜单 里**没有** 🔍 搜索…（源不可用）', JSON.stringify(menuDisabled));
  check(menuDisabled.length > 0, '③【对偶】禁用源的 ⋯菜单 确实打开了（有其它项）', JSON.stringify(menuDisabled));

  const menuNoSearch = await menuFor('探针·无搜索源');
  check(!menuNoSearch.some((t) => t.includes('🔍')), '③ 无搜索规则源的 ⋯菜单 里**没有** 🔍 搜索…', JSON.stringify(menuNoSearch));
  check(menuNoSearch.length > 0, '③【对偶】无搜索源的 ⋯菜单 确实打开了', JSON.stringify(menuNoSearch));

  // 需求③最后一句：「禁用搜索 ⇒ …（源管理页、源列表，单源后的更多按钮还提供）」
  // ⇒ 把全能源的 searchEnabled 关掉后，🔍 必须**仍然在**
  await fetch(`${APP}/api/sources/${ids.full}/state`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ searchEnabled: false }),
  });
  const menuSearchOff = await menuFor('探针·全能源');
  check(menuSearchOff.some((t) => t.includes('🔍')), '③ 用户禁用搜索后，源管理页 ⋯菜单 里 🔍 **仍然提供**（用户原话）', JSON.stringify(menuSearchOff));
  // 复原，免得影响后面的发现页断言（发现页的 ⌕ 要能搜的源）
  await fetch(`${APP}/api/sources/${ids.full}/state`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ searchEnabled: true }),
  });

  /* ======================= 二、发现页（书院 / legado） ======================= */
  console.log('\n【二】发现页 `#/discovery/books`（legado）');
  await goto('/discovery/books');
  const dv = await evaluate(DISCOVER);
  const dvNames = JSON.stringify(dv.rows);
  check(dvNames.includes('探针·全能源'), '② 启用 + 有发现规则 ⇒ **在**发现页源列表', dvNames);
  check(!dvNames.includes('探针·禁用源'), '② 源管理禁用的源 ⇒ **不在**发现页源列表', dvNames);
  check(!dvNames.includes('探针·无发现源'), '③ 禁用发现（无 exploreUrl）⇒ **不在**发现页源列表', dvNames);

  // ⌕ 搜索按钮：选中「无搜索规则」的源 ⇒ 不出现
  await evaluate(clickRow('探针·全能源'));
  await sleep(1800);
  const btnFull = await evaluate(DISCOVER);
  check(btnFull.hasSearchBtn === true, '② 选中能搜的源 ⇒ 显示 ⌕ 搜索按钮');

  await evaluate(clickRow('探针·无搜索源'));
  await sleep(1800);
  const btnNoSearch = await evaluate(DISCOVER);
  check(btnNoSearch.hasSearchBtn === false, '② 选中**无搜索规则**的源 ⇒ **不提供** ⌕ 搜索按钮（修复点）');

  /* ======================= 三、发现页（RSS） ======================= */
  console.log('\n【三】发现页 `#/discovery/rss`（订阅）');
  await goto('/discovery/rss');
  const rss = await evaluate(DISCOVER);
  const rssNames = JSON.stringify(rss.rows);
  check(rssNames.includes('探针·订阅可搜源'), '① 订阅源出现在订阅发现页（它没有「发现」开关，但有发现能力）', rssNames);
  check(rssNames.includes('探针·订阅无搜源'), '① 不能搜 ≠ 不能发现：无 searchUrl 的订阅源**仍**在发现页', rssNames);

  // 需求①的回归面：把 rss 的 exploreEnabled 写成 false（模拟历史脏数据）
  // ⇒ 它**不该**从发现页消失（否则界面上没有任何开关能把它恢复）
  await fetch(`${APP}/api/sources/${ids.rssOk}/state`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ exploreEnabled: false }),
  });
  await goto('/discovery/rss');
  const rss2 = await evaluate(DISCOVER);
  check(JSON.stringify(rss2.rows).includes('探针·订阅可搜源'), '①【脏数据】exploreEnabled=false 的订阅源**仍**在发现页（无开关可恢复，不能消失）', JSON.stringify(rss2.rows));

  // ⌕ 门控：订阅可搜源给按钮；订阅无搜源不给
  await evaluate(clickRow('探针·订阅可搜源'));
  await sleep(1800);
  const rssBtnOk = await evaluate(DISCOVER);
  check(rssBtnOk.hasSearchBtn === true, '② 订阅可搜源 ⇒ 给 ⌕ 搜索按钮');
} catch (e) {
  check(false, '探针异常', String(e?.stack ?? e).slice(0, 700));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  try { srv.kill(); } catch { /* ignore */ }
}

console.log(`\n=== #310 门控 UI 探针 ${pass}/${pass + fail} 过 ===`);
if (fail) process.exit(1);
