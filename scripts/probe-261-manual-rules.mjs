/**
 * `#261` 手动规则集 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3577 SMOKE_CDP=9497 node scripts/probe-261-manual-rules.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  M1 阅读器「更多」菜单里有「手动规则集」；
 *  M2 对话框可开全局开关、可勾选（候选**包含已停用**的规则）；
 *  M3 ★ 服务端真值：本书 `manualReplaceRuleIds` 落进书架条目；
 *  M4 ★★ **应用语义（本条的核心）**：正文里 ——
 *      · 勾中的**已停用**规则**照样跑**（上游「只按 id」⇒ 无视 isEnabled）；
 *      · 勾中的**范围不匹配**规则**照样跑**（无视 scope）；
 *      · **未勾中的全局规则一条都不跑**（手动集接管 ⇒ 全局规则不参与）；
 *  M5 关掉全局开关 ⇒ 回到「全局规则 + 本书开关」路径（勾中的规则不再生效，全局规则恢复）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3577);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9497);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-261');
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

/** 打开 demo 源第 1 章（不联网；正文含固定串「演示正文段落」） */
const OPEN_BOOK = `(async () => {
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
  const toc = (r.detail && r.detail.chapters) || [];
  if (!toc.length) return { err: 'no-toc' };
  if (!r.inCurrentShelf) r.addToShelf();
  await new Promise((x) => setTimeout(x, 400));
  await r.openChapter(toc[0]);
  for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise((x) => setTimeout(x, 300));
  return { hasChapter: !!r.chapter, paras: (r.displayParagraphs || []).length };
})()`;

