/**
 * `#165`（书架去掉无确认的直删按钮）+ `#166`（源置顶 / 置底）—— 真浏览器端到端验收。
 *
 * ## 跑法（**三个目录都必须是临时目录** —— 探针会把 `customOrder` 写回源文件！）
 * ```bash
 * # ① 源目录：要有**若干带 exploreUrl 的源**（发现页只列「有发现能力」的源，否则那条断言无从验证）
 * mkdir -p tmp/e2e-166-src tmp/e2e-166-cms
 * node -e "…挑 4 个含 exploreUrl 的最小源复制过去…"
 * # ② ★ CMS 目录也必须复制到临时目录 —— 第一次跑漏了这条，探针把「置顶」写进了
 * #    仓库里的 apps/server/sources/cms/sample-cms.json（`persistSource` 会落盘到配置目录）。
 * cp apps/server/sources/cms/*.json tmp/e2e-166-cms/
 * PORT=3423 YUEDU_DATA_DIR=tmp/e2e-166 YUEDU_BOOK_DIR=tmp/e2e-166-src YUEDU_CMS_DIR=tmp/e2e-166-cms \
 *   node apps/desktop/server-bundle.mjs &
 * APP=http://127.0.0.1:3423 node scripts/probe-165-166-shelf-source-order.mjs
 * ```
 * 跑完记得 `git status` 确认仓库里的源文件**没被改动**（这条是上面那个坑的兜底检查）。
 *
 * ## `#166` 的判据（上游依据）
 * `BookSource.customOrder: Int = 0`（`BookSource.kt:46`），所有源查询 `order by customOrder asc`
 * （`BookSourceDao.kt:27-101`）⇒ **置顶 = 同 kind 内最小值 −1；置底 = 最大值 +1**。
 * 断言落在**三个层面**：DOM 顺序 / 接口返回值 / 服务端真值（`/api/sources` 的 `customOrder`）。
 *
 * ## 防空转（★，两侧都要成立）
 *  · 置顶**必须挑一个「当前不是第一行」的源** —— 否则「点完还在第一行」是假通过；
 *  · 置底同理（挑的不是最后一行）；
 *  · `#165` 不能只验「按钮没了」（删掉整个卡片也满足）⇒ 必须同时验
 *    「管理模式里的删除入口**还在**」。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9273);
const APP = process.env.APP ?? 'http://127.0.0.1:3423';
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
const nav = async (hash, ms = 6000) => {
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

/** 服务端真值：`/api/sources` 里的 customOrder（不依赖 DOM） */
const serverOrders = async () => {
  const j = await fetch(`${APP}/api/sources`).then((r) => r.json());
  return new Map((j.sources ?? []).map((s) => [s.id, { order: s.customOrder ?? 0, kind: s.kind, name: s.name }]));
};

/** 源管理表格里「可见行」的 id 顺序（按 DOM，就是 `shownSources` 渲染出来的顺序） */
const mgrRowIds = () => evaluate(`(() => {
  const rows = [...document.querySelectorAll('.src-table tbody tr, table tbody tr')];
  return rows.map((tr) => (tr.getAttribute('title') || '').split('\\n').pop().trim()).filter(Boolean);
})()`);

/** 发现页左栏 `.src-row` 的顺序（按 DOM）+ 每行是否带置顶按钮 */
const discRows = () => evaluate(`(() => {
  const rows = [...document.querySelectorAll('.src-list .src-row')];
  return rows.map((r) => ({ id: (r.getAttribute('title') || '').trim(), hasPin: !!r.querySelector('.pin') }));
})()`);

const clickMgrBtn = (srcId, glyph) => evaluate(`(() => {
  const rows = [...document.querySelectorAll('table tbody tr')];
  const tr = rows.find((x) => ((x.getAttribute('title') || '').split('\\n').pop() || '').trim() === ${JSON.stringify(srcId)});
  if (!tr) return 'no-row';
  const b = [...tr.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(glyph)});
  if (!b) return 'no-btn';
  b.click();
  return 'ok';
})()`);

