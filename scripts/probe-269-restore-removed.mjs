/**
 * `#269` 恢复已删除源：选择式对话框 + 清空列表 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3575 SMOKE_CDP=9495 node scripts/probe-269-restore-removed.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  V1 前置：磁盘上放 2 个文件源 ⇒ 导入 ⇒ 删除 ⇒ removed = 2（服务端真值）；
 *  V2 点「恢复已删除」⇒ 对话框弹出（不再一键全恢复），默认全选；
 *  V3 ★ 取消其中一个的勾选 ⇒ 「恢复所选 1 个」；
 *  V4 ★ 只恢复所选：确认后服务端 removed 减 1、被取消的那个**仍在** removed 且**没有**回来
 *     （「按选择」的半边）；另一个真的回来（「恢复」的半边）；
 *  V5 ★ 清空已删除：再开对话框 ⇒ 清空 ⇒ removed=0 且两个源**都**回来（墓碑清空 = 全恢复，
 *     对话框文案已写明这个语义）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3575);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9495);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-269');
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 15000, step = 300) {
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
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

  // 磁盘上放两个合法 legado 文件源（墓碑机制的恢复对象就是它们）
  const BOOK_DIR = path.join(TMP, 'books');
  fs.mkdirSync(BOOK_DIR, { recursive: true });
  const mk = (id, name) => JSON.stringify({
    bookSourceUrl: id, bookSourceName: name, bookSourceGroup: '探针',
    searchUrl: 'https://' + id.replace(/^https?:\/\//, '') + '/search?q={{key}}',
    ruleSearch: { bookList: 'class.result', name: 'h3', bookUrl: 'a@href' },
  }, null, 2);
  fs.writeFileSync(path.join(BOOK_DIR, 'probe-restore-a.json'), mk('https://probe-restore-a.com', '探针恢复A'), 'utf8');
  fs.writeFileSync(path.join(BOOK_DIR, 'probe-restore-b.json'), mk('https://probe-restore-b.com', '探针恢复B'), 'utf8');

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
    if (!up) throw new Error('实例没起来：\n' + (fs.readFileSync(path.join(TMP, 'server.txt'), 'utf8').slice(-1200) || '(空)'));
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
    await send('Page.navigate', { url: APP + '/#/source-mgr' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');
    await sleep(1200);

    /* ================= V1. 前置：导入 2 个文件源并删除 ================= */
    console.log('\n【V1 前置：2 个文件源删除 ⇒ removed=2】');
    // ⚠️ loadDir 文件源的 id = **文件名去 .json**（不是 bookSourceUrl）
    const srcList = await (await fetch(APP + '/api/sources')).json();
    const realIds = (srcList.sources ?? [])
      .filter((s) => s.id === 'probe-restore-a' || s.id === 'probe-restore-b')
      .map((s) => s.id);
    check(realIds.length === 2, '★ V1-a 防空转：两个文件源已在库（ids=' + JSON.stringify(realIds) + '）');
    for (const id of realIds) {
      const r = await fetch(APP + '/api/sources/' + encodeURIComponent(id), { method: 'DELETE' });
      const jr = await r.json();
      check(jr.removed === id || jr.softDeleted === true, '删除 ' + id);
    }
    const st = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/sources')).json();
      return (j.removed ?? []).length === 2 ? j.removed : null;
    }, 15000);
    check(!!st, '★ V1 服务端真值：removed = 2（' + JSON.stringify(st) + '）');
    // ★ 前端 store 的 removedIds 是页面加载时拉取的 ⇒ 删除发生在加载后 ⇒ 必须 reload
    await send('Page.navigate', { url: APP + '/?t=' + Date.now() + '#/source-mgr' }, SID); await sleep(1800);
    await sleep(1500);

    /* ================= V2. 对话框弹出 + 默认全选 ================= */
    console.log('\n【V2 对话框：列表 + 默认全选】');
    // ⚠️ reload 后源列表加载（loadMeta）有快有慢 ⇒ 按钮出现必须轮询（固定 sleep 会 flaky）
    const openBtn = await waitFor(() => evalJs(`(() => {
      const b = document.querySelector('[data-restore-open]');
      if (!b) return null;
      b.click();
      return 'ok';
    })()`));
    check(openBtn === 'ok', '★ V2 点「恢复已删除」⇒ 对话框弹出（不是一键全恢复）');
    const dlg = await waitFor(() =>
      evalJs(`(() => {
        const box = [...document.querySelectorAll('.dlg-head b')].find((x) => (x.textContent || '').includes('恢复已删除'));
        if (!box) return null;
        const rows = document.querySelectorAll('.restore-check').length;
        const checked = document.querySelectorAll('.restore-check:checked').length;
        const commit = (document.querySelector('[data-restore-commit]') || {}).textContent || '';
        return { rows, checked, commit: commit.trim() };
      })()`),
    );
    check(!!dlg, '★ V2-b 对话框内容就绪（列表 + 提交按钮）');
    check(dlg?.rows === 2 && dlg?.checked === 2, '★ V2-b 列表 2 项、默认全选（实得 ' + JSON.stringify(dlg) + '）');
    check((dlg?.commit ?? '').includes('恢复所选 2 个'), '按钮 = 恢复所选 2 个（实得 ' + JSON.stringify(dlg?.commit) + '）');

    /* ================= V3. 取消一个 ⇒ 只恢复所选 ================= */
    console.log('\n【V3/V4 按选择恢复：A 回来、B 仍是已删除】');
    // 取消 B 的勾选（第二个复选框；列表顺序 = removedIds 顺序，无妨——按 value 识别）
    const uncheck = await evalJs(`(() => {
      const boxes = [...document.querySelectorAll('.restore-check')];
      const b = boxes.find((x) => x.value.includes('probe-restore-b'));
      if (!b) return 'no-box';
      b.click();
      return 'ok';
    })()`);
    check(uncheck === 'ok', '取消「探针恢复B」的勾选');
    await sleep(300);
    const dlg2 = await evalJs(`(() => {
      const commit = (document.querySelector('[data-restore-commit]') || {}).textContent || '';
      return commit.trim();
    })()`);
    check(String(dlg2).includes('恢复所选 1 个'), '★ V3 按钮变「恢复所选 1 个」（实得 ' + JSON.stringify(dlg2) + '）');
    check((await evalJs(`document.querySelector('[data-restore-commit]').click(); 'ok'`)) === 'ok', '点「恢复所选 1 个」');
    const v4 = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/sources')).json();
      const removed = j.removed ?? [];
      const back = (j.sources ?? []).some((s) => s.id.includes('probe-restore-a'));
      if (removed.length === 1 && removed[0].includes('probe-restore-b') && back) return j;
      return null;
    }, 15000);
    check(!!v4, '★ V4 服务端真值：A 回来了、B 仍在 removed（只恢复所选）');

    /* ================= V5. 清空已删除 ================= */
    console.log('\n【V5 清空已删除 ⇒ 全部回来】');
    await send('Page.navigate', { url: APP + '/?t=' + Date.now() + '#/source-mgr' }, SID); await sleep(1800);
    const reOpen = await waitFor(() => evalJs(`(() => {
      const b = document.querySelector('[data-restore-open]');
      if (!b) return null;
      b.click();
      return 'ok';
    })()`));
    await sleep(400);
    check(reOpen === 'ok', '再开对话框（剩 1 个已删除）');
    const clearBtn = await evalJs(`(() => {
      const b = [...document.querySelectorAll('.mask button')].find((x) => (x.textContent || '').trim() === '清空已删除');
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })()`);
    check(clearBtn === 'ok', '点「清空已删除」（confirm 自动接受）');
    const v5 = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/sources')).json();
      const okRemoved = (j.removed ?? []).length === 0;
      const back = (j.sources ?? []).some((s) => s.id.includes('probe-restore-b'));
      return okRemoved && back ? j : null;
    }, 15000);
    check(!!v5, '★ V5 服务端真值：removed=0 且 B 也回来了（清空 = 全恢复，与对话框文案一致）');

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
