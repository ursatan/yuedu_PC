/**
 * B：影视播放页「选集」改成**右侧滑出浮层**（不挤压视频）+ 正倒序 + 筛选 + 当前集自动滚入（CDP）。
 *
 * 用法：APP=http://127.0.0.1:3404 node tmp/probe-pl-list.mjs
 *
 * ★ 三条踩坑经验（本探针已固化）：
 *  ① **先探后驱，但别锁死剧目名**：CMS 站点的分类接口会返回轮换内容 —— 接口刚查到
 *     「欧美剧 →《找春天》6 集」，同一分类在浏览器里却是另一批片子。所以只在**接口侧挑源**
 *     （哪个源当下有内容），具体哪一部多集由浏览器端**逐卡片探**。
 *  ② 点卡片必须**重试**：源/分类刚切换时列表会重渲染，`element.click()` 打在已卸载的旧节点上
 *     什么都不会发生（表现为「点了没反应」）。
 *  ③ 影院默认分类常是单集电影 ⇒ 必须循环换分类直到探到 ≥4 集，否则验证不了顺序/滚动。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9257;
const APP = process.env.APP ?? 'http://127.0.0.1:3404';
const API = `${APP}/api`;
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

const post = async (b) => (await (await fetch(`${API}/run`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify(b), signal: AbortSignal.timeout(90000),
})).json());

// ---------------- ① 接口侧：挑一个「当下有内容」的 CMS 源 ----------------
async function pickSource() {
  const all = (await (await fetch(`${API}/sources?kind=maccms`)).json()).sources
    .filter((s) => s.state.enabled && s.state.exploreEnabled && s.hasExplore !== false);
  const scored = [];
  for (const s of all.slice(0, 6)) {
    let h; try { h = await post({ sourceId: s.id, action: 'home' }); } catch { continue; }
    const g = h.filters?.[0];
    const opts = (g?.options ?? []).filter((o) => o.value && !o.header && (!o.kind || o.kind === 'url'));
    let best = 0;
    for (const o of opts.slice(0, 4)) {
      try {
        const c = await post({ sourceId: s.id, action: 'category', filters: { [g.key]: o.value } });
        best = Math.max(best, (c.items ?? []).length);
      } catch { /* 换下一个分类 */ }
    }
    console.log(`  ${s.name}: 分类数=${opts.length} 首个可用分类条数=${best}`);
    if (best >= 5) scored.push({ id: s.id, name: s.name, best });
  }
  scored.sort((a, b) => b.best - a.best);
  return scored[0] ?? null;
}
const src = await pickSource();
if (!src) { console.log('❌ 没有当下可用的 CMS 源，无法验证 B'); process.exit(1); }
console.log(`  定向源: ${src.name}（本次最大分类条数 ${src.best}）\n`);