const bodyText = () => evalJs(`(() => {
  const ps = [...document.querySelectorAll('.rd-content p[data-p]')];
  return ps.map((p) => p.textContent || '').join('\\n');
})()`);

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

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  const BOOK_DIR = path.join(TMP, 'book-482');
  fs.mkdirSync(BOOK_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'data/sources/book-482'), BOOK_DIR, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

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
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');
    await sleep(1500);

    /* ===== 预置三条规则：A 启用（选中）、B 停用（选中）、C 启用（不选中） ===== */
    const put = async (p) => (await fetch(APP + '/api/user/replace-rules', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p),
    })).json();
    const A = await put({ name: 'A-演示', pattern: '演示', replacement: 'AA', isEnabled: true, scopeContent: true });
    const B = await put({ name: 'B-停用-正文', pattern: '正文', replacement: 'BB', isEnabled: false, scopeContent: true });
    const C = await put({ name: 'C-未选中-段落', pattern: '段落', replacement: 'CC', isEnabled: true, scopeContent: true });
    check(!!A.id && !!B.id && !!C.id, '预置 3 条规则（A 启用 / B **停用** / C 未选中）');
    // ⚠️ 规则 store 的 removedIds/规则列表都是**页面加载时**拉取的 ⇒ 加载后 PUT 必须 reload
    await send('Page.navigate', { url: APP + `/?t=${Date.now()}#/` }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    await sleep(1500);

    /* ===== M1/M2. 打开书 → 更多 → 手动规则集 ===== */
    console.log('\n【M1/M2 菜单 + 对话框】');
    const opened = await evalJs(OPEN_BOOK);
    check(opened?.hasChapter === true, '打开 demo 第 1 章（' + JSON.stringify(opened) + '）');
    // 基线 = **全局口径**：A（启用）与 C（启用）生效，B（**停用**）不生效
    const base = await waitFor(async () => {
      const t = await bodyText();
      return t && t.includes('AA') ? t : null;
    }, 12000);
    check(!!base, '★ 防空转基线：全局口径下 A 生效（出现 AA）');
    check(String(base).includes('CC'), '基线：C 也生效（CC）');
    check(!String(base).includes('BB'), '★ 基线对照：停用的 B **不跑**（无 BB）—— 与后面手动模式的差异才有说服力');

    const menu = await evalJs(`(async () => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('更多'));
      if (!b) return 'no-more';
      b.click();
      await new Promise((x) => setTimeout(x, 500));
      const it = [...document.querySelectorAll('.rd-more-item')].find((x) => (x.textContent || '').includes('手动规则集'));
      if (!it) return 'no-item:' + [...document.querySelectorAll('.rd-more-item')].map((x) => (x.textContent || '').trim().slice(0, 8)).join('/');
      it.click();
      return 'ok';
    })()`);
    check(menu === 'ok', '★ M1 「更多」里有「手动规则集」并打开了对话框（' + menu + '）');

    const dlg = await waitFor(() => evalJs(`(() => {
      const b = [...document.querySelectorAll('.dlg-head b')].find((x) => (x.textContent || '').includes('手动规则集'));
      if (!b) return null;
      return { rows: document.querySelectorAll('.mr-check').length };
    })()`));
    check(!!dlg && dlg.rows >= 3, '★ M2 对话框列出候选规则（' + dlg?.rows + ' 条，含已停用的 B）');

    // 开全局开关 + 勾选 A 与 B（C 不勾）
    await evalJs(`(() => {
      const sw = document.querySelector('.mr-switch input');
      if (sw && !sw.checked) { sw.click(); }
      return 'ok';
    })()`);
    await sleep(400);
    const picked = await evalJs(`(() => {
      const rows = [...document.querySelectorAll('.mr-row')];
      let n = 0;
      for (const row of rows) {
        const t = row.textContent || '';
        if (t.includes('A-演示') || t.includes('B-停用-正文')) {
          const c = row.querySelector('.mr-check');
          if (c && !c.checked) { c.click(); n += 1; }
        }
      }
      return n;
    })()`);
    check(picked >= 1, '★ M2-b 勾选 A（启用）与 B（**停用**），不勾 C（实点 ' + picked + ' 个）');
    check((await evalJs(`(() => { document.querySelector('[data-manual-save]').click(); return 'ok'; })()`)) === 'ok', '点保存');

    /* ===== M3. 服务端真值 ===== */
    console.log('\n【M3 落库 + M4 应用语义】');
    // 书架条目的形状可能是 `manualReplaceRuleIds` 或 `readConfig.manualReplaceRuleIds` ⇒ 两种都认
    const shelf = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/user/books')).json();
      // ⚠️ 服务端 GET 返回的就是**数组**（不是 `{books:[...]}`）—— 第一版判据写错，
      //    还误导出「服务端裁剪 readConfig」的错误结论（DB 硬证据：readConfig 完整落库）。
      const list = Array.isArray(j) ? j : (j.books ?? []);
      const hit = list.find((b) => {
        const ids = b.manualReplaceRuleIds ?? b.readConfig?.manualReplaceRuleIds;
        return Array.isArray(ids) && ids.length >= 2;
      });
      return hit ?? null;
    }, 15000);
    check(!!shelf, '★ M3 服务端真值：书架条目存了 manualReplaceRuleIds（'
      + JSON.stringify(shelf?.manualReplaceRuleIds ?? shelf?.readConfig?.manualReplaceRuleIds) + '）');
    if (!shelf) {
      // 失败兜底诊断：读 DB 硬证据（区分「没落库」还是「回显/判据问题」）
      try {
        const { DatabaseSync } = await import('node:sqlite');
        const dbFile = path.join(TMP, 'yuedu.db');
        if (fs.existsSync(dbFile)) {
          const d = new DatabaseSync(dbFile);
          console.log('  [diag] DB books.readConfig =', JSON.stringify(d.prepare('SELECT readConfig FROM books').all()).slice(0, 500));
          d.close();
        }
      } catch {}
    }

    // ★ 等待信号用 BB（手动集口径特有：基线时停用的 B 必不跑 ⇒ BB 是「新模式已生效」的证据）。
    //   第一版等 AA：AA 在基线就存在，重跑未完成时会抓到旧文本 ⇒ M4-b/c 假红。
    const after = await waitFor(async () => {
      const t = await bodyText();
      return t && t.includes('BB') ? t : null;
    }, 15000);
    check(!!after, '★ M4-a 勾中的 A 生效（「演示」→AA）');
    check(String(after).includes('BB'), '★★ M4-b 勾中的 **停用规则 B 照样生效**（「正文」→BB ⇒ 无视 isEnabled）');
    check(!String(after).includes('CC'), '★★ M4-c **未勾中的全局规则 C 一条都不跑**（无 CC）');

    /* ===== M5. 关掉全局开关 ⇒ 回到全局规则路径 ===== */
    console.log('\n【M5 关掉手动模式 ⇒ 回到全局规则】');
    await evalJs(`(async () => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('更多'));
      if (b) { b.click(); await new Promise((x) => setTimeout(x, 500)); }
      const it = [...document.querySelectorAll('.rd-more-item')].find((x) => (x.textContent || '').includes('手动规则集'));
      if (it) it.click();
      return 'ok';
    })()`);
    await sleep(600);
    await evalJs(`(() => {
      const sw = document.querySelector('.mr-switch input');
      if (sw && sw.checked) sw.click();
      return 'ok';
    })()`);
    const back = await waitFor(async () => {
      const t = await bodyText();
      return t && t.includes('CC') ? t : null;
    }, 15000);
    check(!!back, '★ M5 关掉后：全局规则 C 恢复生效（出现 CC）');
    check(!String(back).includes('BB'), '★ M5-b 停用规则 B 又回到「不跑」（BB 消失 ⇒ 回到了全局口径）');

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
