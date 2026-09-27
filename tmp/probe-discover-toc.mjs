/**
 * ② 发现页卡片样式 + ③ 详情页目录/选集（筛选 · 正序倒序 · 刷新）端到端验证（CDP）。
 *
 * 用法：APP=http://127.0.0.1:3401 node tmp/probe-discover-toc.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9245;
const APP = process.env.APP ?? 'http://127.0.0.1:3401';
const API = `${APP}/api`;
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

let pass = 0;
let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass++; console.log('  ✅', msg); } else { fail++; console.log('  ❌', msg); }
};
const post = async (b) => (await (await fetch(`${API}/run`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify(b), signal: AbortSignal.timeout(90000),
})).json());

/**
 * 取某个源「发现页第 1 屏」的条目 —— **严格镜像 UI 的取数规则**（`stores/discover.ts:112-139`）：
 * 先 `home`；`home` 回来后**总是**自动选中第一个有效分类（`autoPickFirst`）再拉 `category`，
 * 所以可见列表是 **category 的结果**，不是 home 的 items（这一点踩过一次：按 home 比对全错）。
 * `label` = 页面工具条上当前分类的名字，用它把选项对上，避免自造「第一个可选项」的假设。
 */
async function firstPage(sourceId, kind, label = '') {
  let sid = sourceId;
  if (!sid) {
    const all = (await (await fetch(`${API}/sources?kind=${kind}`)).json()).sources;
    const cand = all.filter((s) => s.state.enabled && s.state.exploreEnabled && s.hasExplore !== false);
    sid = (cand[0] ?? all[0]).id;
  }
  const home = await post({ sourceId: sid, action: 'home' });
  const g = home.filters?.[0];
  const opt =
    (label && g?.options.find((o) => !o.header && String(o.name).trim() === label)) ||
    g?.options?.find((o) => o.value && !o.header && (!o.kind || o.kind === 'url'));
  if (!g || !opt?.value) return { sid, items: home.items ?? [] };
  const cat = await post({ sourceId: sid, action: 'category', filters: { [g.key]: opt.value } });
  return { sid, items: cat.items ?? [] };
}

