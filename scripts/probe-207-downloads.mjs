/**
 * `#207` **整本下载管理** —— 浏览器级端到端验收。
 *
 * ## 跑法（必须指**临时实例**：会写 IndexedDB 缓存与任务）
 * ```bash
 * cd /f/yuedu_PC
 * CODEBUDDY_SAFE_DELETE_ENABLED=0 pnpm --filter @yuedu/web build
 * PORT=3418 YUEDU_DATA_DIR=tmp/e2e-207 YUEDU_WEB_DIST=apps/web/dist node apps/desktop/server-bundle.mjs &
 * APP=http://127.0.0.1:3418 node scripts/probe-207-downloads.mjs
 * ```
 *
 * ## 关键的确定性手段
 * 「下载」本质上要打真实站点 ⇒ **非确定性**（源站抖一下用例就红）。
 * 这里用 CDP `Fetch` 域把 `POST /api/run` **就地补全**成假响应（detail / content 两种 action），
 * 于是「目录几章、哪一章失败、每章多慢」完全可控 —— 与 `#163` 探针补图的套路一致。
 * ⇒ 探针**不依赖任何外网源**，也不依赖服务端里有没有装源。
 *
 * ## 阶段（各自能独立失败；★ = 防空转）
 *  A 页面：下载管理页渲染（标题 / 摘要 / 并发选择 / 空态）+ 侧栏导航项可点
 *  B ★★ 整本下载：10 章（12 行目录里有 2 行卷）跑完 ⇒ `done === total === 10` 且真的写进了 IndexedDB
 *  C ★ 暂停/继续：暂停后进度**不再增长**（防空转：先证明没暂停时是在增长的），继续后跑完
 *  D 失败与「重试失败」：一章恒失败 ⇒ `error` + 失败 1；修好后重试 ⇒ `done`
 *  E 刷新恢复：下载中刷新 ⇒ 状态落成「已暂停」且队列保留，继续后跑完
 *  F 阅读器接入：「⬇ 缓存」对话框里有「下载管理」按钮且能跳过去
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const CDP_PORT = Number(process.env.CDP_PORT ?? 9370);
const APP = process.env.APP ?? 'http://127.0.0.1:3418';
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

/** 假源：12 行目录，其中第 1、7 行是**卷**（没有正文页）⇒ 应下载 10 章 */
const CHS = Array.from({ length: 12 }, (_, i) => ({ title: `第${i + 1}章`, payload: { i } }));
CHS[0].isVolume = true;
CHS[6].isVolume = true;
const SRC = 'probe-src';
const KEY_A = `${SRC}|{"bookUrl":"probe-a"}`;
const KEY_B = `${SRC}|{"bookUrl":"probe-b"}`;

