/**
 * `#270` 阅读样式串扰详情页 —— 隔离验收 ＋ 现有净化规则**启动自动去重**验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3567 SMOKE_CDP=9487 node scripts/probe-270-style-isolation.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  D 现有规则去重（用户 2026-10-04「先将现有的净化规则去重」）：
 *    D1 ★ 服务端预置两条**同 name+pattern、不同 id**（= 用户库 51 组重复的形态）；
 *    D2 页面加载（hydrate → 去重 → reconcile 推回）⇒ 服务端从 2 条变 1 条；
 *    D3 ★ 保留 order 最前那条、删后导入的；D4 再 reload 一次不复活（localStorage 也没了）。
 *  S 样式隔离（详情态不吃阅读配色）：
 *    S1 ★ 详情态：`.se-panel` 无内联 background、computed 底色 = 面板 CSS 底色（--bg-1）；
 *    S2 改全局阅读底色（PATCH prefs.bgStr）；
 *    S3 ★ 详情态（重开详情）**不吃**新底色 —— 这就是用户报的 bug 的反断言；
 *    S4 ★ 阅读态（进章节）**吃**新底色 —— 证明改动没把阅读端弄坏（成对断言的另一面）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3567);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9487);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-270');
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 9000, step = 300) {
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
  if (r.exceptionDetails) throw new Error('页面异常：' + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}

async function serverRules() {
  const r = await fetch(APP + '/api/user/replace-rules');
  const j = await r.json();
  return j.rules ?? [];
}
async function putRule(patch) {
  const r = await fetch(APP + '/api/user/replace-rules', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch),
  });
  return r.json();
}

function findChromium() {
  const env = process.env.YUEDU_CHROMIUM_PATH;
  if (env) return env;
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  for (const base of [path.join(home, 'AppData/Local/ms-playwright'), path.join(home, '.cache/ms-playwright')]) {
    if (!fs.existsSync(base)) continue;
    for (const d of fs.readdirSync(base).filter((x) => x.includes('headless')).sort().reverse()) {
      for (const sub of ['chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-headless-shell-win64/chrome.exe']) {
        const p = path.join(base, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return '';
}

/** 打开 demo 源第一本书的**详情**（不进章节） */
const OPEN_DETAIL = `(async () => {
  try {
    const r = window.__pinia._s.get('reader');
    const list = await (await fetch('/api/sources?kind=demo')).json();
    const srcId = list.sources && list.sources[0] && list.sources[0].id;
    const resp = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceId: srcId, action: 'search', keyword: 'x' }) });
    const hit = ((await resp.json()).items || [])[0];
    if (!hit) return { err: 'no-hit' };
    r.openDetail(srcId, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
    for (let i = 0; i < 60; i += 1) {
      if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break;
      await new Promise((x) => setTimeout(x, 300));
    }
    return { hasDetail: !!r.detail, chapters: r.detail?.chapters?.length ?? 0, inChapter: !!r.chapter };
  } catch (e) { return { err: String((e && e.message) || e) }; }
})()`;