async function main() {
  console.log('\n===== #166 · 源管理：置顶 / 置底 =====');
  await nav('#/source-mgr', 6000);
  const ok0 = await waitFor(`document.querySelectorAll('table tbody tr').length >= 3`, 30000, 500);
  const before = await mgrRowIds();
  console.log(`  源管理行（前 5）：${JSON.stringify(before.slice(0, 5))}`);
  check(ok0 && before.length >= 3, `源管理至少 3 行可操作（实际 ${before.length}）`);
  if (before.length < 3) { console.log('  ⚠️ 源太少，无法验证顺序变化 ⇒ 中止'); finish(); return; }

  /* ---------- 置顶 ---------- */
  const pinTarget = before[before.length - 1]; // 最后一行 ⇒ 天然「不是第一行」
  check(pinTarget !== before[0], `★ 防空转：待置顶的源当前**不是**第一行（选的是 ${pinTarget}）`);
  const srvBefore = await serverOrders();
  const orderBefore = srvBefore.get(pinTarget)?.order ?? 0;
  const minBefore = Math.min(...[...srvBefore.values()].filter((v) => v.kind === srvBefore.get(pinTarget)?.kind).map((v) => v.order));

  const r1 = await clickMgrBtn(pinTarget, '⇧');
  check(r1 === 'ok', `点了 ${pinTarget} 的「⇧ 置顶」（${r1}）`);
  await sleep(1500);
  const after = await mgrRowIds();
  check(after[0] === pinTarget, `★ 置顶后它排在**第一行**（实际第一行 = ${after[0]}）`);

  const srvAfter = await serverOrders();
  const orderAfter = srvAfter.get(pinTarget)?.order ?? 0;
  check(
    orderAfter < orderBefore && orderAfter < minBefore,
    `★ 服务端 customOrder 真的变小并且小于原最小值（${orderBefore} → ${orderAfter}，原 min=${minBefore}）`,
  );

  /* ---------- 置底 ---------- */
  const bottomTarget = after[0];
  check(bottomTarget !== after[after.length - 1], `★ 防空转：待置底的源当前**不是**最后一行（选的是 ${bottomTarget}）`);
  const r2 = await clickMgrBtn(bottomTarget, '⇩');
  check(r2 === 'ok', `点了 ${bottomTarget} 的「⇩ 置底」（${r2}）`);
  await sleep(1500);
  const after2 = await mgrRowIds();
  check(after2[after2.length - 1] === bottomTarget, `★ 置底后它排在**最后一行**（实际最后一行 = ${after2[after2.length - 1]}）`);

  console.log('\n===== #166 · 发现页（书院）：置顶 =====');
  await nav('#/discovery/books', 9000);
  const d0 = await discRows();
  console.log(`  发现页源行（前 5）：${JSON.stringify(d0.slice(0, 5))}`);
  check(d0.length >= 3, `发现页左栏至少 3 行（实际 ${d0.length}）`);
  check(d0.every((r) => r.hasPin), `★ 每个源行都有置顶按钮（${d0.filter((r) => r.hasPin).length}/${d0.length}）`);

  const dTarget = d0[d0.length - 1].id; // 最后一行 ⇒ 不是第一行
  check(d0[0].id !== dTarget, `★ 防空转：待置顶的源当前不是第一行（${dTarget}）`);
  const dClick = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.src-list .src-row')];
    const r = rows.find((x) => (x.getAttribute('title') || '').trim() === ${JSON.stringify(dTarget)});
    if (!r) return 'no-row';
    const b = r.querySelector('.pin');
    if (!b) return 'no-pin';
    b.click();
    return 'ok';
  })()`);
  check(dClick === 'ok', `点了发现页里 ${dTarget} 的置顶（${dClick}）`);
  await sleep(2000);
  const d1 = await discRows();
  check(d1[0]?.id === dTarget, `★ 发现页置顶生效：第一行 = ${d1[0]?.id}`);

  console.log('\n===== #165 · 书架：直删按钮已移除，管理模式的删除仍在 =====');
  // 造一本在书架里的书（探针自己建，避免依赖别处残留）
  await fetch(`${APP}/api/user/books`, {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bookUrl: 'probe-165-book', name: '探针书', author: '探针', origin: 'demo', type: 8 }),
  });
  await nav('#/shelf', 6000);
  const shelfOk = await waitFor(`document.querySelectorAll('.book-card').length > 0`, 30000, 500);
  check(shelfOk, '书架卡片渲染出来了（否则下面的断言是空转）');

  const directDel = await evaluate(`document.querySelectorAll('.book-card .nm .rm').length`);
  check(directDel === 0, `★ 书名右侧的「×」直删按钮已移除（.book-card .nm .rm 数量 = ${directDel}）`);

  // ★ 防空转：删的是**入口**，不是**功能** —— 管理模式下必须有带确认的删除
  /**
   * ⚠️ 选择器必须**精确**（踩过）：页面上同时有「⚙ 分组管理」和「⚙ 管理」，
   * 宽匹配 `/管理/` 先命中的是「分组管理」⇒ 点开的是分组浮层、`.pm-btn.danger` 自然是 0，
   * 看起来像「功能丢了」。这里用「以『管理』结尾且不含『分组』」来定位那个开关。
   */
  const entered = await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')]
      .find((x) => /管理$/.test(x.textContent.trim()) && !/分组/.test(x.textContent));
    if (!b) return 'no-btn';
    b.click();
    return 'ok';
  })()`);
  check(entered === 'ok', `进入管理模式（${entered}）`);
  await sleep(900);
  const manageDel = await evaluate(`document.querySelectorAll('.book-card .pm-btn.danger').length`);
  check(manageDel > 0, `★ 防空转：管理模式里的「🗑 删除」**仍然存在**（数量 = ${manageDel}）⇒ 只是去掉重复入口，没丢功能`);

  finish();
}

function finish() {
  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
  process.exitCode = fail ? 1 : 0;
}

(async () => {
  const busy = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true).catch(() => false);
  if (busy) {
    console.error(`CDP 端口 ${PORT} 已被占用（多半是上一次探针留下的孤儿 chrome）。换端口或 taskkill。`);
    process.exit(1);
  }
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
