/**
 * `#267` 主题 / 字典导入交互化 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3569 SMOKE_CDP=9489 node scripts/probe-267-import-preview.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  A 字典导入预览（`#/dict`）：
 *    A1 预览统计与手工核算一致（2 新 + 2 重复（1 库内 + 1 批内）+ 1 缺字段 = 5 条）；
 *    A2 ★ 点「导入 N 条」后服务端真值（`/api/user/dict-rules`）条数正确、内置「海词英文」
 *       不重复出现；A3 跳过模式再导同批 ⇒ 条数不变。
 *  B 主题导入预览（`#/settings` 外观；**真文件**走 CDP `DOM.setFileInputFiles`）：
 *    B1 选文件后弹出预览（不再直接 merge），统计 = 共 3 套 / 新 1 / 重复 1（预置同名主题）/
 *       错误 1（缺名字）；
 *    B2 ★ 「重复 → 覆盖」导入后，服务端 prefs 的 uiThemes 真的有新主题（轮询落盘）；
 *    B3 防空转的另一面：缺名字那套**没有**进库。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3569);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9489);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-267');
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 12000, step = 300) {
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

async function serverDict() {
  const r = await fetch(APP + '/api/user/dict-rules');
  return (await r.json()).rules ?? [];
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

  // 主题包文件（B 段用真文件喂 file input）
  const theme = (name) => ({
    themeName: name, isNightTheme: false,
    primaryColor: '#795548', accentColor: '#E53935',
    backgroundColor: '#F5F5F5', bottomBackground: '#EEEEEE',
    transparentNavBar: false, backgroundImgPath: null,
  });
  const themeBundle = JSON.stringify({
    kind: 'yuedu-themes', v: 1, exportedAt: 0,
    themes: [theme('预览主题A'), theme('已有主题X'), { noName: true, primaryColor: '#123456' }],
  });
  const THEME_FILE = path.join(TMP, 'theme-bundle.json');
  fs.writeFileSync(THEME_FILE, themeBundle, 'utf8');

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
    await send('Page.navigate', { url: APP + '/#/dict' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');
    await waitFor(() => evalJs(`!!document.querySelector('.mask textarea, textarea')`), 15000);

    /* ================= A. 字典导入预览 ================= */
    console.log('\n【A 字典导入：预览 → 确认 → 服务端真值】');
    // 库内重复用内置的「海词英文」；5 条 = 新2 + 库内重复1 + 批内重复1 + 缺url错误1
    const batch = JSON.stringify([
      { name: '探针新A', urlRule: 'http://a/{{key}}' },
      { name: '探针新B', urlRule: 'http://b/{{key}}', enabled: 'false' },
      { name: '海词英文', urlRule: 'http://dup/{{key}}' },
      { name: '探针新A', urlRule: 'http://a/{{key}}' },
      { name: '缺url' },
    ]);
    const openDlg = await evalJs(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('导入'));
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })()`);
    await sleep(500);
    check(openDlg === 'ok', '点「⇩ 导入」⇒ 对话框弹出');
    await evalJs(`(() => {
      const ta = document.querySelector('.mask textarea');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, ${JSON.stringify(batch)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })()`);
    await sleep(400);
    const stats = await evalJs(`(() => {
      const nums = [...document.querySelectorAll('.pv-n')].map((s) => ({
        label: (s.textContent || '').replace(/[0-9]/g, '').trim(),
        n: Number((s.querySelector('b') || {}).textContent || -1),
      }));
      const foot = [...document.querySelectorAll('.dlg-btns .primary')].map((b) => (b.textContent || '').trim()).join('');
      const by = {}; for (const x of nums) by[x.label] = x.n;
      return { by, foot };
    })()`);
    check(stats.by['新增'] === 2 && stats.by['重复'] === 2 && stats.by['错误'] === 1,
      '★ A1 预览统计 = 新增 2 / 重复 2 / 错误 1（实得 ' + JSON.stringify(stats.by) + '）');
    check(stats.foot.includes('导入 4 条'), '默认「重复→覆盖」⇒ 按钮 = 导入 4 条（实得 ' + JSON.stringify(stats.foot) + '）');

    const clickDlgBtn = (text) => evalJs(`(() => {
      const b = [...document.querySelectorAll('.mask .dlg-btns button, .mask button')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(text)});
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })()`);
    check((await clickDlgBtn('导入 4 条')) === 'ok', '点「导入 4 条」');
    const dAfter = await waitFor(async () => {
      const list = await serverDict();
      return list.some((r) => r.name === '探针新A') && list.some((r) => r.name === '探针新B') ? list : null;
    }, 15000);
    check(!!dAfter, '★ A2 服务端真值：探针新A / 探针新B 都落库（轮询等 reconcile）');
    check(dAfter.filter((r) => r.name === '海词英文').length === 1, '库内「海词英文」被覆盖而非新增一份（仍 1 条）');
    check(dAfter.filter((r) => r.name === '探针新A').length === 1, '批内重复没插两份（探针新A 仍 1 条）');
    const countA = dAfter.length;
    const aRule = dAfter.find((r) => r.name === '探针新B');
    check(aRule?.enabled === false, 'enabled: "false" 宽容化生效（探针新B = 停用）');

    // A3 跳过模式：再导同批 ⇒ 条数不变
    await sleep(400);
    await evalJs(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('导入'));
      b.click();
      return 'ok';
    })()`);
    await sleep(400);
    await evalJs(`(() => {
      const ta = document.querySelector('.mask textarea');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, ${JSON.stringify(batch)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })()`);
    await sleep(300);
    check((await clickDlgBtn('重复 → 跳过')) === 'ok', '选「重复 → 跳过」');
    await sleep(200);
    const footSkip = await evalJs(`[...document.querySelectorAll('.dlg-btns .primary')].map((b) => (b.textContent || '').trim()).join('')`);
    // ★ 同一批第二次导入：库里 4 条全都有了 ⇒ 跳过模式可导入 = 0 条（按钮禁用）——
    //   第一版期望「导入 2 条」是探针算错（把「批内第一份算新增」错用到了库里已有的条目上）
    const btnDisabled = await evalJs(`(() => { const b = document.querySelector('.dlg-btns .primary'); return b ? b.disabled : null; })()`);
    check(footSkip.includes('导入 0 条') && btnDisabled === true,
      '★ A3 跳过模式 ⇒ 按钮 = 导入 0 条且禁用（实得 ' + JSON.stringify(footSkip) + ' disabled=' + btnDisabled + '）');
    const afterSkip = await serverDict();
    check(afterSkip.length === countA, '★ A3-b 服务端条数不变（' + countA + '）—— 跳过语义');

    /* ================= B. 主题导入预览（真文件） ================= */
    console.log('\n【B 主题导入：选文件 → 预览 → 确认】');
    // 预置一套同名主题（「已有主题X」）进 prefs ⇒ 预览里它标「重复」
    const prefsNow = await (await fetch(APP + '/api/user/prefs')).json();
    // ⚠️ PATCH uiThemes 是**整体替换** ⇒ 必须带上原有内置 5 套（第一版直接换数组 ⇒
    //    内置主题全丢 ⇒ T 段的「锁定数」断言跟着错 —— 那是探针预置失真，不是产品缺陷）
    const uiThemes = [
      ...(prefsNow.uiThemes ?? []),
      { themeName: '已有主题X', isNightTheme: false, primaryColor: '#111111', accentColor: '#222222', backgroundColor: '#333333', bottomBackground: '#444444', transparentNavBar: false, backgroundImgPath: null, backgroundImgBlur: 0 },
    ];
    await fetch(APP + '/api/user/prefs', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uiThemes }),
    });
    // 重载页面让 store 拿到预置主题，并进外观设置
    await send('Page.navigate', { url: APP + `/?t=${Date.now()}#/settings` }, SID);
    await sleep(2500);
    const secOk = await evalJs(`(async () => {
      const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => (x.textContent || '').trim() === '外观');
      if (!b) return 'no-nav';
      b.click();
      await new Promise((x) => setTimeout(x, 800));
      return 'ok';
    })()`);
    check(secOk === 'ok', '设置 → 外观已打开（' + secOk + '）');

    // `#272`：点「导入…」打开**对话框**（不再是内嵌展开），file input 在对话框里
    const openImp = await evalJs(`(() => {
      const b = document.querySelector('[data-theme-import]');
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })()`);
    check(openImp === 'ok', '点「导入…」⇒ 对话框弹出（' + openImp + '）');
    await sleep(500);
    await send('DOM.enable', {}, SID);
    const doc = await send('DOM.getDocument', {}, SID);
    const q = await send('DOM.querySelectorAll', {
      nodeId: doc.root.nodeId, selector: '.mask input[accept="application/json,.json"]',
    }, SID);
    check(q.nodeIds.length >= 1, '找到对话框里的 file input（' + q.nodeIds.length + ' 个候选）');
    await send('DOM.setFileInputFiles', { files: [THEME_FILE], nodeId: q.nodeIds[0] }, SID);
    await sleep(900);

    const pv = await waitFor(() => evalJs(`(() => {
      const el = [...document.querySelectorAll('h3')].find((x) => (x.textContent || '').includes('导入主题'));
      if (!el) return null;
      const txt = el.closest('div')?.textContent || '';
      const num = (label) => {
        const m = txt.match(new RegExp(label + '\\\\s*(\\\\d+)'));
        return m ? Number(m[1]) : -1;
      };
      return { total: num('共解析'), fresh: num('新增'), dup: num('重复'), err: num('错误') };
    })()`));
    check(!!pv, '★ B1 选文件后出**预览**（对话框内，与粘贴同一条路径）');
    check(pv?.total === 3 && pv?.fresh === 1 && pv?.dup === 1 && pv?.err === 1,
      '★ B1-b 统计 = 共 3 套 / 新 1 / 重复 1 / 错误 1（实得 ' + JSON.stringify(pv) + '）');

    // 选「重复 → 覆盖」并确认；★ `#272` 选中态：点的那个按钮必须真的有 on（用户报「点击无变化」）
    const pickOverwrite = await evalJs(`(() => {
      const b = [...document.querySelectorAll('.mask button.chip')].find((x) => (x.textContent || '').includes('重复 → 覆盖'));
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })()`);
    check(pickOverwrite === 'ok', '点「重复 → 覆盖」');
    await sleep(300);
    const chipState = await evalJs(`(() => {
      const on = [...document.querySelectorAll('.mask button.chip')].map((b) => ({ t: (b.textContent || '').trim(), on: b.className.includes('on') }));
      return on;
    })()`);
    const onBtn = (chipState ?? []).find((x) => x.on);
    check(!!onBtn && onBtn.t.includes('覆盖'),
      '★ B1-c ★ 选中态可见：恰好一个 chip 带 on 且是「覆盖」（实得 ' + JSON.stringify(chipState) + '）');
    const confirm = await evalJs(`(() => {
      const b = document.querySelector('[data-theme-import-commit]');
      if (!b) return 'no-btn';
      window.__probeImportCount = (b.textContent || '').trim();
      b.click();
      return 'ok';
    })()`);
    check(confirm === 'ok', '点确认导入（' + JSON.stringify(await evalJs('window.__probeImportCount')) + '）');
    const themeIn = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/user/prefs')).json();
      return (j.uiThemes ?? []).some((t) => t.themeName === '预览主题A') ? j.uiThemes : null;
    }, 15000);
    check(!!themeIn, '★ B2 服务端 prefs 真值：uiThemes 里出现「预览主题A」（轮询等落盘）');
    check(!(themeIn ?? []).some((t) => t.noName), '★ B3 防空转的另一面：缺名字那套没有进库');

    /* ================= C. `#272` 裸单主题数据（无 kind 外壳）也能导 ================= */
    console.log('\n【C 裸单主题 / 裸数组（用户给的正是不带 kind 的数据）】');
    await evalJs(`document.querySelector('[data-theme-import]').click()`);
    await sleep(500);
    await evalJs(`(() => {
      const ta = document.querySelector('.mask textarea');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, ${JSON.stringify(JSON.stringify({ themeName: '裸单主题Z', isNightTheme: false, primaryColor: '#4F8CFF', accentColor: '#A070FF', backgroundColor: '#0B0D12', bottomBackground: '#11141B', transparentNavBar: false, backgroundImgPath: null, backgroundImgBlur: 0 }))});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })()`);
    await sleep(400);
    const pvC = await evalJs(`(() => {
      const el = [...document.querySelectorAll('h3')].find((x) => (x.textContent || '').includes('导入主题'));
      const txt = el ? (el.closest('div')?.textContent || '') : '';
      const m = txt.match(/共解析\\s*(\\d+)/);
      return m ? Number(m[1]) : -1;
    })()`);
    check(pvC === 1, '★ C1 裸单主题对象 ⇒ 预览出 1 套（不再「导入失败」；实得 ' + pvC + '）');
    const commitC = await evalJs(`(() => {
      const b = document.querySelector('[data-theme-import-commit]');
      if (!b || b.disabled) return 'disabled';
      b.click();
      return 'ok';
    })()`);
    check(commitC === 'ok', '点导入');
    const zIn = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/user/prefs')).json();
      return (j.uiThemes ?? []).some((t) => t.themeName === '裸单主题Z') ? true : null;
    }, 15000);
    check(!!zIn, '★ C2 服务端真值：裸单主题「裸单主题Z」落库');

    /* ================= R. `#271` 净化批量删除所选 ================= */
    console.log('\n【R 净化：批量删除所选】');
    for (const nm of ['探针R1', '探针R2', '探针R3']) {
      await fetch(APP + '/api/user/replace-rules', {
        method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: nm, pattern: 'PAT-' + nm }),
      });
    }
    await send('Page.navigate', { url: APP + `/?t=${Date.now()}#/settings` }, SID);
    await sleep(2500);
    // 去 hydrate 后规则应在 store；打开净化面板
    const navOk = await evalJs(`(async () => {
      const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => (x.textContent || '').trim() === '净化');
      if (!b) return 'no-nav';
      b.click();
      await new Promise((x) => setTimeout(x, 800));
      return !!document.querySelector('[data-rr-new]') ? 'ok' : 'no-panel';
    })()`);
    check(navOk === 'ok', '净化面板已打开（' + navOk + '）');
    // 勾选探针R1 / 探针R2 两行（真实点击行的复选框）
    const pick2 = await evalJs(`(() => {
      const rows = [...document.querySelectorAll('.rr-row')].filter((r) => /探针R1|探针R2/.test(r.textContent || ''));
      if (rows.length < 2) return 'rows=' + rows.length;
      for (const r of rows) r.querySelector('.rr-check').click();
      return 'ok';
    })()`);
    check(pick2 === 'ok', '勾选 探针R1 / 探针R2 两行（' + pick2 + '）');
    check((await evalJs(`document.querySelector('[data-rr-batch-del]') ? 'ok' : 'no-btn'`)) === 'ok',
      '★ 批量条出现「删除所选」按钮');
    const beforeR = (await (await fetch(APP + '/api/user/replace-rules')).json()).rules.length;
    check((await evalJs(`document.querySelector('[data-rr-batch-del]').click(); 'ok'`)) === 'ok', '点「删除所选」（confirm 自动接受）');
    const afterR = await waitFor(async () => {
      const list = (await (await fetch(APP + '/api/user/replace-rules')).json()).rules;
      return list.length === beforeR - 2 ? list : null;
    }, 15000);
    check(!!afterR, '★ R1 服务端真值：删了 2 条（' + beforeR + ' → ' + (beforeR - 2) + '）');
    check(!(afterR ?? []).some((r) => r.name === '探针R1' || r.name === '探针R2') && (afterR ?? []).some((r) => r.name === '探针R3'),
      '★ R2 删的正是所选那两条，探针R3 仍在');

    /* ================= T. `#271` 主题下拉删除 ================= */
    console.log('\n【T 外观：删除命名主题】');
    await send('Page.navigate', { url: APP + `/?t=${Date.now()}#/settings` }, SID);
    await sleep(2500);
    await evalJs(`(async () => {
      const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => (x.textContent || '').trim() === '外观');
      if (b) { b.click(); await new Promise((x) => setTimeout(x, 800)); }
      return 'ok';
    })()`);
    const themesBefore = ((await (await fetch(APP + '/api/user/prefs')).json()).uiThemes ?? []).length;
    check(themesBefore > 0, '前置：命名主题 ' + themesBefore + ' 套（含 C 段导入的「裸单主题Z」）');
    // `#271` 自定义下拉：点开 → 「裸单主题Z」行的 ✕（当前主题/内置主题是 🔒 不可删）
    const openDd = await evalJs(`(() => {
      const b = document.querySelector('[data-theme-dd] > button');
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })()`);
    await sleep(400);
    const dd = await evalJs(`(() => {
      const items = [...document.querySelectorAll('.theme-dd-item')];
      const target = items.find((x) => x.textContent.includes('裸单主题Z'));
      const locked = items.filter((x) => !!x.querySelector('.theme-dd-lock')).length;
      if (!target) return { err: 'no-item:' + items.length };
      const del = target.querySelector('.theme-dd-del');
      if (!del) return { err: 'no-del' };
      del.click();
      return { ok: true, total: items.length, locked };
    })()`);
    check(dd?.ok === true, '★ T0 展开下拉并点「裸单主题Z」的 ✕（列表 ' + dd?.total + ' 项，其中锁定 ' + dd?.locked + '）');
    // 逐项诊断：名称 / 有没有 ✕ / 有没有 🔒（「不猜」原则 —— T0-b 差 1 的真相在这里）
    const ddDiag = await evalJs(`(() => {
      const b = document.querySelector('[data-theme-dd] > button');
      if (!b) return { err: 'no-btn' };
      b.click();
      return new Promise((res) => setTimeout(() => {
        const items = [...document.querySelectorAll('.theme-dd-item')].map((x) => ({
          name: (x.querySelector('.theme-dd-name') || {}).textContent || '',
          del: !!x.querySelector('.theme-dd-del'),
          lock: !!x.querySelector('.theme-dd-lock'),
        }));
        res({ items, active: window.__pinia._s.get('reader').activeUiThemeName });
      }, 300));
    })()`);
    console.log('  (诊断 dd: ' + JSON.stringify(ddDiag) + ')');
    // 期望锁定数 = 内置 5 + （当前生效主题在命名列表里再 +1；新实例可能从未应用 ⇒ 0）
    const activeName = (ddDiag && ddDiag.active) || '';
    const inList = (ddDiag?.items ?? []).some((x) => x.name.split('（')[0] === activeName);
    const expectLock = 5 + (activeName && inList ? 1 : 0);
    check((dd?.locked ?? -1) === expectLock,
      '★ T0-b 不可删数 = 内置 5 + 当前生效 ' + (activeName && inList ? 1 : 0) + ' = ' + expectLock
        + '（实得 ' + (dd?.locked ?? -1) + '，active=' + JSON.stringify(activeName) + '）');
    await sleep(500);
    const delOk = 'ok'; // ✕ 已点击（confirm 由 dialog handler 自动接受）
    const tAfter = await waitFor(async () => {
      const j = await (await fetch(APP + '/api/user/prefs')).json();
      const n = (j.uiThemes ?? []).length;
      return n === themesBefore - 1 && !(j.uiThemes ?? []).some((t) => t.themeName === '裸单主题Z') ? n : null;
    }, 15000);
    check(!!tAfter, '★ T1 服务端真值：uiThemes 从 ' + themesBefore + ' 变 ' + themesBefore + -1 + '，且「裸单主题Z」没了');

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