const panelBg = () => evalJs(`(() => {
  const p = document.querySelector('.se-panel');
  if (!p) return { has: false };
  const cs = getComputedStyle(p);
  return { has: true, inline: (p.getAttribute('style') || ''), computed: cs.backgroundColor };
})()`);

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

  const log = fs.openSync(path.join(TMP, 'server.txt'), 'a');
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO,
    env: {
      ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: TMP,
      YUEDU_KV_FILE: path.join(TMP, 'kv.json'),
      YUEDU_BOOK_DIR: path.join(REPO, 'data/sources/book-482'),
      YUEDU_CMS_DIR: path.join(REPO, 'apps/server/sources/cms'),
      YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
    },
    stdio: ['ignore', log, log],
  });
  const chrome = spawn(findChromium(), [
    `--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  try {
    let up = false;
    for (let i = 0; i < 300; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来：\n' + (fs.readFileSync(path.join(TMP, 'server.txt'), 'utf8').slice(-1200) || '(空)'));
    check(true, '临时实例已启动（端口 ' + PORT + '，不碰 3000）');

    /* ================= D. 现有规则去重（先于页面加载预置） ================= */
    console.log('\n【D 启动自动去重】');
    const a = await putRule({ name: '重复规则', pattern: 'SAMEPAT', replacement: 'old', order: 1 });
    const b = await putRule({ name: '重复规则', pattern: 'SAMEPAT', replacement: 'old', order: 9 });
    check(a.id !== b.id, '★ D1 预置两条同 name+pattern、不同 id（' + a.id + ' / ' + b.id + '）');
    const pre = await serverRules();
    check(pre.length === 2 && pre.filter((r) => r.pattern === 'SAMEPAT').length === 2,
      '★ D1-b 防空转：服务端此刻确实有 2 条同 key（共 ' + pre.length + ' 条）');

    // 页面加载 ⇒ hydrate → 去重 → reconcile 推回 ⇒ 服务端变 1 条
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
    const attached = await send('Target.attachToTarget', {
      targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true,
    });
    SID = attached.sessionId;
    await send('Page.enable', {}, SID);
    await send('Runtime.enable', {}, SID);
    await send('Page.navigate', { url: APP + '/#/' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }

    const deduped = await waitFor(async () => {
      const list = await serverRules();
      if (list.length === 1) return list;
      return null;
    }, 20000);
    check(!!deduped, '★ D2 页面加载后服务端从 2 条变 1 条（hydrate 去重 → reconcile 推回）');
    const after = deduped ?? (await serverRules());
    check(after[0]?.id === a.id,
      '★ D3 保留 order 最前的原件（id=' + a.id + ' order=' + a.order + '），删后导入的（id=' + b.id + ' order=' + b.order + '）—— 实得 '
      + JSON.stringify(after.map((x) => ({ id: x.id, order: x.order, name: x.name }))));

    // D4 reload 一次不复活（localStorage 也被去重了）
    await send('Page.navigate', { url: APP + `/?t=${Date.now()}#/` }, SID);
    await sleep(2500);
    const again = await waitFor(async () => (await serverRules()).length === 1, 15000);
    check(!!again, '★ D4 再 reload ⇒ 仍是 1 条（localStorage 里的重复也被清了，不复活）');

    /* ================= S. 样式隔离 ================= */
    console.log('\n【S 详情态不吃阅读配色】');
    const od = await evalJs(OPEN_DETAIL);
    check(od?.hasDetail === true && od?.inChapter === false, '打开 demo 详情（未进章节，' + od?.chapters + ' 章）');

    const bg1 = await panelBg();
    check(bg1.has === true, '详情浮层已渲染');
    check(!(bg1.inline || '').includes('background'), '★ S1 详情态 .se-panel 无内联 background（inline=' + JSON.stringify(bg1.inline.slice(0, 80)) + '）');
    check(bg1.computed !== 'rgba(0, 0, 0, 0)', '详情态面板有实底色（' + bg1.computed + ' = CSS 的 --bg-1）');
    const detailBgBefore = bg1.computed;

    // 改全局阅读底色：bgStr（白天主题底色）
    const NEW_BG = '#102030';
    const pr = await fetch(APP + '/api/user/prefs', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bgStr: NEW_BG }),
    });
    check(pr.ok, '★ S2 PATCH prefs.bgStr = ' + NEW_BG);
    // ★ reload 让前端 store 重拉 prefs（PATCH 只改服务端，store 里的 readStyle 是快照 ——
    //   第一版不 reload ⇒ S4-b 吃的还是旧底色，那是探针失真不是产品缺陷）
    await send('Page.navigate', { url: APP + `/?t=${Date.now()}#/` }, SID);
    await sleep(2500);
    await evalJs(OPEN_DETAIL);
    await sleep(800);
    const bg2 = await panelBg();
    check(bg2.computed === detailBgBefore, '★ S3 改了阅读底色后，详情态面板底色**不变**（' + bg2.computed + '）—— 用户报的串扰已隔离');

    // 阅读态：进章节 ⇒ 面板吃新底色（成对断言的另一面）
    const inCh = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      const toc = r.detail?.chapters ?? [];
      if (!toc.length) return { err: 'no-toc' };
      await r.openChapter(toc[Math.min(1, toc.length - 1)]);
      for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise((x) => setTimeout(x, 300));
      return { inChapter: !!r.chapter };
    })()`);
    check(inCh?.inChapter === true, '进入第 2 章（阅读态）');
    const bg3 = await panelBg();
    const wantRgb = 'rgb(16, 32, 48)';
    check(bg3.inline.includes('background'), '★ S4 阅读态 .se-panel 恢复内联 background（inline 含 background）');
    check(
      bg3.computed === wantRgb || bg3.computed.includes('16, 32, 48'),
      '★ S4-b 阅读态面板底色 = 新阅读底色 ' + wantRgb + '（实得 ' + bg3.computed + '）⇒ 隔离没弄坏阅读端',
    );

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
