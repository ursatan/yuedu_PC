/**
 * `#266` 净化规则导入：预览对话框 + 去重 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3565 SMOKE_CDP=9485 node scripts/probe-266-rule-import.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  A 导入对话框真的弹出；预览统计与手工核算一致（共解析 6 = 新增 2 + 重复 2 + 错误 2？——
 *    实际用例：2 新 + 2 重复（1 库内 + 1 批内）+ 1 缺 pattern + 1 非对象 = 6 条）；
 *  B ★ **服务端真值**：点「导入 N 条」后 `GET /api/user/replace-rules` 真的多出新规则
 *    （界面上消失 ≠ 没落库；轮询等 reconcile 落盘）；
 *  C 「重复 → 覆盖」：替换内容真的变，且 **id / order 不变**（覆盖 ≠ 删了重插）；
 *  D 「重复 → 跳过」：同批再导 ⇒ 总数不变；
 *  E ★ 防空转：非法 JSON ⇒ 错误提示 + 导入按钮禁用（否则「预览 0 条也能点导入」）；
 *  F URL 通道全链路（服务端抓取 → core 解析 → 预览统计）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3565);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9485);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-266');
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

/** Vue v-model：原生 setter + input 事件（直接赋值不会触发 Vue 的响应式） */
const fillTa = (json) => evalJs(`(() => {
  const ta = document.querySelector('.mask textarea.ta');
  if (!ta) return 'no-ta';
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, ${JSON.stringify(json)});
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return 'ok';
})()`);

const clickMaskBtn = (text) => evalJs(`(() => {
  const b = [...document.querySelectorAll('.mask button')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(text)});
  if (!b) return 'no-btn';
  b.click();
  return 'ok';
})()`);

