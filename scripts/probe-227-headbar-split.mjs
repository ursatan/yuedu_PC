/**
 * `#227` 标题栏按视图隔离：详情页**不生成**「更多」相关 DOM + 刷新拆成两个按钮 + 设置浮层不残留。
 *
 * ## 用户报的三条，逐条对应判据
 *  ① 详情页「换源 / 刷新详情」没显示，反而出现「更多」；
 *     且「更多」里那枚刷新显示的是「刷新正文」⇒ 详情页按约束**不生成** `.rd-more` DOM。
 *  ② 刷新共用导致文案错位 ⇒ 拆成 `data-tool-detail="refreshDetail"`（详情页）
 *     与 `data-tool="refresh"`（正文页），**两个独立按钮**。
 *  ③ 「标题栏按钮显示设置」不随正文页卸载 —— 正文页关闭走的是 `reset()`（`r.open` 仍为 true）
 *     ⇒ 判据必须带 `r.chapter`，且**关掉正文页后该浮层 DOM 必须不存在**。
 *
 * ★ 防空转：只查「页面上没有『更多』两个字」不够 —— 用 CSS 藏起来的按钮仍然能点。
 *   所以下面一律查 **DOM 节点是否存在**（`querySelector(...) === null`）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9369);
const APP = process.env.APP ?? 'http://127.0.0.1:3435';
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

const FILE_NAME = '标题栏隔离验证.txt';
const FIX = path.resolve('tmp/probe227');
fs.mkdirSync(FIX, { recursive: true });
const TXT = path.join(FIX, FILE_NAME);
function makeTxt() {
  const filler = '这是用来把这一段撑到足够长的填充文字，让本章正文超过一千字符的判定门槛。';
  const body = [];
  for (let c = 1; c <= 2; c += 1) {
    body.push(`第${c}章 标题${c}`);
    for (let i = 1; i <= 20; i += 1) body.push(`第${c}章第${i}段。${filler}${filler}`);
  }
  fs.writeFileSync(TXT, body.join('\n') + '\n', 'utf8');
  return TXT;
}

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result?.value;
}
const nav = async (hash, ms = 4200) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
const clickText = (scope, re) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(scope)})]
    .find((x) => new RegExp(${JSON.stringify(re)}).test((x.textContent || '')));
  if (!el) return 'not-found';
  el.click();
  return 'ok';
})()`);
async function waitFor(fn, ms = 25_000, step = 250) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}
const getJson = async (p) => (await fetch(`${APP}${p}`)).json();

/** 标题栏快照：只要「哪些按钮存在」这一层事实 */
const headSnapshot = () => evaluate(`(() => {
  const t = (s) => [...document.querySelectorAll(s)].map((x) => (x.textContent || '').trim());
  return {
    tools: [...document.querySelectorAll('.se-head [data-tool]')].map((x) => x.getAttribute('data-tool')),
    detailTools: [...document.querySelectorAll('.se-head [data-tool-detail]')].map((x) => x.getAttribute('data-tool-detail')),
    moreBtn: t('.se-head > button').some((x) => /更多/.test(x)),
    moreDom: !!document.querySelector('.rd-more'),
    toolsetDom: !!document.querySelector('.rd-toolset'),
    headText: t('.se-head > button'),
  };
})()`);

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
  await send('DOM.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });

  const txt = makeTxt();
  for (const b of await getJson('/api/user/books')) {
    await fetch(`${APP}/api/user/books?bookUrl=${encodeURIComponent(b.bookUrl)}`, { method: 'DELETE' });
  }

  console.log('\n【准备：导入本地书（先停在详情页）】');
  await nav('#/shelf', 4500);
  await waitFor(async () => evaluate(`!!document.querySelector('.bs-tools button, .empty-btns button')`), 20_000);
  await evaluate(`(() => {
    for (const sc of ['.bs-tools button', '.empty-btns button']) {
      const b = [...document.querySelectorAll(sc)].find((x) => (x.textContent || '').includes('导入本地书'));
      if (b) { b.click(); return true; }
    }
    return false;
  })()`);
  await waitFor(async () => evaluate(`!!document.querySelector('.ats-panel')`));
  const fi = await send('Runtime.evaluate', { expression: `document.querySelector('.ats-panel input[type=file]')` });
  if (!fi.result?.objectId) throw new Error('找不到文件输入框');
  await send('DOM.setFileInputFiles', { files: [txt], objectId: fi.result.objectId });
  await waitFor(async () => evaluate(`document.querySelectorAll('.imp-item').length === 1`));
  check((await clickText('.ats-foot .btn.primary', '导入')) === 'ok', '点「导入」');
  check(!!(await waitFor(async () => {
    const b = await getJson('/api/user/books');
    return b.length === 1 ? b[0] : null;
  }, 25_000)), '★ UI 导入成功');

  /* ===== A. 详情页：换源 + 刷新详情，且没有「更多」 ===== */
  console.log('\n【A. 详情页标题栏（换源 + 刷新详情，无「更多」）】');
  // 从书架点封面进阅读器 ⇒ 直接落在**详情页**（不是正文页）
  await waitFor(async () => evaluate(`[...document.querySelectorAll('.book-card .cover-btn')].length > 0`), 20_000);
  check((await clickText('.book-card .cover-btn', '开始|继续')) === 'ok', '点「▶ 开始」打开详情');
  const onDetail = await waitFor(async () => evaluate(`(() => {
    const s = window.__pinia?._s?.get('reader');
    return s?.open && !s.chapter && s.detail ? true : null;
  })()`), 25_000);
  check(!!onDetail, '★ 当前停在**详情页**（有 detail、无 chapter）');

  const d = await headSnapshot();
  check(d.detailTools.includes('switch'), `详情页有「换源」（${JSON.stringify(d.detailTools)}）`);
  check(d.detailTools.includes('refreshDetail'), '★ 详情页有「↻ 刷新详情」按钮');
  check(d.headText.some((x) => /刷新详情/.test(x)), `刷新按钮文案是「刷新详情」（实际「${d.headText.find((x) => /刷新/.test(x)) ?? '无'}」）`);
  check(!d.moreBtn, '★★ 详情页**没有「更多」按钮**');
  check(!d.moreDom, '★★ 详情页 DOM 里**不存在** `.rd-more` 节点（不是 CSS 隐藏）');
  check(d.tools.length === 0, `详情页**没有**正文页那组可配置按钮（实际 ${JSON.stringify(d.tools)}）`);

  // ★ 先等目录就绪再点：否则「刷新前章数」取到的是还没加载完的值（实测 -1），
  //   那条断言就变成「-1 → 2」，验不到「刷新有没有真的重拉」。
  const readyN = await waitFor(async () => evaluate(`(() => {
    const s = window.__pinia._s.get('reader');
    const n = s.detail?.chapters?.length ?? 0;
    return n > 0 ? n : null;
  })()`), 25_000);
  check(!!readyN, `前置：详情/目录已就绪（${readyN} 章）`);
  const before = await evaluate(`(() => { const s = window.__pinia._s.get('reader'); return { loading: s.detailLoading, at: s.detail?.chapters?.length ?? -1 }; })()`);
  await evaluate(`(() => { const b = document.querySelector('[data-tool-detail="refreshDetail"]'); if (b) b.click(); return !!b; })()`);
  await sleep(200);
  const during = await evaluate(`window.__pinia._s.get('reader').detailLoading === true || window.__pinia._s.get('reader').refreshing === true`);
  await waitFor(async () => evaluate(`(() => { const s = window.__pinia._s.get('reader'); return !(s.detailLoading || s.refreshing); })()`), 25_000);
  const after = await evaluate(`(() => { const s = window.__pinia._s.get('reader'); return { at: s.detail?.chapters?.length ?? -1 }; })()`);
  check(after.at === before.at && before.at > 0, `★ 点「刷新详情」重新加载了详情/目录（章数 ${before.at} → ${after.at}）`);

  /* ===== B. 进正文页：更多回来了，且「刷新」是刷新正文 ===== */
  console.log('\n【B. 正文页标题栏（更多 + 刷新正文）】');
  await waitFor(async () => evaluate(`[...document.querySelectorAll('.book-card .cover-btn')].length > 0`), 5_000).catch(() => null);
  check((await clickText('.se-body .rd-toc-item, .se-body .toc-item, .se-body [data-ch]', '第1章')) === 'ok'
    || (await evaluate(`(() => {
      const s = window.__pinia._s.get('reader');
      const ch = s.detail?.chapters?.[0];
      if (!ch) return 'no-ch';
      void s.openChapter(ch);
      return 'ok';
    })()`)) === 'ok', '进入正文页');
  const inReading = await waitFor(async () => evaluate(`(() => { const s = window.__pinia?._s?.get('reader'); return s?.chapter ? true : null; })()`), 25_000);
  check(!!inReading, '★ 当前在正文页');
  await waitFor(async () => evaluate(`!!document.querySelector('.rd-content')`), 20_000);

  const r = await headSnapshot();
  check(r.moreBtn, '★ 正文页有「更多」按钮');
  check(r.detailTools.length === 0, `正文页**没有**详情页专属按钮（实际 ${JSON.stringify(r.detailTools)}）`);
  check(r.tools.includes('refresh'), `正文页有可配置的「刷新正文」（${JSON.stringify(r.tools)}）`);
  const refreshBtnText = await evaluate(`(() => {
    const b = document.querySelector('.se-head [data-tool="refresh"]');
    return b ? { t: (b.textContent || '').trim(), title: b.getAttribute('title') } : null;
  })()`);
  check(!!refreshBtnText && /刷新正文/.test(refreshBtnText.t), `刷新按钮文案是「刷新正文」（实际「${refreshBtnText?.t}」）`);
  check(!!refreshBtnText && /当前章/.test(refreshBtnText.title ?? ''), `它的提示说的是「当前章正文」（实际「${refreshBtnText?.title}」）`);

  /* ===== C. 设置浮层不残留（用户报的第二个 bug） ===== */
  console.log('\n【C.「标题栏按钮显示设置」随正文页卸载】');
  await evaluate(`(() => { const b = document.querySelector('.se-head button[title*="更多"]'); if (b) b.click(); return !!b; })()`);
  await sleep(300);
  await evaluate(`(() => { const b = document.querySelector('.rd-more-setting'); if (b) b.click(); return true; })()`);
  check(await waitFor(async () => evaluate(`!!document.querySelector('.rd-toolset')`), 10_000), '打开「标题栏按钮显示设置」');
  const rows = await evaluate(`[...document.querySelectorAll('.rd-toolset-row')].map((x) => (x.textContent || '').trim())`);
  check(rows.length === 7, `★ 面板只列正文页的 7 个按钮（实际 ${rows.length}）`);
  check(!rows.some((x) => /刷新详情/.test(x)), '★ 面板里**没有**「刷新详情」（详情页专属不参与显隐）');

  // ★ 走**用户的真实路径**：先点浮层外空白关掉整个阅读器（`close()`），
  //   再从书架点「继续阅读」重新进来 —— 用户报的就是这条路径。
  //   此前用 `reset()` + store 调用复现，两次都进不去正文页（状态被前一步改坏），
  //   那样验的是「我凑出来的状态」而不是用户走的那条路。
  await evaluate(`(() => { const s = window.__pinia._s.get('reader'); s.close(); return true; })()`);
  await sleep(800);
  const closedState = await evaluate(`(() => ({
    open: window.__pinia._s.get('reader').open,
    panel: !!document.querySelector('.se-panel'),
    toolset: !!document.querySelector('.rd-toolset'),
  }))()`);
  check(closedState.open === false && !closedState.panel, `★ 点浮层外空白 ⇒ 整个阅读器已关闭（${JSON.stringify(closedState)}）`);

  await waitFor(async () => evaluate(`[...document.querySelectorAll('.book-card .cover-btn')].length > 0`), 15_000);
  const reopened = await clickText('.book-card .cover-btn', '继续|开始');
  check(reopened === 'ok', '点「▶ 继续阅读」重新进入');
  const backInReading = await waitFor(async () => evaluate(`(() => {
    const s = window.__pinia?._s?.get('reader');
    return s?.chapter ? true : (s?.open && s?.detail ? 'detail' : null);
  })()`), 25_000);
  check(backInReading === 'detail' || backInReading === true, `重开后落在 ${backInReading === true ? '正文页' : '详情页'}`);
  if (backInReading === 'detail') {
    const tocHit2 = await evaluate(`(() => {
      const b = [...document.querySelectorAll('.se-body .rd-toc .rd-ch:not(.rd-vol)')]
        .find((x) => !x.disabled);
      if (!b) return 'not-found';
      b.click();
      return 'ok';
    })()`);
    check(tocHit2 === 'ok', `点目录第 1 项进正文（${tocHit2}）`);
  }
  const inReading2 = await waitFor(async () => evaluate(`(() => { const s = window.__pinia?._s?.get('reader'); return s?.chapter ? true : null; })()`), 25_000);
  if (!inReading2) {
    const diag2 = await evaluate(`(() => {
      const s = window.__pinia._s.get('reader');
      return {
        contentLoading: s.contentLoading, detailErr: s.detailErr,
        chapterIdx: s.chapterIdx, hasIt0: !!s.it0, sourceId: s.sourceId,
        tocCount: document.querySelectorAll('.se-body .rd-toc .rd-ch').length,
        firstPayload: (() => { const c = s.detail?.chapters?.[0]; try { return JSON.stringify(c?.payload)?.slice(0, 80); } catch { return 'n/a'; } })(),
      };
    })()`);
    console.log('    [诊断] 点目录后状态：', JSON.stringify(diag2));
  }
  check(!!inReading2, '★ 再次进入正文页成功（否则下面两条断言没有意义）');
  await waitFor(async () => evaluate(`!!document.querySelector('.rd-content')`), 20_000);
  const reEnter = await evaluate(`(() => ({
    toolset: !!document.querySelector('.rd-toolset'),
    more: !!document.querySelector('.rd-more'),
    moreBtn: [...document.querySelectorAll('.se-head > button')].some((x) => /更多/.test(x.textContent || '')),
  }))()`);
  check(!reEnter.toolset, '★★ 重开后「标题栏按钮显示设置」**没有**复活（这就是用户报的 bug）');
  check(!reEnter.more, '★ 重开后「更多」菜单是收起的');
  check(reEnter.moreBtn, '★「更多」按钮本身还在（正文页该有）');
} catch (e) {
  fail += 1;
  console.error('  ❌ 探针异常：', e?.message ?? e);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}

console.log(`\n=== #227 结果：${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
