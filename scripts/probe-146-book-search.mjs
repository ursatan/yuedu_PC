/**
 * `#146` 书内全文搜索 —— 真浏览器端到端验收。
 *
 * ## 跑法（会写用户数据：IndexedDB 离线缓存 ⇒ 必须指临时实例）
 * ```bash
 * APP=http://127.0.0.1:3407 node scripts/probe-146-book-search.mjs
 * ```
 *
 * ## 为什么用内置演示源（id=`demo`）
 * 演示引擎**不碰外网**，且正文是**按章号生成的模板**（`【第N章 · 第M段】…`）⇒
 * 可以造出**精确的防空转对子**：`第2章` 这个词**只出现在第 2 章**，
 * 于是「第 2 章没缓存 ⇒ 搜 `第2章` 必须 0 条」/「缓存后 ⇒ 必须 ≥1 条」
 * —— 这一对才真正证明「**只搜已缓存的正文**」（对齐上游 `SearchContentActivity`，
 * 不联网抓未缓存章节），而不只是「搜索能返回结果」。
 *
 * ## 六个阶段
 *  A 打开演示书正文 → 打开侧栏「搜索」tab
 *  B ★ **只搜已缓存**（防空转对子）：未缓存第 2 章时搜 `第2章` ⇒ 0 条；
 *    用「离线缓存」把 1~3 章缓存下来（直读 IndexedDB 确认）⇒ 再搜 ⇒ ≥1 条
 *  C 结果形状：章节名 + 片段里 `<em>` 恰好是查询词
 *  D 点结果跳转：章节序号变成第 2 章 + 出现命中处标记 `.rd-hl-flash`
 *  E 正则：合法正则能搜到；**非法正则必须在说明行明说**（防空转：不许静默返回 0 条）
 *  F 说明行口径：如实写出「只搜已缓存的正文」与扫了多少章
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9263;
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
const api = (p, init) => fetch(APP + p, init);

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
async function waitFor(expr, ms = 30000, step = 300) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 切页中 */ }
    await sleep(step);
  }
  return false;
}
const clickByText = (selector, text) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
    .find((x) => (x.textContent || '').includes(${JSON.stringify(text)}));
  if (!el) return 'no-el';
  el.scrollIntoView({ block: 'center' }); el.click(); return 'ok';
})()`);

/** 直读 IndexedDB 里某源已缓存的章节 key（技能 §4b：UI 看起来正常 ≠ 真的落盘） */
const cachedKeys = () => evaluate(`(async () => {
  const db = await new Promise((res, rej) => {
    const q = indexedDB.open('yuedu-offline');
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
  });
  return await new Promise((res) => {
    const tx = db.transaction('chapters', 'readonly');
    const rq = tx.objectStore('chapters').openKeyCursor();
    const keys = [];
    rq.onsuccess = () => {
      const c = rq.result;
      if (!c) { res(keys); return; }
      keys.push(String(c.key));
      c.continue();
    };
    rq.onerror = () => res(keys);
  });
})()`);

/** 走「搜索页 → demo 源 → 打开第一本书 → 点第一章 → 正文出现」 */
async function openDemoChapter() {
  await nav('#/search', 4500);
  // `#280` 起引擎筛选从 .cat-chip 换成统一 FilterDropdown（.fd-btn + .fd-menu）—— 探针跟着换
  const chip = await evaluate(`(async () => {
    const btn = document.querySelector('.toolbar.searchbar .fd-btn');
    if (!btn) return 'no-fd-btn';
    btn.click();
    await new Promise((x) => setTimeout(x, 350));
    const li = [...document.querySelectorAll('.fd-menu li')]
      .find((x) => /演示源|demo/i.test(x.querySelector('.nm')?.textContent || ''));
    if (!li) return 'no-demo-opt';
    li.click();
    return 'ok';
  })()`);
  if (chip !== 'ok') return `no-demo-chip(${chip})`;
  await sleep(700);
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
  await sleep(900);
  return 'ok';
}

/** 打开侧栏「搜索」tab —— `#258` 起工具按钮收进「⋯ 更多」下拉（READER_TOOLS），不再常显 */
async function openSearchTab() {
  const clicked = await evaluate(`(async () => {
    const more = document.querySelector('.rd-more-wrap button');
    if (!more) return 'no-more-btn';
    more.click();
    await new Promise((x) => setTimeout(x, 350));
    const item = document.querySelector('[data-more="search"]');
    if (!item) return 'no-search-item';
    item.click();
    return 'ok';
  })()`);
  if (clicked !== 'ok') return `no-toolbar-btn(${clicked})`;
  await sleep(500);
  if (!(await evaluate(`!!document.querySelector('.rd-search-input')`))) return 'no-input';
  return 'ok';
}

