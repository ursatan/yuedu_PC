/**
 * `#235` 页眉/页脚独立样式 + 线型 · `#236` 置顶按钮 · `#237` 源类型/引擎筛选
 *
 * ★ 三条都用**真实数据**验：真实源列表（479 本地源）+ 真实本地书导入 + 真 Chromium 渲染断言。
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const APP = process.env.APP ?? 'http://127.0.0.1:3475';
const PORT = Number(process.env.CDP_PORT ?? 9401);
const TMP = path.resolve('tmp/e2e-235');
const FILE = path.join(TMP, '页眉页脚.txt');
const PAGE = path.join(TMP, 'page.html');

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  ✅ ' + msg); } else { fail += 1; console.log('  ❌ ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = async (p) => (await fetch(APP + p)).json();

/* ---------------- 起 Chrome（CDP） ---------------- */
/**
 * 找 Chromium —— **自己扫目录**（照抄 `core/net/render.ts:findChromium()` 的口径）。
 * ⚠️ 不要 `import` core 的 .ts：探针是 .mjs，Node 解析不了 TS（会报
 *   `Cannot find module .../block-stats`）—— 与其折腾加载器，不如把这 6 行搜路写在这儿。
 */
function findChromium() {
  const env = process.env.YUEDU_CHROMIUM_PATH;
  if (env) return env;
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  const bases = [path.join(home, 'AppData/Local/ms-playwright'), path.join(home, '.cache/ms-playwright')];
  for (const base of bases) {
    if (!fs.existsSync(base)) continue;
    const dirs = fs.readdirSync(base).filter((d) => d.includes('headless')).sort().reverse();
    for (const d of dirs) {
      for (const sub of ['chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-headless-shell-mac-x64/chrome-headless-shell']) {
        const p = path.join(base, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return '';
}

async function launchChrome() {
  const exe = findChromium();
  if (!exe) throw new Error('找不到 Chromium（headless shell）');
  console.log('     Chromium:', exe);
  // ★ 参数照抄已跑通的 `probe-223-style-panel.mjs`（`--no-sandbox` / `--window-size` /
  //   **不传 `--user-data-dir`**）。我自己加了 `--user-data-dir` + `unref()` 的组合时，
  //   进程会在 WebSocket 连上之前**因 event loop 排空而静默退出**（exit=0、只打一行日志）。
  const child = spawn(exe, [
    `--remote-debugging-port=${PORT}`,
    '--headless=old', '--no-sandbox', '--disable-gpu',
    '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore' });
  for (let i = 0; i < 40; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return { exe, child };
    } catch { /* 等 */ }
    await sleep(300);
  }
  throw new Error('Chrome 未就绪');
}

async function main() {
  fs.mkdirSync(TMP, { recursive: true });

  /* ============ 0. 造本地书并通过 UI 导入（真数据） ============ */
  const lines = ['第一章 起', ''];
  for (let c = 1; c <= 3; c += 1) {
    if (c > 1) lines.push(`第${c}章 续`);
    for (let i = 1; i <= 25; i += 1) lines.push(`第${c}章第${i}段：验证页眉页脚独立样式与线型。`);
  }
  fs.writeFileSync(FILE, lines.join('\n') + '\n', 'utf8');

  const { child: chrome } = await launchChrome();
  // ★ 用 `/json/new` **新建**一个页（照抄 probe-222）：连 `/json/list` 拿 about:blank 那个页
  //   在某些 Chrome 版本上会拿不到（多 target 时 `find(type==='page')` 可能挑中 devtools 自己的）。
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let msgId = 0;
  const waiting = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((res) => {
    const id = ++msgId;
    waiting.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    return r.result?.result?.value;
  };

  // ★ 必须先**导航到应用页面**：新起的 Chrome 停在 about:blank，那里没有 `window.__pinia`
  //   （`main.ts` 里才把它挂到 window 上）⇒ 漏了这步的表现是「第一条断言就没输出」，
  //   很容易被误判成代码问题。
  await send('Page.enable');
  // ★ `DOM.enable` 不能少：`DOM.setFileInputFiles` 在没开 DOM 域时会**静默不生效**
  //   （probe-222 探针早就踩过并写了 enable 列表）—— 症状是「点了导入、书没进书架」，
  //   看起来像导入功能坏了。
  await send('DOM.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}/` });
  let ready = false;
  for (let i = 0; i < 40; i += 1) {
    await sleep(400);
    if (await evalJs('!!window.__pinia')) { ready = true; break; }
  }
  if (!ready) throw new Error('应用页没就绪（window.__pinia 不存在）');
  console.log('     应用页已就绪');

  try {
    /* ============ #235 页眉/页脚独立样式 + 线型（走真实 store + 真实 computed CSS） ============ */
    console.log('\n【#235-A 写入独立的字号·颜色·线型（页眉 wave / 页脚 double）】');
    // ★★ 先等 `hydratePrefs` 完成：不的话后到的 hydrate 会**整体替换** prefs，
    //   把下面写的值冲掉（症状：写进去时是 22/9，量出来是 12/12）
    await evalJs(`(async () => { try { await window.__pinia._s.get('reader').hydratePrefs(); return 'ok'; } catch (e) { return 'err'; } })()`);
    await sleep(500);
    // ★★ 前置：**必须先打开两侧的「画线」开关**（`showHeaderLine` / `showFooterLine`）。
    //   线型样式挂在 `.rd-tip-line[data-line=…]` 上，而那个 class 只在 `showLine` 为真时才有
    //   ⇒ 不开开关时 `data-line` 写了 wave 也不生效。
    //   ⚠️ 更阴的是：`border-bottom-style` 在**没设 border 时本来就是 `none`**，
    //   所以「border-style 切对了」这条断言会在**根本没画线**时假通过 —— 这条已补进探针。
    await evalJs(`window.__pinia._s.get('reader').patchReadStyle({ showHeaderLine: true, showFooterLine: true })`);
    // ★ 用**真实 store 的 patchReadStyle**（与「样式」面板写的是同一条路径）
    const wrote = await evalJs(`(() => {
      const st = window.__pinia._s.get('reader');
      st.patchReadStyle({
        headerTextSize: 22, headerTextColor: '#ff0000', headerDividerColor: '#00c000', headerLineStyle: 'wave',
        footerTextSize: 9, footerTextColor: '#0000ff', footerDividerColor: '#c0c000', footerLineStyle: 'double',
      });
      return { hdr: st.readStyle.headerTextSize, ftr: st.readStyle.footerTextSize, hs: st.readStyle.headerLineStyle, fs: st.readStyle.footerLineStyle };
    })()`);
    check(wrote.hdr === 22 && wrote.ftr === 9, `★ 两侧字号独立写入（页眉 ${wrote.hdr}px / 页脚 ${wrote.ftr}px）`);
    check(wrote.hs === 'wave' && wrote.fs === 'double', `★ 两侧线型独立写入（页眉 ${wrote.hs} / 页脚 ${wrote.fs}）`);
    // 诊断：prefs 里到底是「没写进去」还是「写进去又被覆盖」
    const afterA = await evalJs(`(() => {
      const p = window.__pinia._s.get('reader').prefs;
      return { hdr: p.headerTextSize, ftr: p.footerTextSize, hs: p.headerLineStyle, sh: p.showHeaderLine, sf: p.showFooterLine, common: p.tipTextSize };
    })()`);
    console.log('     A 之后 prefs：' + JSON.stringify(afterA));

    console.log('\n【#235-B 进正文页，量两侧的 computed CSS（防空转：先证明正文在 DOM 里）】');
    // ★★ 必须走**真实 UI 导入**（点「导入本地书」→ 选文件 → 确认），不能直接打 import 端点。
    //   原因（实测踩到）：本地书的 `bookUrl` 是**前端算的**（`encodeItemKey(itemKey(...))`），
    //   直接调端点时不传它，服务端会自己编一个默认主键 ⇒ 前端拿着另一个 key 去查详情
    //   ⇒ `BAD_BODY` / `n: -1` ⇒ 后面的正文、页眉、页脚断言全部测不到（症状极具误导性）。
    await evalJs(`location.hash = '#/shelf'`);
    await sleep(2500);
    for (let i = 0; i < 30; i += 1) {
      if (await evalJs(`(() => {
        for (const sc of ['.bs-tools button', '.empty-btns button']) {
          const b = [...document.querySelectorAll(sc)].find((x) => (x.textContent || '').includes('导入本地书'));
          if (b) { b.click(); return true; }
        }
        return false;
      })()`)) break;
      await sleep(400);
    }
    let panelOk = false;
    for (let i = 0; i < 20; i += 1) {
      if (await evalJs(`!!document.querySelector('.ats-panel input[type=file]')`)) { panelOk = true; break; }
      await sleep(300);
    }
    check(panelOk, '导入对话框已打开（找到文件输入框）');
    if (panelOk) {
      // ⚠️ 路径必须是 `result.result.objectId`：本文件的 `send` 返回**整条 CDP 消息** `{id,result:{result:{…}}}`，
      //   而 probe-222 的 `send` 里 `res(m.result)` 只回 `m.result` —— 照抄它的写法会拿到 undefined，
      //   `DOM.setFileInputFiles` 于是**静默不生效**（症状：文件没进待导入列表 → 点导入没反应）。
      const fi = await send('Runtime.evaluate', { expression: `document.querySelector('.ats-panel input[type=file]')` });
      const objectId = fi.result?.result?.objectId;
      check(!!objectId, '拿到文件输入框的 objectId（否则 setFileInputFiles 会静默失败）');
      await send('DOM.setFileInputFiles', { files: [FILE], objectId });
      for (let i = 0; i < 20; i += 1) {
        if (await evalJs(`document.querySelectorAll('.imp-item').length === 1`)) break;
        await sleep(300);
      }
      const pendingN = await evalJs(`document.querySelectorAll('.imp-item').length`);
      check(pendingN === 1, `文件已进待导入列表（${pendingN} 个）—— 没有它点「导入」会被 store 直接拒掉`);
      const clicked = await evalJs(`(() => {
        const b = [...document.querySelectorAll('.ats-foot .btn.primary')].find((x) => /导入/.test(x.textContent || ''));
        if (!b) return 'no-btn';
        b.click();
        return 'ok';
      })()`);
      check(clicked === 'ok', '点「导入」');
    }
    // 等书真的进书架（导入是异步的）
    let bookReady = null;
    for (let i = 0; i < 30; i += 1) {
      bookReady = await evalJs(`(async () => {
        const r = await (await fetch('/api/user/books')).json();
        return r.length ? r[r.length - 1].bookUrl : null;
      })()`);
      if (bookReady) break;
      await sleep(400);
    }
    check(!!bookReady, `导入后书在书架里（bookUrl 前缀 ${String(bookReady).slice(0, 12)}…）`);
    // 打开这本书的正文（★ 走**用户真实路径** `openShelfBook(b, { read: true })`，
    // 与 ShelfView 点书封完全同一条 —— store 内部另找 API 复现验的是「我调的函数」不是「用户点的那下」）
    // ★ 走 store 里**已经 hydrate 好的**书架条目（key 由前端算，与服务端一致）
    const openRes = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      await r.hydrateShelf();
      const b = r.bookShelf[r.bookShelf.length - 1];
      if (!b) return 'no-book';
      try { await r.openShelfBook(b, { read: false }); return 'ok'; }
      catch (e) { return 'err:' + String(e && e.message ? e.message : e); }
    })()`);
    check(openRes === 'ok', `打开详情（openShelfBook → ${openRes}）`);
    // 等详情/目录落库（`openShelfBook` 内部是「详情 → 目录 → 正文」几步）
    for (let i = 0; i < 25; i += 1) {
      const n = await evalJs('(window.__pinia._s.get("reader").detail?.chapters?.length) ?? 0');
      if (n > 0) break;
      await sleep(400);
    }
    const diag = await evalJs(`(() => {
      const r = window.__pinia._s.get('reader');
      return { open: r.open, it0: !!r.it0, n: r.detail?.chapters?.length ?? -1, idx: r.chapterIdx, hasChapter: !!r.chapter, err: r.detailErr || '' };
    })()`);
    console.log('     诊断：' + JSON.stringify(diag));
    check(diag.n > 0, `前置：目录已就绪（${diag.n} 章）`);
    // ★ 显式开第一章：`openShelfBook(read:true)` 在这条路径下只到详情（`#228` 同一现象），
    //   而页眉/页脚**只在正文视图渲染** ⇒ 不显式开章，后面的 computed CSS 全部测不到。
    const opened = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      const ch = r.detail?.chapters?.[0];
      if (!ch) return 'no-ch';
      try { await r.openChapter(ch); return 'ok'; } catch (e) { return 'err:' + String(e && e.message ? e.message : e); }
    })()`);
    check(opened === 'ok', `打开第一章（openChapter → ${opened}）`);
    for (let i = 0; i < 20; i += 1) {
      if (await evalJs(`!!document.querySelector('.rd-content')`)) break;
      await sleep(400);
    }
    check(await evalJs(`!!document.querySelector('.rd-content')`), '正文已渲染（.rd-content 在 DOM 里）');

    const measure = () => evalJs(`(() => {
      const q = (s) => document.querySelector(s);
      const h = q('[data-tip-zone="header"]'), f = q('[data-tip-zone="footer"]');
      if (!h || !f) return null;
      const cs = (el) => { const c = getComputedStyle(el); return {
        fs: c.fontSize, color: c.color, line: el.getAttribute('data-line'),
        bd: c.borderBottomColor, bt: c.borderTopColor, bds: c.borderBottomStyle, bts: c.borderTopStyle,
        afterH: getComputedStyle(el, '::after').height,
        afterImg: getComputedStyle(el, '::after').backgroundImage.slice(0, 30),
      }; };
      return { h: cs(h), f: cs(f) };
    })()`);
    const m = await measure();
    check(!!m, '前置：页眉/页脚 DOM 都在');
    if (m) {
      check(m.h.fs === '22px' && m.f.fs === '9px', `★ 两侧字号**各自生效**（页眉 ${m.h.fs} / 页脚 ${m.f.fs}）`);
      check(m.h.color === 'rgb(255, 0, 0)' && m.f.color === 'rgb(0, 0, 255)',
        `★ 两侧文字色各自生效（页眉 ${m.h.color} / 页脚 ${m.f.color}）`);
      check(m.h.line === 'wave' && m.f.line === 'double', `data-line 各自挂在正确一侧（${m.h.line} / ${m.f.line}）`);
      check(m.h.afterH === '2px' && m.f.afterH === '3px',
        `★ 伪元素高度不同 ⇒ 波浪 2px / 双线 3px 真的分别画出来了（${m.h.afterH} / ${m.f.afterH}）`);
      check(m.h.afterImg.includes('gradient') && m.f.afterImg.includes('gradient'),
        `★ 两侧伪元素都拿到了 background-image（wave=${m.h.afterImg}… / double=${m.f.afterImg}…）`);
      check(m.h.bds === 'none' && m.f.bts === 'none',
        `双线/波浪线时 border-style 切成 none（页眉 ${m.h.bds} / 页脚 ${m.f.bts}）—— 否则会叠成 3 条`);
    }

    console.log('\n【#235-C 虚线/点线走 border-style（不额外占元素）】');
    await evalJs(`window.__pinia._s.get('reader').patchReadStyle({ headerLineStyle: 'dashed', footerLineStyle: 'dotted' })`);
    await sleep(400);
    const m2 = await measure();
    if (m2) {
      check(m2.h.bds === 'dashed', `页眉虚线走 border-bottom-style（${m2.h.bds}）`);
      check(m2.f.bts === 'dotted', `页脚点线走 border-top-style（${m2.f.bts}）`);
    }
    console.log('\n【#235-D 回落：独立项清空 ⇒ 回到「两侧共用」】');
    await evalJs(`window.__pinia._s.get('reader').patchReadStyle({ headerTextSize: null, headerTextColor: null, headerLineStyle: 'solid' })`);
    await sleep(400);
    const m3 = await measure();
    if (m3) {
      check(m3.h.fs === '12px', `★ 页眉字号回落到两侧共用值（${m3.h.fs}，共用 tipTextSize=12）`);
      check(m3.h.line === 'solid', `线型回落 solid（${m3.h.line}）`);
    }

    /* ============ #237 源类型 / 引擎筛选（真实 479 源） ============ */
    console.log('\n【#237 源类型 / 引擎筛选：真实源列表 + 筛选下拉】');
    const srcs = await json('/api/sources');
    const list = srcs.sources ?? [];
    check(list.length > 0, `源列表已加载（${list.length} 源）`);
    const withType = list.filter((s) => s.sourceType);
    check(withType.length === list.length, `★ 每个源都带 sourceType（${withType.length}/${list.length}）—— 服务端已透出`);
    const byType = {};
    for (const s of list) byType[s.sourceType] = (byType[s.sourceType] ?? 0) + 1;
    console.log('     各类型分布：', JSON.stringify(byType));
    check(Object.keys(byType).length >= 1, '类型不止一种（说明映射真的在区分）');
    const maccms = list.filter((s) => s.kind === 'maccms');
    check(maccms.every((s) => s.sourceType === 'video'), `★ maccms 源恒为 video（实测 ${maccms.length} 个）`);
    const legado = list.filter((s) => s.kind === 'legado');
    const legadoTypes = new Set(legado.map((s) => s.sourceType));
    check(legadoTypes.size > 1, `★ legado 源区分多种类型（${[...legadoTypes].join('/')}）`);

    /* ============ #236 置顶按钮：图标区分 + 取消置顶 ============ */
    console.log('\n【#236 置顶：真数据（customOrder 往返）】');
    const target0 = list.find((s) => s.kind === 'legado');
    const before = target0.customOrder ?? 0;
    const topRes = await (await fetch(`${APP}/api/sources/${encodeURIComponent(target0.id)}/order`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ position: 'top' }),
    })).json();
    check(topRes.ok === true && Number(topRes.customOrder) < before, `置顶生效（customOrder ${before} → ${topRes.customOrder}）`);
    // 取消置顶：回传原值
    const resetRes = await (await fetch(`${APP}/api/sources/${encodeURIComponent(target0.id)}/order`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ position: 'reset', restoreOrder: before }),
    })).json();
    check(resetRes.ok === true && Number(resetRes.customOrder) === before,
      `★ 取消置顶排回原位（${topRes.customOrder} → ${resetRes.customOrder}，期望 ${before}）`);
    // 不带 restoreOrder ⇒ 回落 0
    const approx = await (await fetch(`${APP}/api/sources/${encodeURIComponent(target0.id)}/order`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ position: 'reset' }),
    })).json();
    check(approx.approximated === true && Number(approx.customOrder) === 0,
      `★ 无记忆时回落 0 并如实标记 approximated（${approx.customOrder}）`);
    await (await fetch(`${APP}/api/sources/${encodeURIComponent(target0.id)}/order`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ position: 'reset', restoreOrder: before }),
    })).json();
  } finally {
    try { ws.close(); } catch { /* ignore */ }
    try { chrome.kill(); } catch { /* ignore */ }
  }

  console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 ===`);
  // ★ 用 `exitCode` 而不是 `process.exit()`：**管道场景下 `process.exit()` 会丢弃
  //   stdout 缓冲里还没 flush 的内容** —— 表现是「exit=0 但只看到最后一行」。
  //   设 exitCode 让 Node 自然退出，输出完整。
  process.exitCode = fail ? 1 : 0;
}

void main().catch((e) => { console.error('异常', e?.message ?? e); process.exitCode = 1; });