const previewStats = () => evalJs(`(() => {
  const stats = [...document.querySelectorAll('.mask .stat')].map((s) => ({
    label: (s.textContent || '').replace(/[0-9]/g, '').trim(),
    n: Number((s.querySelector('b') || {}).textContent || -1),
  }));
  const rows = [...document.querySelectorAll('.mask .tbl tbody tr')].map((tr) =>
    [...tr.querySelectorAll('td')].map((td) => (td.textContent || '').trim()).join(' | '));
  const errs = document.querySelectorAll('.mask .errs li').length;
  const foot = (document.querySelector('.mask .dlg-foot .primary') || {}).textContent || '';
  const errLine = (document.querySelector('.mask .err') || {}).textContent || '';
  const errsText = [...document.querySelectorAll('.mask .errs li')].map((li) => (li.textContent || '').trim());
  return { stats, rows, errs, foot, errLine, errsText };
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

/** F 段用：本地起一个小 HTTP 服务，回一份规则数组 JSON（URL 通道的抓取目标） */
function startRuleServer(rules) {
  return new Promise((resolve) => {
    const srv = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(rules));
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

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
    await send('Page.navigate', { url: APP + '/#/settings' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');

    /* ================= 前置：设置页 → 净化面板；先放一条「库里已有」的规则 ================= */
    console.log('\n【前置 打开设置 → 净化】');
    // ⚠️ 设置页要等路由渲染（第一版只等了 __pinia 就点 ⇒ .settings-nav-item 还不存在）
    await waitFor(() => evalJs(`document.querySelectorAll('.settings-nav-item').length > 0`), 20000);
    const opened = await evalJs(`(async () => {
      const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => (x.textContent || '').trim() === '净化');
      if (!b) return 'no-nav:' + [...document.querySelectorAll('.settings-nav-item')].map((x) => x.textContent.trim()).slice(0, 10).join('/');
      b.click();
      await new Promise((x) => setTimeout(x, 800));
      return !!document.querySelector('[data-rr-new]') ? 'ok' : 'no-panel';
    })()`);
    check(opened === 'ok', '净化面板已打开（' + opened + '）');
    if (opened !== 'ok') throw new Error('面板没打开，后面没法验');

    const putRule = async (patch) => {
      const r = await fetch(APP + '/api/user/replace-rules', {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch),
      });
      return r.json();
    };
    const dup = await putRule({ name: '探针重复', pattern: 'DUPPATTERN', replacement: '' });
    check(!!dup.id, '前置：库里已有一条「探针重复 / DUPPATTERN」（id=' + dup.id + '）');
    // ⚠️ 判重对照的是**前端 store**（写权威在前端 ⇒ 真实用户的规则本来就在 store 里）。
    //   探针用服务端 API 直灌 ⇒ 必须让 store hydrate 一次，否则 existingKeys 为空、
    //   「库内重复」会被判成新增（第一版就栽在这 —— 那是探针前置失真，不是产品缺陷）。
    const hyd = await evalJs(`(async () => {
      await window.__pinia._s.get('replaceRules').hydrate();
      const rs = window.__pinia._s.get('replaceRules').sorted;
      return { n: rs.length, hasDup: rs.some((r) => r.pattern === 'DUPPATTERN') };
    })()`);
    check(hyd?.hasDup === true, '★ 前端 store 已对齐且含 DUPPATTERN（store 内 ' + hyd?.n + ' 条）');
    const before = await serverRules();
    const beforeCount = before.length;
    const dupId = before.find((r) => r.pattern === 'DUPPATTERN').id;

    /* ================= A. 导入对话框 + 预览统计 ================= */
    console.log('\n【A 导入对话框：预览 = 新增 2 / 重复 2 / 错误 2】');
    const openDlg = await evalJs(`(() => {
      const b = document.querySelector('[data-rr-import]');
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })()`);
    const dlgUp = await waitFor(() => evalJs(`!!document.querySelector('.mask .dlg-head')`));
    check(openDlg === 'ok' && !!dlgUp, '点「导入」⇒ 预览对话框弹出（' + openDlg + '）');

    // 6 条：R1 新 / R2 新 / R3=库内重复 / R4a+R4b=批内重复 / R5 缺 pattern / R6 非对象
    const batch = JSON.stringify([
      { name: '探针A', pattern: 'AAAPATTERN', replacement: 'X' },
      { name: '探针B', pattern: 'BBBPATTERN', replacement: 'Y', scopeContent: false },
      { name: '探针重复', pattern: 'DUPPATTERN', replacement: '' },
      { name: '批内重复', pattern: 'INBATCH', replacement: 'Z' },
      { name: '批内重复', pattern: 'INBATCH', replacement: 'Z' },
      { name: '缺pattern' },
      '不是对象',
    ]);
    check((await fillTa(batch)) === 'ok', '粘贴 7 条混合内容（2 新 + 2 重复 + 2 错误 + 1 条批内重复的另一份 = 实际 7 条）');
    await sleep(500);
    const s1 = await previewStats();
    const byLabel = {};
    for (const s of s1.stats) byLabel[s.label] = s.n;
    check(byLabel['新增'] === 3, '★ 新增 = 3（探针A / 探针B / 批内第一条 —— 批内重复的第一份出现时就是新增，第二份才算重复；实得 ' + byLabel['新增'] + '）\n      rows = ' + JSON.stringify(s1.rows, null, 0));
    check(byLabel['重复'] === 2, '★ 重复 = 2（1 条库内 + 1 条批内；实得 ' + byLabel['重复'] + '）');
    check(byLabel['错误'] === 2, '★ 错误 = 2（缺 pattern + 非对象；实得 ' + byLabel['错误'] + '）');
    check(s1.foot.includes('导入 3 条'), '默认「重复→跳过」⇒ 按钮文案 = 导入 3 条（实得 ' + JSON.stringify(s1.foot.trim()) + '）');

    /* ================= B. 提交 + 服务端真值 ================= */
    console.log('\n【B 点导入 ⇒ 服务端真的多了 2 条】');
    check((await clickMaskBtn('导入 3 条')) === 'ok', '点「导入 3 条」');
    const afterB = await waitFor(async () => {
      const list = await serverRules();
      return list.some((r) => r.pattern === 'AAAPATTERN') && list.some((r) => r.pattern === 'BBBPATTERN') ? list : null;
    }, 15000);
    check(!!afterB, '★ 服务端真值：AAAPATTERN / BBBBPATTERN 都落库了（轮询等 reconcile）');
    check(afterB.filter((r) => r.pattern === 'DUPPATTERN').length === 1, '库内重复没被再插一份（DUPPATTERN 仍 1 条）');
    check(afterB.filter((r) => r.pattern === 'INBATCH').length === 1, '批内重复没被再插一份（INBATCH 仍 1 条）');
    check(afterB.length === beforeCount + 3, '总数 = 导入前 + 3（' + beforeCount + ' → ' + afterB.length + '）');
    const bRule = afterB.find((r) => r.pattern === 'BBBPATTERN');
    check(bRule?.scopeContent === false, '显式 scopeContent=false 被保留（规范化没有吃掉它）');

    /* ================= C. 重复 → 覆盖（id / order 不变） ================= */
    console.log('\n【C 重复 → 覆盖：内容变、id/order 不变】');
    const beforeC = (await serverRules()).find((r) => r.pattern === 'AAAPATTERN');
    // 重新打开对话框（上一次导入成功后已自动关闭）
    await evalJs(`document.querySelector('[data-rr-import]').click()`);
    await waitFor(() => evalJs(`!!document.querySelector('.mask textarea.ta')`));
    await fillTa(JSON.stringify([{ name: '探针A', pattern: 'AAAPATTERN', replacement: 'CHANGED' }]));
    await sleep(500);
    const s2 = await previewStats();
    const by2 = {};
    for (const s of s2.stats) by2[s.label] = s.n;
    check(by2['新增'] === 0 && by2['重复'] === 1, '同内容再导 ⇒ 新增 0 / 重复 1（实得 ' + by2['新增'] + '/' + by2['重复'] + '）');
    check((await clickMaskBtn('重复 → 覆盖')) === 'ok', '选「重复 → 覆盖」');
    await sleep(300);
    const s3 = await previewStats();
    check((s3.foot || '').includes('导入 1 条'), '按钮文案变「导入 1 条」（实得 ' + JSON.stringify(s3.foot.trim()) + '）');
    check((await clickMaskBtn('导入 1 条')) === 'ok', '点「导入 1 条」');
    const afterC = await waitFor(async () => {
      const list = await serverRules();
      const hit = list.find((r) => r.pattern === 'AAAPATTERN');
      return hit && hit.replacement === 'CHANGED' ? hit : null;
    }, 15000);
    check(!!afterC, '★ 服务端真值：AAAPATTERN 的替换内容变成 CHANGED');
    if (!afterC) throw new Error('AAAPATTERN 没落库');
    check(afterC.id === beforeC.id, '★ 覆盖保留原 id（' + beforeC.id + '）—— 不是删了重插');
    check(afterC.order === beforeC.order, '★ 覆盖保留原 order（' + beforeC.order + '）');

    /* ================= D. 重复 → 跳过：总数不变 ================= */
    console.log('\n【D 重复 → 跳过：再导同批，总数不变】');
    const countD = (await serverRules()).length;
    await evalJs(`document.querySelector('[data-rr-import]').click()`);
    await waitFor(() => evalJs(`!!document.querySelector('.mask textarea.ta')`));
    await fillTa(JSON.stringify([{ name: '探针A', pattern: 'AAAPATTERN', replacement: 'CHANGED' }]));
    await sleep(500);
    // 默认就是「重复 → 跳过」
    const s4 = await previewStats();
    check((s4.foot || '').includes('导入 0 条'), '跳过模式下导入按钮 = 0 条（不可导入；实得 ' + JSON.stringify(s4.foot.trim()) + '）');
    check((await serverRules()).length === countD, '总数不变（' + countD + '）');
    await clickMaskBtn('取消');

    /* ================= E. 防空转：非法 JSON ⇒ 错误提示 + 按钮禁用 ================= */
    console.log('\n【E 防空转：非法输入不能导入】');
    await evalJs(`document.querySelector('[data-rr-import]').click()`);
    await waitFor(() => evalJs(`!!document.querySelector('.mask textarea.ta')`));
    await fillTa('这不是 JSON');
    await sleep(500);
    const s5 = await previewStats();
    check(
      s5.errs >= 1 && s5.errsText.join(' ').includes('不是合法的规则 JSON'),
      '★ 非法 JSON ⇒ 错误清单里有明确原因（errs=' + s5.errs + '，' + JSON.stringify(s5.errsText.slice(0, 2)) + '）',
    );
    const disabled = await evalJs(`(() => {
      const b = document.querySelector('.mask .dlg-foot .primary');
      return b ? b.disabled : null;
    })()`);
    check(disabled === true, '★ 导入按钮禁用（预览都解析不出来 ⇒ 不能点）');
    await clickMaskBtn('取消');

    /* ================= F. URL 通道全链路（服务端抓取 → 解析） ================= */
    console.log('\n【F URL 通道：服务端抓取 → core 解析 → 预览】');
    const { srv, port: urlPort } = await startRuleServer([
      { name: 'URL规则1', pattern: 'URLP1', replacement: '' },
      { name: 'URL规则2', pattern: 'URLP2', replacement: 'W' },
    ]);
    const pv = await (await fetch(APP + '/api/user/replace-rules/import-preview', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: `http://127.0.0.1:${urlPort}/rules.json` }),
    })).json();
    check(pv.parsedTotal === 2 && (pv.rules ?? []).length === 2 && (pv.errors ?? []).length === 0,
      '★ 服务端抓取 + 解析：2 条规则 0 错误（实得 ' + JSON.stringify({ t: pv.parsedTotal, n: (pv.rules ?? []).length }) + '）');
    srv.close();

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