/** 假源的运行时行为（探针自己改：延迟 / 哪几章失败） */
const FAKE = { delayMs: 0, fail: new Set() };

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${CDP_PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result?.value;
}
const nav = async (hash, ms = 3000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(fn, ms = 30_000, step = 200) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}
const clickText = (scope, re) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(scope)})]
    .find((x) => new RegExp(${JSON.stringify(re)}).test((x.textContent || '')));
  if (!el) return 'not-found';
  el.click();
  return 'ok';
})()`);
/** 读下载任务（只取可序列化的字段，别把 Vue proxy 直接抛回来） */
const dlTasks = () => evaluate(`(() => {
  const st = window.__pinia._s.get('downloads');
  if (!st) return null;
  return JSON.stringify(st.tasks.map((t) => ({
    key: t.key, state: t.state, done: t.done, total: t.total,
    failed: t.failed, skipped: t.skipped, pending: t.pending.length,
  })));
})()`).then((s) => (s ? JSON.parse(s) : null));
const taskOf = async (key) => (await dlTasks())?.find((t) => t.key === key) ?? null;

/* ---------------- `/api/run` 就地补全（不联网、确定性） ---------------- */
async function onRequestPaused(m) {
  const { requestId, request } = m.params;
  const url = String(request?.url ?? '');
  const finish = (code, payload) => send('Fetch.fulfillRequest', {
    requestId,
    responseCode: code,
    responseHeaders: [{ name: 'content-type', value: 'application/json' }],
    body: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
  });
  if (!url.includes('/api/run')) { await send('Fetch.continueRequest', { requestId }); return; }
  let body = {};
  try { body = JSON.parse(request.postData || '{}'); } catch { body = {}; }
  if (FAKE.delayMs) await sleep(FAKE.delayMs);
  if (body.action === 'detail') {
    // ★ 章节 payload 带**书键命名空间**：两本书的章号都是 0..11，payload 相同会让
    //   `chapterKey(sourceId, payload)` 撞车 ⇒ 第二本全部「已缓存跳过」，暂停就验不到
    let bp = {};
    try { bp = JSON.parse(body.id || '{}'); } catch { bp = {}; }
    const ns = String(bp.bookUrl ?? '');
    const chapters = CHS.map((c) => ({ ...c, payload: { i: c.payload.i, b: ns } }));
    await finish(200, { title: '探针书', author: '探针', cover: '', chapters });
    return;
  }
  if (body.action === 'content') {
    let p = {};
    try { p = JSON.parse(body.id || '{}'); } catch { p = {}; }
    const i = Number(p.i);
    if (FAKE.fail.has(i)) { await finish(502, { error: `章节 ${i} 取正文失败（探针造的）` }); return; }
    await finish(200, { title: `第${i + 1}章`, paragraphs: [`第${i + 1}章 第一段。`, `第${i + 1}章 第二段。`] });
    return;
  }
  await finish(200, {});
}

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  if (!info) throw new Error('chrome 未就绪');
  const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = async (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
      return;
    }
    if (m.method === 'Fetch.requestPaused') {
      try { await onRequestPaused(m); } catch { /* 单次补全失败不该炸掉整轮 */ }
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*api/run*', requestStage: 'Request' }] });

  /* ================= A. 页面与导航 ================= */
  console.log('\n【A】下载管理页渲染 + 侧栏入口');
  await nav('#/downloads', 4500);
  const head = await evaluate(`document.body.innerText.slice(0, 400)`);
  check(/下载管理/.test(head), '页面标题「下载管理」出现');
  check(/正在下载 0 · 等待中 0 · 失败 0 · 成功 0/.test(head), `摘要四项全 0（实测：${(head.match(/正在下载.*/) || [''])[0]}）`);
  check(/还没有下载任务/.test(head), '空态提示出现');
  const sel = await evaluate(`!!document.querySelector('.dl-set select')`);
  check(sel, '「同时下载 N 本」选择器存在');
  await nav('#/shelf', 3500);
  // ★ 点 `.el-menu-item`（el-menu 带 `router`）—— 点内层 span 时 el-menu-item 收不到 click
  const navHit = await clickText('.el-menu-item', '下载管理');
  await sleep(1500);
  const hash = await evaluate(`location.hash`);
  check(navHit === 'ok' && hash.includes('downloads'), `侧栏「下载管理」可点（hit=${navHit} hash=${hash}）`);

  /* ================= B. 整本下载 ================= */
  console.log('\n【B】★★ 整本下载：卷标题不算、正文真的落 IndexedDB');
  await nav('#/downloads', 3000);
  const enq = await evaluate(`(() => {
    const st = window.__pinia._s.get('downloads');
    if (!st) return 'no-store';
    return st.enqueue({ key: ${JSON.stringify(KEY_A)}, sourceId: ${JSON.stringify(SRC)},
      payload: { bookUrl: 'probe-a' }, title: '探针书A' }).then((t) => JSON.stringify(t && { total: t.total, state: t.state }));
  })()`);
  check(!!enq && enq !== 'no-store', `enqueue 返回任务（${enq}）`);
  const doneA = await waitFor(async () => {
    const t = await taskOf(KEY_A);
    return t && (t.state === 'done' || t.state === 'error') ? t : null;
  });
  check(doneA?.state === 'done', `状态 = done（实测 ${doneA?.state}）`);
  check(doneA?.total === 10, `★ total = 10（12 行目录 - 2 行卷；实测 ${doneA?.total}）`);
  check(doneA?.done === 10, `done = 10（实测 ${doneA?.done}）`);
  const cachedA = await evaluate(`window.__pinia._s.get('reader').countCached(${JSON.stringify(SRC)})`);
  check(cachedA === 10, `★ 真的写进了离线缓存：countCached = ${cachedA}（期望 10）`);
  await sleep(700);
  const rowText = await evaluate(`(() => {
    const r = [...document.querySelectorAll('.dl-row')][0];
    return r ? r.innerText.replace(/\\n/g, ' | ') : 'no-row';
  })()`);
  check(/已完成/.test(rowText) && /10 \/ 10/.test(rowText), `列表行显示进度与状态（${rowText}）`);

  /* ================= C. 暂停 / 继续（★ 防空转） ================= */
  console.log('\n【C】★ 暂停后进度不再增长（先证明没暂停时是在增长的）');
  FAKE.delayMs = 600; // 让「下载中」有足够长的观察窗口（10 章 / 并发 3 ≈ 2s）
  await evaluate(`window.__pinia._s.get('downloads').clearFinished()`);
  await evaluate(`window.__pinia._s.get('reader').clearCached(${JSON.stringify(SRC)})`);
  await evaluate(`(() => {
    const st = window.__pinia._s.get('downloads');
    return st.enqueue({ key: ${JSON.stringify(KEY_B)}, sourceId: ${JSON.stringify(SRC)},
      payload: { bookUrl: 'probe-b' }, title: '探针书B' });
  })()`);
  await sleep(700);
  const g1 = (await taskOf(KEY_B))?.done ?? 0;
  await sleep(700);
  const g2 = (await taskOf(KEY_B))?.done ?? 0;
  check(g2 > g1, `★ 防空转①：没暂停时进度在增长（${g1} → ${g2}）`);
  const paused = await clickText('.dl-row .btn', '暂停');
  check(paused === 'ok', '点到「⏸ 暂停」');
  // ⚠️ 暂停**不掐断已发出的请求**（那几章会正常落地）⇒ 先等它们落地，再读「停住」的基线
  await sleep(1500);
  const p1 = await taskOf(KEY_B);
  await sleep(1300);
  const p2 = await taskOf(KEY_B);
  check(p1?.state === 'paused' && p2?.state === 'paused', `状态 = 已暂停（${p1?.state} → ${p2?.state}）`);
  check(
    p1 && p2 && p1.done === p2.done && p1.failed === p2.failed && p1.pending === p2.pending && p1.pending > 0,
    `★ 暂停后完全停住：done ${p1?.done}→${p2?.done}、队列 ${p1?.pending}→${p2?.pending}`,
  );
  const resumed = await clickText('.dl-row .btn', '继续');
  check(resumed === 'ok', '点到「▶ 继续」');
  const doneB = await waitFor(async () => {
    const t = await taskOf(KEY_B);
    return t && (t.state === 'done' || t.state === 'error') ? t : null;
  });
  check(doneB?.state === 'done' && doneB?.done + doneB?.skipped === 10, `继续后跑完（${JSON.stringify(doneB)}）`);
  const cachedB = await evaluate(`window.__pinia._s.get('reader').countCached(${JSON.stringify(SRC)})`);
  check(cachedB === 10, `暂停/继续没漏章也没重复：缓存 10 章（实测 ${cachedB}）`);

  /* ================= D. 失败 + 重试失败 ================= */
  console.log('\n【D】失败章节进「有失败」，「↻ 重试失败」能补齐');
  await evaluate(`window.__pinia._s.get('downloads').clearFinished()`);
  await evaluate(`window.__pinia._s.get('reader').clearCached(${JSON.stringify(SRC)})`);
  FAKE.delayMs = 0;
  FAKE.fail = new Set([5]);
  await evaluate(`(() => {
    const st = window.__pinia._s.get('downloads');
    return st.enqueue({ key: ${JSON.stringify(KEY_A)}, sourceId: ${JSON.stringify(SRC)},
      payload: { bookUrl: 'probe-a' }, title: '探针书A' });
  })()`);
  const errA = await waitFor(async () => {
    const t = await taskOf(KEY_A);
    return t && (t.state === 'done' || t.state === 'error') ? t : null;
  }, 40_000);
  check(errA?.state === 'error' && errA?.failed === 1, `状态 = 有失败、失败 1 章（${JSON.stringify(errA)}）`);
  // 修好源（不再失败）后点「重试失败」
  FAKE.fail = new Set();
  const retried = await clickText('.dl-row .btn', '重试失败');
  check(retried === 'ok', '点到「↻ 重试失败」');
  const fixed = await waitFor(async () => {
    const t = await taskOf(KEY_A);
    return t && (t.state === 'done' || t.state === 'error') ? t : null;
  });
  check(fixed?.state === 'done' && fixed?.failed === 0, `重试后补齐（${JSON.stringify(fixed)}）`);

  /* ================= E. 刷新恢复 ================= */
  console.log('\n【E】下载中刷新 ⇒ 落成「已暂停」且队列保留');
  await evaluate(`window.__pinia._s.get('downloads').clearFinished()`);
  await evaluate(`window.__pinia._s.get('reader').clearCached(${JSON.stringify(SRC)})`);
  FAKE.delayMs = 400;
  await evaluate(`(() => {
    const st = window.__pinia._s.get('downloads');
    return st.enqueue({ key: ${JSON.stringify(KEY_A)}, sourceId: ${JSON.stringify(SRC)},
      payload: { bookUrl: 'probe-a' }, title: '探针书A' });
  })()`);
  await sleep(1200);
  await nav('#/downloads', 4500); // 刷新（新导航 = 重新加载应用）
  await sleep(1200);
  const afterReload = await taskOf(KEY_A);
  check(
    afterReload?.state === 'paused',
    `★ 刷新后 = 已暂停（不自动续跑；实测 ${afterReload?.state}）`,
  );
  check((afterReload?.pending ?? 0) > 0, `队列保留 ${afterReload?.pending} 章`);
  FAKE.delayMs = 0;
  await clickText('.dl-row .btn', '继续');
  const doneReload = await waitFor(async () => {
    const t = await taskOf(KEY_A);
    return t && (t.state === 'done' || t.state === 'error') ? t : null;
  });
  check(doneReload?.state === 'done', `继续后跑完（${JSON.stringify(doneReload)}）`);
  const cachedReload = await evaluate(`window.__pinia._s.get('reader').countCached(${JSON.stringify(SRC)})`);
  check(cachedReload === 10, `★ 刷新前后合起来 10 章齐全（实测 ${cachedReload}）`);

  /* ================= F. 阅读器入口 ================= */
  console.log('\n【F】阅读器「⬇ 缓存」对话框 → 「下载管理」按钮');
  await evaluate(`(() => {
    const r = window.__pinia._s.get('reader');
    r.openDetail(${JSON.stringify(SRC)}, { payload: { bookUrl: 'probe-open' }, title: '探针书C' });
    return 1;
  })()`);
  await sleep(2500);
  await evaluate(`(() => {
    const r = window.__pinia._s.get('reader');
    r.openChapter({ title: '第2章', payload: { i: 1 } });
    return 1;
  })()`);
  await sleep(2000);
  const opened = await clickText('.rd-topbar .btn, .rd-toolbar .btn, button', '⬇ 缓存');
  check(opened === 'ok', `点到「⬇ 缓存」（${opened}）`);
  await sleep(500);
  const dlgText = await evaluate(`(() => {
    const d = document.querySelector('.rd-dlg');
    return d ? d.innerText.replace(/\\n/g, ' | ') : 'no-dlg';
  })()`);
  check(/下载管理/.test(dlgText), `对话框里有「下载管理」按钮（${dlgText.slice(0, 120)}）`);
  await clickText('.rd-dlg-btns .btn', '下载管理');
  await sleep(1500);
  check((await evaluate(`location.hash`)).includes('downloads'), '点它跳到 #/downloads');

  console.log(`\n===== #207 探针：${pass} 通过 / ${fail} 失败 =====`);
  process.exit(fail ? 1 : 0);
} catch (e) {
  console.error('探针异常：', e);
  process.exit(1);
} finally {
  try { chrome.kill(); } catch { /* ignore */ }
}