// ---------------- ② 浏览器侧 ----------------
const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
const send = (method, params = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} :: ${r.exceptionDetails.exception?.description}`);
  return r.result?.value;
}
let pass = 0; let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass += 1; console.log(`  ✅ ${msg}`); } else { fail += 1; console.log(`  ❌ ${msg}`); }
};
const waitFor = async (expr, ms) => {
  for (let i = 0; i < ms / 100; i += 1) {
    if (await evaluate(expr).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
const stageW = () => evaluate(`(() => { const s = document.querySelector('.pl-panel .pl-stage'); return s ? Math.round(s.getBoundingClientRect().width) : 0; })()`);
const SRC = src.name;

try {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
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
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/discovery/video` });
  await waitFor(`document.querySelectorAll('.src-row').length > 0`, 30000);

  await evaluate(`(() => {
    const r = [...document.querySelectorAll('.src-row')].find((x) => x.textContent.includes(${JSON.stringify(SRC)}));
    r?.click(); return 1;
  })()`);
  check(await waitFor(`document.querySelectorAll('.pcard, .cs-chip').length > 0`, 90000), `影院左栏选中「${SRC}」`);

  /** 打开第 idx 张卡片的详情浮层（点卡片要重试：列表重渲染会让旧节点失效） */
  const openCardVd = async (idx) => {
    for (let a = 0; a < 3; a += 1) {
      await evaluate(`(() => { const c = [...document.querySelectorAll('.pcard')][${idx}]; if (!c) return 0; (c.querySelector('.poster-wrap') || c).click(); return 1; })()`);
      if (await waitFor(`!!document.querySelector('.vd-panel')`, 20000)) return true;
      await sleep(1500);
    }
    return false;
  };
  const closeVd = async () => {
    await evaluate(`(() => { const b = [...document.querySelectorAll('.vd-head button')].find((x) => /关闭/.test(x.textContent)); b?.click(); return 1; })()`);
    await sleep(800);
  };
  const readVd = () => evaluate(`(() => ({
    title: document.querySelector('.vd-title')?.textContent.trim() ?? null,
    lines: document.querySelectorAll('.vd-chip').length,
    eps: document.querySelectorAll('.vd-ep').length,
    first: [...document.querySelectorAll('.vd-ep')].map((e) => e.textContent.trim()).slice(0, 3),
    emptyHint: document.querySelector('.vd-body .err-text')?.textContent.trim().slice(0, 60) ?? null,
  }))()`);

  // 逐分类 × 逐卡片 探「多集剧」
  let found = null;
  for (let ci = 0; ci < 4 && !found; ci += 1) {
    if (ci > 0) {
      const ok = await evaluate(`(() => {
        const chips = [...document.querySelectorAll('.cs-chip')];
        const c = chips[${ci}]; if (!c) return null; c.click(); return c.textContent.trim();
      })()`);
      console.log(`  切到第 ${ci + 1} 个分类: ${JSON.stringify(ok)}`);
      if (!ok) break;
      await sleep(1500);
    }
    if (!(await waitFor(`document.querySelectorAll('.pcard').length > 0`, 120000))) { console.log(`  分类 ${ci + 1} 无卡片，跳过`); continue; }
    await sleep(2500); // 等列表落定
    const titles = await evaluate(`[...document.querySelectorAll('.pcard .pc-title')].map((e) => e.textContent.trim()).slice(0, 6)`);
    console.log(`  分类 ${ci + 1} 卡片:`, JSON.stringify(titles.slice(0, 4)));
    for (let k = 0; k < Math.min(3, titles.length); k += 1) {
      if (!(await openCardVd(k))) { console.log(`    第 ${k + 1} 张没能打开详情`); continue; }
      await waitFor(`document.querySelectorAll('.vd-ep').length > 0 || !!document.querySelector('.vd-body .err-text')`, 90000);
      await sleep(700);
      const info = await readVd();
      console.log(`    第 ${k + 1} 张详情:`, JSON.stringify(info));
      if (info.eps >= 4) { found = { ...info, ci, k }; break; }
      await closeVd();
    }
  }
  check(!!found, `探到多集剧（${found ? `《${found.title}》${found.eps} 集` : '未找到'}）`);
  if (!found) throw new Error('没有多集剧，B 无法验证');
  const vd = found;

  // 点第 3 集 → 打开播放浮层
  await evaluate(`document.querySelectorAll('.vd-ep')[2]?.click()`);
  check(await waitFor(`!!document.querySelector('.pl-panel .pl-stage')`, 90000), '播放浮层已打开');
  await sleep(800);
  const w0 = await stageW();
  const idxBefore = await evaluate(`document.querySelector('.pl-panel .pl-idx')?.textContent.trim() ?? null`);
  console.log('  打开选集前: stage 宽=', w0, ' 集号=', idxBefore);

  await evaluate(`(() => { const b = [...document.querySelectorAll('.pl-head button')].find((x) => /选集/.test(x.textContent)); b?.click(); return 1; })()`);
  check(await waitFor(`!!document.querySelector('.pl-panel .pl-list')`, 10000), '选集浮层出现');
  await sleep(500);
  const w1 = await stageW();
  console.log('  打开选集后: stage 宽=', w1);
  check(Math.abs(w1 - w0) <= 2, `B：视频区宽度**没被挤压**（${w0} → ${w1}）`);

  const geo = await evaluate(`(() => {
    const body = document.querySelector('.pl-panel .pl-body');
    const list = document.querySelector('.pl-panel .pl-list');
    const stage = document.querySelector('.pl-panel .pl-stage');
    const br = body.getBoundingClientRect(), lr = list.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    return {
      listInBody: list.parentElement === body,
      listRightGap: Math.round(br.right - lr.right),
      listH: Math.round(lr.height), bodyH: Math.round(br.height),
      // 控制条（artplayer .art-controls）：浮层必须**停在它上方**，否则盖住全屏/画中画按钮
      ctrlTop: (() => { const c = document.querySelector('.pl-stage .art-controls'); return c ? Math.round(c.getBoundingClientRect().top) : null; })(),
      listBottom: Math.round(lr.bottom),
      overlapsStage: !(lr.left >= sr.right - 1 || lr.right <= sr.left + 1),
      filter: !!document.querySelector('.pl-panel .pl-ep-filter'),
      switchEl: !!document.querySelector('.pl-panel .pl-switch'),
      labels: [...document.querySelectorAll('.pl-panel .pl-order-label')].map((x) => x.textContent.trim()).join('/'),
      total: document.querySelectorAll('.pl-panel .pl-li').length,
    };
  })()`);
  console.log('  浮层几何:', JSON.stringify(geo));
  check(geo.listInBody, 'B：选集浮层挂在播放区（`.pl-body`）内');
  check(geo.listRightGap <= 2, `B：浮层贴右侧（距播放区右边缘 ${geo.listRightGap}px）`);
  // 底部让出 60px = 播放区 padding(14) + 控制条(46)：浮层高度 ≈ 播放区高 - 60
  check(Math.abs(geo.listH - (geo.bodyH - 60)) <= 3, `B：浮层高度 = 播放区高 - 控制条（${geo.listH} ≈ ${geo.bodyH} - 60）`);
  check(geo.ctrlTop === null || geo.listBottom <= geo.ctrlTop + 1, `B：浮层**没盖住播放器控制条**（浮层底 ${geo.listBottom} ≤ 控制条顶 ${geo.ctrlTop}）`);
  check(geo.overlapsStage, 'B：浮层**盖在**视频区之上（不是并排挤开）');
  check(geo.filter && geo.switchEl && geo.labels === '正序/倒序', `B：有筛选框 + 正序/倒序开关（${geo.labels}）`);

  const cur = await evaluate(`(() => {
    const body = document.querySelector('.pl-panel .pl-list-body');
    const el = body?.querySelector('.pl-li.on');
    if (!el || !body) return { has: false, scrollTop: body?.scrollTop ?? null };
    const br = body.getBoundingClientRect(), er = el.getBoundingClientRect();
    return { has: true, visible: er.top >= br.top - 1 && er.bottom <= br.bottom + 1,
             text: el.textContent.trim(), scrollTop: Math.round(body.scrollTop) };
  })()`);
  console.log('  当前集:', JSON.stringify(cur));
  check(cur.has, 'B：当前集处于选中态（.pl-li.on）');
  check(cur.has && cur.visible, `B：当前集**自动滚进可视区**（scrollTop=${cur.scrollTop}，当前=${cur.text}）`);

  const firstBefore = await evaluate(`document.querySelector('.pl-panel .pl-li')?.textContent.trim() ?? null`);
  await evaluate(`document.querySelector('.pl-panel .pl-switch')?.click()`);
  await sleep(600);
  const afterOrder = await evaluate(`(() => ({
    on: document.querySelector('.pl-panel .pl-switch')?.getAttribute('aria-checked'),
    first: document.querySelector('.pl-panel .pl-li')?.textContent.trim() ?? null,
    curVisible: (() => { const b = document.querySelector('.pl-panel .pl-list-body'); const e = b?.querySelector('.pl-li.on');
      if (!b || !e) return null; const br = b.getBoundingClientRect(), er = e.getBoundingClientRect();
      return er.top >= br.top - 1 && er.bottom <= br.bottom + 1; })(),
  }))()`);
  console.log('  倒序后:', JSON.stringify(afterOrder));
  check(afterOrder.on === 'true' && afterOrder.first !== firstBefore, `B：倒序生效（${firstBefore} → ${afterOrder.first}）`);
  check(afterOrder.curVisible === true, 'B：倒序后当前集仍在可视区');

  await evaluate(`(() => { const el = document.querySelector('.pl-panel .pl-ep-filter');
    el.value = '不存在的集名'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(500);
  const noHit = await evaluate(`document.querySelector('.pl-panel .pl-list-empty')?.textContent.trim() ?? null`);
  check(!!noHit, `B：筛不到时给出提示：${noHit}`);

  await evaluate(`(() => { const el = document.querySelector('.pl-panel .pl-ep-filter');
    el.value = ${JSON.stringify(String(vd.first[0] ?? ''))}; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(500);
  const hit = await evaluate(`[...document.querySelectorAll('.pl-panel .pl-li')].map((x) => x.textContent.trim())`);
  console.log(`  筛选「${vd.first[0]}」:`, JSON.stringify(hit));
  check(hit.length >= 1 && hit.every((t) => t.includes(String(vd.first[0]).slice(0, 3))), 'B：筛选按集名过滤');

  await evaluate(`(() => { const el = document.querySelector('.pl-panel .pl-ep-filter');
    el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(400);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/pl-list-overlay.png`, Buffer.from(shot.data, 'base64'));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
process.exit(0);