/** 页面工具条上「当前分类」的名字（与 UI 自动选中的那个分类对齐用） */
const activeCatLabel = () =>
  evaluate(`document.querySelector('.toolbar .cat-chip.on')?.textContent.trim() ?? ''`);

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
let runCalls = 0;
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
const nav = async (hash, ms = 6000) => { await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` }); await sleep(ms); };
const clickByText = (scope, re) => evaluate(`(() => {
  const root = ${scope ? `document.querySelector(${JSON.stringify(scope)})` : 'document'};
  if (!root) return 'no-scope';
  const el = [...root.querySelectorAll('button')].find(b => ${re}.test(b.textContent || ''));
  if (!el) return 'no-btn';
  el.click(); return 'ok';
})()`);

try {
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
      return;
    }
    if (m.method === 'Network.requestWillBeSent' && m.params.request.url.includes('/api/run')) runCalls++;
  };
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');

  // ================= ② 发现页卡片 =================
  console.log('\n===== ② 书源发现页卡片 =====');
  await nav('#/discovery/books', 6000);
  const cardDom = await evaluate(`(() => {
    const c = document.querySelector('.pcard');
    if (!c) return null;
    const cs = getComputedStyle(c.querySelector('.cover-actions') || document.body);
    return {
      hasCoverActions: !!c.querySelector('.cover-actions'),
      btns: [...c.querySelectorAll('.cover-actions button')].map(b => b.textContent.trim()),
      actionsOpacity: cs.opacity,
      oldActionsGone: !document.querySelector('.pc-actions'),
      line2: c.querySelector('.pc-line2')?.textContent.trim() ?? null,
      line3: c.querySelector('.pc-line3')?.textContent.trim() ?? null,
      title: c.querySelector('.pc-title')?.textContent.trim() ?? null,
      oldSrcGone: !document.querySelector('.pc-src'),
      oldMetaGone: !document.querySelector('.pc-meta'),
    };
  })()`);
  console.log('  卡片 DOM:', JSON.stringify(cardDom, null, 1));
  check(cardDom?.hasCoverActions, '详情/阅读按钮在**封面区域**（.cover-actions 在 .poster-wrap 内）');
  check(cardDom?.actionsOpacity === '0', `默认不显示、hover 才浮现（opacity=${cardDom?.actionsOpacity}）`);
  check(cardDom?.oldActionsGone && cardDom?.oldSrcGone && cardDom?.oldMetaGone, '旧的 .pc-actions / .pc-src / .pc-meta 已移除');
  check((cardDom?.btns ?? []).some((t) => /详情/.test(t)) && (cardDom?.btns ?? []).some((t) => /阅读|播放/.test(t)), `封面按钮：${(cardDom?.btns ?? []).join(' / ')}`);

  // 与真实字段对照（书源：line2 应是作者、line3 应含最新章节或 tags）
  // 源也按 DOM 选中行取（`/api/sources` 的数组顺序 ≠ 发现页自动选中的那个源）
  const bookSrcId = await evaluate(`document.querySelector('.src-row.on')?.getAttribute('title') ?? ''`);
  const bookItems = (await firstPage(bookSrcId || undefined, 'legado', await activeCatLabel())).items;
  const it0 = bookItems[0];
  console.log(`  接口第 1 条: title=${JSON.stringify(it0.title)} subtitle=${JSON.stringify(it0.subtitle)} tags=${JSON.stringify(it0.tags)} payload.lastChapter=${JSON.stringify(it0.payload?.lastChapter)}`);
  check(cardDom?.title === String(it0.title), `① 书名一致：${cardDom?.title}`);
  check(cardDom?.line2 === String(it0.subtitle ?? ''), `② = 作者（subtitle）：${cardDom?.line2}`);
  const last = String(it0.payload?.lastChapter ?? '');
  const tags = Array.isArray(it0.tags) ? it0.tags.join(' · ') : '';
  const expectL3 = [last && last !== it0.subtitle ? `最新：${last}` : '', tags].filter(Boolean).join(' · ');
  check(cardDom?.line3 === expectL3, `③ = 最新章节+其他信息：${cardDom?.line3}`);

  // 影视卡片
  console.log('\n===== ② 影视发现页卡片 =====');
  await nav('#/discovery/video', 7000);
  const vDom = await evaluate(`(() => {
    const c = document.querySelector('.pcard');
    if (!c) return null;
    return { line2: c.querySelector('.pc-line2')?.textContent.trim(), line3: c.querySelector('.pc-line3')?.textContent.trim(),
             title: c.querySelector('.pc-title')?.textContent.trim(), btns: [...c.querySelectorAll('.cover-actions button')].map(b => b.textContent.trim()) };
  })()`);
  // ⚠️ 不能猜源：影院发现页选的是**第一个可发现源**，与 `/api/sources` 数组顺序不一致。
  // 但左栏选中行带 `:title="s.id"` ⇒ 直接从 DOM 读当前源 id，再取它的第 1 页比对。
  const vSrcId = await evaluate(`document.querySelector('.src-row.on')?.getAttribute('title') ?? ''`);
  let vIt = null;
  if (vSrcId) {
    try {
      const { items } = await firstPage(vSrcId, 'maccms', await activeCatLabel());
      vIt = items.find((x) => String(x.title) === vDom?.title) ?? items[0] ?? null;
    } catch { /* 站点波动 */ }
  }
  console.log('  影视卡片:', JSON.stringify(vDom));
  console.log(`  反查到的接口条目: ${vIt ? JSON.stringify({ t: vIt.title, s: vIt.subtitle, tags: vIt.tags }) : '(未找到)'}`);
  if (vDom && vIt) {
    check(vDom.title === String(vIt.title), `① 影片名一致：${vDom.title}`);
    check(vDom.line2 === (Array.isArray(vIt.tags) ? vIt.tags.join(' · ') : ''), `② = 分类（tags）：${vDom.line2}`);
    check(vDom.line3 === String(vIt.subtitle ?? ''), `③ = 最新集（subtitle）：${vDom.line3}`);
    check(vDom.btns.some((t) => /播放/.test(t)), `封面按钮为「播放」：${vDom.btns.join(' / ')}`);
  } else {
    console.log('  ⚠️ 未能反查到卡片对应的源条目，跳过影视卡片字段对照（结构性断言下面仍会跑）');
    check(!!vDom?.line2 && !!vDom?.line3, `影视卡片 ②③ 都有内容：${vDom?.line2} / ${vDom?.line3}`);
  }

  // ================= ③-1 / ③-2 阅读浮层的目录 =================
  console.log('\n===== ③ 阅读浮层目录 =====');
  await nav('#/discovery/books', 6000);
  await evaluate(`(() => { const c = document.querySelector('.pcard'); (c.querySelector('.cover-actions button') || c).click(); return 1; })()`);
  for (let i = 0; i < 500; i += 1) {
    const n = await evaluate(`document.querySelectorAll('.se-mask .rd-ch').length`).catch(() => 0);
    if (n > 0) break;
    await sleep(100);
  }
  const tocCtrl = await evaluate(`(() => ({
    filter: !!document.querySelector('.se-mask .rd-toc-filter'),
    switchEl: !!document.querySelector('.se-mask .rd-switch'),
    orderLabels: [...document.querySelectorAll('.se-mask .rd-order-label')].map(x => x.textContent.trim()),
    refreshBtn: [...document.querySelectorAll('.se-mask .se-head button')].map(b => b.textContent.trim()).find(t => /刷新/.test(t)) ?? null,
    total: document.querySelectorAll('.se-mask .rd-ch').length,
    firstTitles: [...document.querySelectorAll('.se-mask .rd-ch')].slice(0, 2).map(x => x.textContent.trim()),
  }))()`);
  console.log('  目录控件:', JSON.stringify(tocCtrl));
  check(tocCtrl.filter, '目录右侧有筛选框');
  check(tocCtrl.switchEl && tocCtrl.orderLabels.join('') === '正序倒序', `有正序/倒序切换滑块：${tocCtrl.orderLabels.join(' / ')}`);
  check(!!tocCtrl.refreshBtn, `关闭按钮左侧有刷新按钮：「${tocCtrl.refreshBtn}」`);

  // 倒序
  const before = tocCtrl.firstTitles;
  await evaluate(`document.querySelector('.se-mask .rd-switch').click()`);
  await sleep(500);
  const afterDesc = await evaluate(`(() => ({
    on: document.querySelector('.se-mask .rd-switch').getAttribute('aria-checked'),
    first: [...document.querySelectorAll('.se-mask .rd-ch')].slice(0, 2).map(x => x.textContent.trim()),
    last: [...document.querySelectorAll('.se-mask .rd-ch')].slice(-1)[0]?.textContent.trim(),
  }))()`);
  console.log('  切倒序后:', JSON.stringify(afterDesc));
  check(afterDesc.on === 'true', '滑块状态 = 倒序');
  check(afterDesc.first[0] !== before[0], `列表顺序确实翻转（${before[0]} → ${afterDesc.first[0]}）`);

  // 筛选
  await evaluate(`(() => {
    const el = document.querySelector('.se-mask .rd-toc-filter');
    el.value = '001'; el.dispatchEvent(new Event('input', { bubbles: true }));
    return 1;
  })()`);
  await sleep(600);
  const filtered = await evaluate(`(() => {
    const all = [...document.querySelectorAll('.se-mask .rd-ch')].map(x => x.textContent.trim());
    return { n: all.length, allMatch: all.every(t => t.includes('001')), sample: all.slice(0, 3) };
  })()`);
  console.log('  筛选「001」:', JSON.stringify(filtered));
  check(filtered.n > 0 && filtered.n < tocCtrl.total, `筛选生效（${tocCtrl.total} → ${filtered.n}）`);
  check(filtered.allMatch, '结果全部包含关键词');

  // 刷新（③-2）
  await evaluate(`(() => { const el = document.querySelector('.se-mask .rd-toc-filter'); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  const refreshState = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.se-mask .se-head button')].find(x => /刷新/.test(x.textContent));
    return b ? { text: b.textContent.trim(), disabled: b.disabled, cls: b.className } : null;
  })()`);
  console.log('  刷新按钮状态:', JSON.stringify(refreshState));
  const beforeRun = runCalls;
  const clicked = await clickByText('.se-mask .se-head', '/刷新/');
  console.log('  点击结果:', clicked);
  await sleep(9000);
  console.log(`  /api/run 调用数：${beforeRun} → ${runCalls}`);
  check(runCalls > beforeRun, `点刷新重新发起了 /api/run（+${runCalls - beforeRun}）`);
  const stillThere = await evaluate(`document.querySelectorAll('.se-mask .rd-ch').length`);
  check(stillThere > 0, `刷新后目录仍在（${stillThere} 章）`);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/discover-toc.png`, Buffer.from(shot.data, 'base64'));

  // ================= ③ 影视详情浮层 =================
  console.log('\n===== ③ 影视详情浮层选集 =====');
  await nav('#/discovery/video', 7000);
  // 先把左栏切到一个「剧集类」源：默认那个源的第一个分类是「电影」，只有 1 集（「正片」），
  // 反转前后必然一样 —— 验证不了倒序。用接口扫一遍，找首屏第一条就是「第N集(N≥3)」的源。
  const cmsAll = (await (await fetch(`${API}/sources?kind=maccms`)).json()).sources
    .filter((s) => s.state.enabled && s.state.exploreEnabled && s.hasExplore !== false);
  let pickId = '';
  for (const s of cmsAll.slice(0, 8)) {
    try {
      const { items } = await firstPage(s.id, 'maccms');
      const m = /第(\d+)集/.exec(String(items[0]?.subtitle ?? ''));
      if (m && Number(m[1]) >= 3) { pickId = s.id; break; }
    } catch { /* 换下一个源 */ }
  }
  if (pickId) {
    const ok = await evaluate(`(() => {
      const t = ${JSON.stringify(pickId)};
      const row = [...document.querySelectorAll('.src-row')].find((r) => r.getAttribute('title') === t);
      if (!row) return 'no-row';
      row.scrollIntoView({ block: 'center' }); row.click(); return 'ok';
    })()`);
    console.log(`  切到剧集类源：${pickId} → ${ok}`);
    await sleep(9000);
  }
  // ⚠️ 第一张卡也可能仍是电影（分类首条）——逐张试，找到多集的再断言顺序，不作弊。
  let vd = null;
  for (let card = 0; card < 4; card += 1) {
    const opened = await evaluate(`(() => {
      const cs = [...document.querySelectorAll('.pcard')];
      const c = cs[${card}]; if (!c) return 'no-card';
      (c.querySelector('.cover-actions button') || c).click(); return 'ok';
    })()`);
    if (opened !== 'ok') break;
    for (let i = 0; i < 120; i += 1) {              // 最多等 12s
      const n = await evaluate(`document.querySelectorAll('.vd-ep').length`).catch(() => 0);
      if (n > 0 || (await evaluate(`!!document.querySelector('.vd-panel .err-text')`))) break;
      await sleep(100);
    }
    vd = await evaluate(`(() => ({
      panel: !!document.querySelector('.vd-panel'),
      title: document.querySelector('.vd-title')?.textContent.trim() ?? null,
      filter: !!document.querySelector('.vd-ep-filter'),
      switchEl: !!document.querySelector('.vd-switch'),
      labels: [...document.querySelectorAll('.vd-order-label')].map(x => x.textContent.trim()),
      refresh: [...document.querySelectorAll('.vd-head button')].map(b => b.textContent.trim()).find(t => /刷新/.test(t)) ?? null,
      eps: document.querySelectorAll('.vd-ep').length,
      first: [...document.querySelectorAll('.vd-ep')].slice(0, 2).map(x => x.textContent.trim()),
    }))()`);
    if (vd.panel && vd.eps >= 2) break;
    await clickByText('.vd-head', '/关闭/');       // 换下一张
    await sleep(600);
  }
  console.log('  影视详情:', JSON.stringify(vd));
  if (vd?.panel && vd.eps > 0) {
    check(vd.filter && vd.switchEl && vd.labels.join('') === '正序倒序', `选集区有筛选 + 正序/倒序滑块：${vd.labels.join(' / ')}`);
    check(!!vd.refresh, `关闭按钮左侧有刷新按钮：「${vd.refresh}」`);
    check(vd.eps >= 2, `找到多集影片用于验证倒序：《${vd.title}》共 ${vd.eps} 集`);
    if (vd.eps >= 2) {
      await evaluate(`document.querySelector('.vd-switch').click()`);
      await sleep(400);
      const vDesc = await evaluate(`(() => ({
        on: document.querySelector('.vd-switch').getAttribute('aria-checked'),
        first: [...document.querySelectorAll('.vd-ep')][0]?.textContent.trim(),
        last: [...document.querySelectorAll('.vd-ep')].slice(-1)[0]?.textContent.trim(),
      }))()`);
      check(vDesc.on === 'true' && vDesc.first !== vd.first[0], `倒序生效（${vd.first[0]} → ${vDesc.first}）`);
      check(vDesc.last === vd.first[0], `倒序末位 = 正序首位（${vDesc.last}）`);
      await evaluate(`(() => {
        const el = document.querySelector('.vd-ep-filter');
        el.value = '1'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1;
      })()`);
      await sleep(400);
      const f = await evaluate(`(() => ({
        n: document.querySelectorAll('.vd-ep').length,
        sample: [...document.querySelectorAll('.vd-ep')].slice(0, 2).map(x => x.textContent.trim()),
      }))()`);
      check(f.n > 0 && f.n < vd.eps, `选集筛选生效（${vd.eps} → ${f.n}）：${f.sample.join(' / ')}`);
      await evaluate(`(() => { const el = document.querySelector('.vd-ep-filter'); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
      await sleep(300);
      const beforeV = runCalls;
      await clickByText('.vd-head', '/刷新/');
      await sleep(9000);
      check(runCalls > beforeV, `影视「↻ 刷新」重新发起了 /api/run（+${runCalls - beforeV}）`);
      const epsAfter = await evaluate(`document.querySelectorAll('.vd-ep').length`);
      check(epsAfter >= 2, `刷新后选集仍在（${epsAfter} 集）`);
      const vshot = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(`${SHOTDIR}/video-detail.png`, Buffer.from(vshot.data, 'base64'));
    }
  } else {
    console.log('  ⚠️ 影视详情未就绪（站点波动），跳过影视选集断言');
  }

  console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
process.exit(fail ? 1 : 0);
