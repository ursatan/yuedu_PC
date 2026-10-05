/**
 * `#274` 换源改造 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3593 SMOKE_CDP=9503 node scripts/probe-274-switch-source.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  S1 ★ 换源对话框：同类限定搜索 + 归并，出现「其它源」可选按钮，当前源禁用标「（当前）」；
 *  S2 ★★ 换源执行：切到新源后详情/目录加载成功，**按章节名定位续读**（切换前读第 3 章 ⇒ 切换后仍是第 3 章）；
 *  S3 ★★ 书架**双写**：旧源条目保留 + 新源条目入架（同书不同源都在书架）；
 *  S4 ★ 会话隔离：换源搜索不污染全局搜索 store（keyword 仍为空、未发起会话）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3593);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9503);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-274');
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 20000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

let ws, msgId = 0, SID;
const pending = new Map();
function send(method, params = {}, sessionId) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evalJs(expr, sessionId = SID) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error('页面异常：' + JSON.stringify(r.exceptionDetails).slice(0, 260));
  return r.result?.value;
}

function findChromium() {
  const env = process.env.YUEDU_CHROMIUM_PATH;
  if (env) return env;
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  for (const base of [path.join(home, 'AppData/Local/ms-playwright')]) {
    if (!fs.existsSync(base)) continue;
    for (const d of fs.readdirSync(base).filter((x) => x.includes('headless')).sort().reverse()) {
      const p = path.join(base, d, 'chrome-headless-shell-win64/chrome-headless-shell.exe');
      if (fs.existsSync(p)) return p;
    }
  }
  return '';
}

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');
  // ★ 隔离静态源目录（空）⇒ 候选只有 demo 预置 + 导入的 demo 源；否则 491 个真实网络源
  //   在沙箱无网环境全卡超时，换源搜索等到天荒地老
  const BOOK_DIR = path.join(TMP, 'book-empty');
  fs.mkdirSync(BOOK_DIR, { recursive: true });

  const log = fs.openSync(path.join(TMP, 'server.txt'), 'a');
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO,
    env: {
      ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: TMP,
      YUEDU_KV_FILE: path.join(TMP, 'kv.json'), YUEDU_BOOK_DIR: BOOK_DIR,
      YUEDU_CMS_DIR: path.join(REPO, 'apps/server/sources/cms'),
      YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
    },
    stdio: ['ignore', log, log],
  });
  const chrome = spawn(findChromium(), [
    `--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,1000', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true });

  try {
    let up = false;
    for (let i = 0; i < 300; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来');
    check(true, '临时实例已启动（端口 ' + PORT + '，不碰 3000）');

    const imp = await (await fetch(APP + '/api/sources?preferred=demo', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify([{ bookSourceName: '演示源B' }]),
    })).json();
    check(imp.imported === 1, '注册 1 个额外 demo 源（' + JSON.stringify(imp.results?.[0]?.id) + '）');

    let wsUrl = '';
    for (let i = 0; i < 80; i += 1) {
      try { wsUrl = (await (await fetch(`http://127.0.0.1:${CDP}/json/version`, { signal: AbortSignal.timeout(800) })).json()).webSocketDebuggerUrl; if (wsUrl) break; } catch {}
      await sleep(300);
    }
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
      } else if (m.method === 'Page.javascriptDialogOpening') {
        send('Page.handleJavaScriptDialog', { accept: true }, SID).catch(() => {});
      }
    });
    const { targetInfos } = await send('Target.getTargets');
    const attached = await send('Target.attachToTarget', { targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true });
    SID = attached.sessionId;
    await send('Page.enable', {}, SID);
    await send('Runtime.enable', {}, SID);
    await send('Page.navigate', { url: APP + '/#/' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    await sleep(1200);

    /* ===== 打开 demo 书 → 入书架 → 跳第 3 章 ===== */
    const opened = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      const list = await (await fetch('/api/sources?kind=demo')).json();
      const srcId = list.sources[0].id;
      const resp = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sourceId: srcId, action: 'search', keyword: 'x' }) });
      const hit = ((await resp.json()).items || [])[0];
      r.openDetail(srcId, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
      for (let i = 0; i < 60; i += 1) { if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break; await new Promise((x) => setTimeout(x, 300)); }
      const toc = r.detail.chapters || [];
      if (!r.inCurrentShelf) r.addToShelf();
      await new Promise((x) => setTimeout(x, 400));
      await r.openChapter(toc[2]); // 第 3 章
      for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise((x) => setTimeout(x, 300));
      return { ch: r.chapter && r.chapter.title, shelf: r.shelf.length, srcId };
    })()`);
    check(opened?.ch === '第3章 演示章节', '★ 防空转：demo 书已打开在读第 3 章（' + JSON.stringify(opened) + '）');
    check(opened?.shelf === 1, '★ 前置：书架 1 条（旧源条目）');
    const oldKey = await evalJs(`window.__pinia._s.get('reader').currentKey`);
    const oldSrcId = opened.srcId;

    /* ===== S1：打开换源对话框（正文页走「更多」菜单 —— 详情页那枚按钮在 v-if="!r.chapter" 下） ===== */
    const dlg = await evalJs(`(async () => {
      const more = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('更多'));
      if (!more) return 'no-more';
      more.click();
      await new Promise((x) => setTimeout(x, 500));
      const it = document.querySelector('[data-more="switch"]');
      if (!it) return 'no-item';
      it.click();
      return 'ok';
    })()`);
    check(dlg === 'ok', 'S1 前置：「更多」菜单里点「换源」（' + dlg + '）');
    const s1 = await waitFor(() => evalJs(`(() => {
      const mask = document.querySelector('.mask .dlg');
      if (!mask) return null;
      // ★ 必须等 loading 结束再取数（第一次轮询时往往还在转 —— waitFor 拿到 truthy 就返回）
      if (mask.textContent.includes('正在跨源搜索')) return null;
      const btns = [...mask.querySelectorAll('.sw-refs button')];
      const cur = btns.filter((x) => x.disabled);
      const other = btns.filter((x) => !x.disabled);
      return { cur: cur.length, other: other.length, curText: cur[0] && cur[0].textContent };
    })()`), 25000);
    check(!!s1 && !s1.loading && s1.other >= 1, '★ S1 换源对话框：出现其它源可选按钮（' + JSON.stringify(s1) + '）');
    check(!!s1 && s1.cur >= 1 && String(s1.curText).includes('（当前）'), '★ S1-b 当前源禁用并标「（当前）」（' + s1?.curText + '）');

    /* ===== S2/S3：点其它源 ⇒ 切换 + 章节名定位 + 书架双写 ===== */
    await evalJs(`(() => {
      const mask = document.querySelector('.mask .dlg');
      if (!mask) return 'no-dlg';
      const other = [...mask.querySelectorAll('.sw-refs button')].find((x) => !x.disabled);
      if (!other) return 'no-other';
      other.click();
      return 'ok';
    })()`);
    const s2 = await waitFor(async () => {
      const j = await evalJs(`(() => {
        const r = window.__pinia._s.get('reader');
        if (r.detailLoading || r.contentLoading) return null;
        return { ch: r.chapter && r.chapter.title, src: r.sourceId, shelf: r.shelf.length,
                 keys: r.shelf.map((b) => String(b.key).slice(0, 10)) };
      })()`);
      return j && j.src !== oldSrcId ? j : null;
    }, 30000);
    check(!!s2, '★ S2 换源执行：已切到新源（' + JSON.stringify(s2) + '）');
    check(s2?.ch === '第3章 演示章节', '★★ S2-b 按章节名定位续读：切换前第 3 章 ⇒ 切换后仍第 3 章（' + s2?.ch + '）');
    check(s2?.shelf === 2, '★★ S3 书架双写：旧条目保留 + 新条目入架 = 2 条（' + s2?.shelf + '）');
    const s3 = await evalJs(`(() => {
      const r = window.__pinia._s.get('reader');
      const old0 = r.shelf.find((b) => b.key === ${JSON.stringify(oldKey)});
      return { oldKept: !!old0, oldGroup: old0 ? old0.group : null };
    })()`);
    check(!!s3.oldKept, '★ S3-b 旧源条目原样保留在书架（双写语义，非迁移改键）');

    /* ===== S4：会话隔离（导航到搜索页验证 —— search store 惰性，此页从未打开过） ===== */
    await send('Page.navigate', { url: APP + `/?t=${Date.now()}#/search` }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs(`!!window.__pinia && !!window.__pinia._s.get('search')`, SID)) break; await sleep(400); }
    await sleep(1200);
    const s4 = await evalJs(`(() => {
      const ss = window.__pinia._s.get('search');
      return { keyword: ss.keyword, cand: ss.candidates.length, merged: ss.mergedHits.length, searching: ss.searching };
    })()`);
    check(s4.keyword === '' && s4.merged === 0 && !s4.searching, '★ S4 会话隔离：搜索页 keyword 空、无结果 ⇒ 换源搜索未污染全局会话（' + JSON.stringify(s4) + '）');

    console.log('\n===== 结果：通过 ' + pass + ' / 失败 ' + fail + ' =====');
  } finally {
    server.kill();
    chrome.kill();
    console.log('(临时实例已关闭；TMP=' + TMP + ')');
  }
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error('探针异常：', e);
  process.exit(1);
});