/** 填词 + 可选勾正则 + 点搜索，返回说明行/命中数 */
async function doSearch(query, useRegex = false) {
  await evaluate(`(() => {
    const i = document.querySelector('.rd-search-input');
    i.value = ${JSON.stringify(query)};
    i.dispatchEvent(new Event('input', { bubbles: true }));
    const cb = document.querySelector('.rd-search-regex input');
    if (cb.checked !== ${useRegex}) { cb.checked = ${useRegex}; cb.dispatchEvent(new Event('change', { bubbles: true })); }
    return 1;
  })()`);
  await sleep(200);
  const clicked = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.rd-side-tools button')].find((x) => (x.textContent || '').trim() === '搜索');
    if (!b) return 'no-btn';
    b.click(); return 'ok';
  })()`);
  if (clicked !== 'ok') return { err: clicked };
  // 等搜索跑完：进度条消失 + 说明行出现
  await waitFor(`!document.querySelector('.rd-search-prog') && !!document.querySelector('.rd-search-note')`, 60000, 300);
  await sleep(300);
  return await evaluate(`(() => ({
    hits: document.querySelectorAll('.rd-search-hit').length,
    note: document.querySelector('.rd-search-note')?.textContent?.trim() ?? '',
    titles: [...document.querySelectorAll('.rd-search-hit .h')].map((e) => e.textContent.trim()),
    ems: [...document.querySelectorAll('.rd-search-hit .s em')].map((e) => e.textContent),
  }))()`);
}

async function main() {
  console.log(`#146 书内全文搜索 → ${APP}\n`);
  const up = await api('/api/sources').then(() => true).catch(() => false);
  if (!up) { console.log('服务端不可达，终止'); process.exit(1); }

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
  await send('Runtime.enable');
  await send('Page.enable');

  /* ---------------- A. 打开正文 + 搜索 tab ---------------- */
  console.log('===== A. 打开演示书正文 + 侧栏「搜索」tab =====');
  const opened = await openDemoChapter();
  check(opened === 'ok', `打开演示书正文（${opened}）`);
  if (opened !== 'ok') { finish(); return; }
  const tab = await openSearchTab();
  check(tab === 'ok', `工具栏「🔍 搜索」打开了搜索 tab（${tab}）`);
  check((await evaluate(`!!document.querySelector('.rd-search-regex input')`)), '有「正则」开关');
  const keys0 = await cachedKeys();
  const demo0 = keys0.filter((k) => k.startsWith('demo|'));
  /**
   * ★ 这条**不能**断言「翻过一章就该有缓存」——本仓**刻意不在阅读时偷偷攒缓存**
   * （见 `openChapter` 的 `mode` 说明）。「已缓存」只有两个来源：手动「⬇ 离线缓存」、
   * 以及**书架内书籍的自动预缓存窗口**（`#5-5`，默认 20 章）。演示书**没入书架** ⇒ 这里应恰好 0 条。
   * 这正是那个真实分歧的**现场证据**：上游 Legado 阅读时会写盘，所以它的「只搜已缓存」成立；
   * 我们不是 ⇒ 必须靠下面 B 段手动缓存来供数据。
   */
  check(demo0.length === 0, `没入书架的演示书：翻过一章也**不该**有缓存（实得 ${demo0.length} 条）`);

  /* ---------------- B. 只搜已缓存（防空转对子） ---------------- */
  console.log('\n===== B. ★ 只搜已缓存：第 2 章未缓存时搜「第2章」必须 0 条 =====');
  // 演示源正文是按章号生成的模板 ⇒「第2章」只出现在第 2 章
  const before = await doSearch('第2章');
  check(before.hits === 0, `第 2 章未缓存 ⇒ 搜「第2章」0 条（实得 ${before.hits}）`);
  check(/还没有已缓存的正文可搜/.test(before.note), `空缓存时说明行告诉用户**怎么办**（实得「${before.note}」）`);
  check(/加入书架|离线缓存/.test(before.note), '说明行给出两条可行办法（加入书架 / 手动离线缓存）');

  // 用「离线缓存」把 1~3 章缓存下来（确定性，不联网 —— demo 源是内置的）
  // `#258` 起工具按钮收进「⋯ 更多」下拉 —— 先开下拉再点 cache 项
  const dlg = await evaluate(`(async () => {
    const more = document.querySelector('.rd-more-wrap button');
    if (!more) return 'no-more-btn';
    more.click();
    await new Promise((x) => setTimeout(x, 350));
    const item = document.querySelector('[data-more="cache"]');
    if (!item) return 'no-cache-item';
    item.click();
    return 'ok';
  })()`);
  check(dlg === 'ok', `打开离线缓存对话框（${dlg}）`);
  await sleep(400);
  await evaluate(`(() => {
    const ns = [...document.querySelectorAll('.rd-dlg-num')];
    ns[0].value = '1'; ns[0].dispatchEvent(new Event('input', { bubbles: true }));
    ns[1].value = '3'; ns[1].dispatchEvent(new Event('input', { bubbles: true }));
    return 1;
  })()`);
  await clickByText('.rd-dlg-btns button', '确定');
  const cachedOk = await waitFor(`(async () => {
    const db = await new Promise((res) => { const q = indexedDB.open('yuedu-offline'); q.onsuccess = () => res(q.result); });
    return await new Promise((res) => {
      const rq = db.transaction('chapters', 'readonly').objectStore('chapters').openKeyCursor();
      let n = 0;
      rq.onsuccess = () => { const c = rq.result; if (!c) { res(n >= 3); return; } if (String(c.key).startsWith('demo|')) n += 1; c.continue(); };
      rq.onerror = () => res(false);
    });
  })()`, 90000, 500);
  const keys1 = (await cachedKeys()).filter((k) => k.startsWith('demo|'));
  check(cachedOk, `缓存 1~3 章完成（IndexedDB 里 demo 前缀 ${keys1.length} 条）`);

  const after = await doSearch('第2章');
  check(after.hits >= 1, `第 2 章缓存后 ⇒ 搜「第2章」有结果（实得 ${after.hits} 条）`);
  check(/已扫 3\/30 章/.test(after.note), `说明行给出真实缓存范围（实得「${after.note}」）`);
  check(after.titles.some((t) => t.includes('第2章')), `结果的章节名是第 2 章（实得 ${JSON.stringify(after.titles.slice(0, 3))}）`);
  // ★ 反向锁：缓存里只有 1~3 章 ⇒ 结果**不许**来自第 4 章之后（否则说明「其实搜了全书」）
  const laterChapters = after.titles.filter((t) => /第(4|5|6|7|8|9|\d\d)章/.test(t));
  check(laterChapters.length === 0, `结果只来自已缓存的 1~3 章，没有未缓存章节的（越界 ${laterChapters.length} 条）`);

  /* ---------------- C. 结果形状 ---------------- */
  console.log('\n===== C. 结果形状（片段里的 `<em>` 恰好是查询词）=====');
  check(after.ems.length >= 1 && after.ems.every((e) => e === '第2章'),
    `片段高亮的就是查询词（实得 ${JSON.stringify(after.ems.slice(0, 4))}）`);

  /* ---------------- D. 点结果跳转 ---------------- */
  console.log('\n===== D. 点结果 ⇒ 跳到该章 + 命中处标记 =====');
  // `.rd-pos` 位置指示已随工具栏改版移除 ⇒ 改用 store 的 chapterIdx（第 2 章 = 索引 1）
  const idxBefore = await evaluate(`window.__pinia._s.get('reader').chapterIdx ?? -1`);
  await evaluate(`(() => { const h = document.querySelector('.rd-search-hit'); if (!h) return 'no-hit'; h.click(); return 'ok'; })()`);
  const jumped = await waitFor(`window.__pinia._s.get('reader').chapterIdx === 1`, 60000, 400);
  check(jumped, `跳到第 2 章（chapterIdx ${idxBefore} → ${await evaluate(`window.__pinia._s.get('reader').chapterIdx`)}）`);
  const flash = await waitFor(`!!document.querySelector('.rd-hl-flash')`, 15000, 300);
  check(flash, '命中处出现临时标记 `.rd-hl-flash`（否则用户只看到「滚到某段」）');
  const flashText = await evaluate(`document.querySelector('.rd-hl-flash')?.textContent ?? ''`);
  check(flashText.includes('第2章'), `标记覆盖的正是查询词（实得「${flashText}」）`);

  /* ---------------- E. 正则 ---------------- */
  console.log('\n===== E. 正则（含非法正则必须明说）=====');
  await openSearchTab();
  const re = await doSearch('第[0-9]+章', true);
  check(re.hits >= 1, `合法正则「第[0-9]+章」有结果（实得 ${re.hits} 条）`);
  const bad = await doSearch('([', true);
  check(bad.hits === 0, `非法正则 ⇒ 0 条（实得 ${bad.hits}）`);
  check(/正则表达式无效/.test(bad.note), `非法正则**在说明行明说**而不是静默 0 条（实得「${bad.note}」）`);

  /* ---------------- F. 说明行口径 ---------------- */
  console.log('\n===== F. 说明行如实说明范围 =====');
  await openSearchTab();
  const none = await doSearch('这个词肯定不存在xyzzy');
  check(none.hits === 0 && /没有找到匹配内容/.test(none.note), `搜不到时明说「没有找到匹配内容」（实得「${none.note}」）`);
  check(/只搜已缓存的正文/.test(none.note), '仍如实标注搜索范围（不把「没缓存」伪装成「没找到」）');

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
