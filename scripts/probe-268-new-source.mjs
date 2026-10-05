/**
 * `#268` 新建源：三处入口 + 下拉选引擎 + 占位 + 保存校验 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3573 SMOKE_CDP=9493 node scripts/probe-268-new-source.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  N1 `?new=legado` ⇒ 源列表最前出现「·legado 新建源」占位 + 信息卡提示「未保存」+ 编辑器加载；
 *  N2 ★ 占位**不落服务端**（GET /api/sources 没有 draft: id）；
 *  N3 ★ 空 bookSourceUrl 直接创建 ⇒ **弹错误提示**（Page.javascriptDialogOpening 捕获），
 *     且服务端没有新源；
 *  N4 填好合法 legado 源（CM6 编辑器真实输入）⇒ 创建成功 ⇒ 服务端真值 + 草稿清除；
 *  N5 `?new=maccms` 同链路；
 *  N6 三处入口存在（导航栏「+」/ 工坊新建条 / 源管理「新建源」在「导入源」之后）。
 *
 * ## 踩过的坑（别再踩）
 *  · onMounted 里 `startDraft` 在 `await loadMeta()` 之后 ⇒ 占位出现有延迟 ⇒ 所有出现类断言
 *    必须 `waitFor` 轮询，固定 sleep 会 flaky（第一版 N1 三次两红一绿）。
 *  · 工坊 JSON 编辑区是 **CodeMirror 6**（无裸 textarea）⇒ 填内容用 CDP 真实输入：
 *    focus `.cm-content` + `document.execCommand('selectAll')` + `Input.insertText`。
 *  · legado 占位模板必须带 `ruleSearch: {}`：`detectBookSource` 要求 bookSourceUrl 之外还有
 *    searchUrl/规则对象之一，否则保存被 RULE_PARSE@validate 拦（N4 实测）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3573);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9493);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-268');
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
const alerts = [];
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

async function serverSources() {
  const r = await fetch(APP + '/api/sources');
  return (await r.json()).sources ?? [];
}
const nav = async (hash) => {
  await send('Page.navigate', { url: APP + `/?t=${Date.now()}#${hash}` }, SID);
  await sleep(1800);
};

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

const createBtn = () => evalJs(`(() => {
  const b = [...document.querySelectorAll('.we-actions button')].find((x) => (x.textContent || '').includes('创建源'));
  if (!b || b.disabled) return 'no-btn';
  b.click();
  return 'ok';
})()`);

/** CM6 编辑器真实输入：focus + selectAll + Input.insertText（替换全部内容） */
async function fillJson(obj) {
  const f = await evalJs(`(() => {
    const c = document.querySelector('.ws-mid .cm-content');
    if (!c) return 'no-cm';
    c.focus();
    document.execCommand('selectAll');
    return 'ok';
  })()`);
  if (f !== 'ok') return f;
  await send('Input.insertText', { text: JSON.stringify(obj, null, 2) }, SID);
  await sleep(600);
  return 'ok';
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
        alerts.push(String(m.params?.message ?? ''));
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

    /* ================= N1/N2. legado 占位 ================= */
    console.log('\n【N1/N2 legado 占位：列表置顶 + 编辑器空模板 + 不落服务端】');
    await nav('/workshop?new=legado');
    const st1 = await waitFor(() => evalJs(`(() => {
      const first = document.querySelector('.ws-list .ws-item');
      if (!first || !first.textContent.includes('新建源')) return null;
      const card = document.querySelector('.ws-left .card');
      return {
        firstName: first.textContent.trim(),
        hint: card?.textContent?.includes('未保存的新源') ?? false,
        editor: !!document.querySelector('.ws-mid .cm-editor'),
      };
    })()`));
    check(!!st1, '★ N1 占位出现在源列表（轮询等待 loadMeta 后的 startDraft）');
    check(st1?.firstName.includes('·legado 新建源') === true, '★ N1-b 列表第一项 = 「·legado 新建源」（实得 ' + JSON.stringify(st1?.firstName) + '）');
    check(st1?.hint === true, '★ N1-c 信息卡提示「未保存的新源」');
    check(st1?.editor === true, '编辑器已加载（CM6 JSON 编辑区存在）');
    const srcs1 = await serverSources();
    check(!srcs1.some((s) => String(s.id).startsWith('draft:')), '★ N2 占位不落服务端（无 draft: id）');

    /* ================= N3. 空 bookSourceUrl ⇒ 弹错误 ================= */
    console.log('\n【N3 空必填项 ⇒ 弹错误提示，不入库】');
    await nav('/workshop?new=legado');
    await waitFor(() => evalJs(`(() => {
      const b = [...document.querySelectorAll('.we-actions button')].find((x) => (x.textContent || '').includes('创建源'));
      return b && !b.disabled ? true : null;
    })()`));
    check((await createBtn()) === 'ok', '直接点「创建源」（bookSourceUrl 为空）');
    const sawAlert = await waitFor(() => (alerts.length >= 1 ? alerts : null), 12000);
    check(!!sawAlert && /不能为空/i.test(alerts[0] ?? ''),
      '★ N3 弹出错误提示（对齐上游 non_null_name_url；alerts=' + JSON.stringify(alerts) + '）');
    const srcs3 = await serverSources();
    check(!srcs3.some((s) => String(s.bookSourceName ?? '').includes('新建源') || String(s.id).startsWith('draft:')),
      '★ N3-b 服务端仍没有新源（失败不入库）');

    /* ================= N4. 合法 legado 源创建成功 ================= */
    console.log('\n【N4 填好必填项 ⇒ 创建成功】');
    await nav('/workshop?new=legado');
    await waitFor(() => evalJs(`(() => {
      const b = [...document.querySelectorAll('.we-actions button')].find((x) => (x.textContent || '').includes('创建源'));
      return b && !b.disabled ? true : null;
    })()`));
    check((await fillJson({
      bookSourceUrl: 'https://probe-new.example.com',
      bookSourceName: '探针新建源',
      bookSourceGroup: '探针',
      ruleSearch: {},
    })) === 'ok', '在 CM6 编辑器真实输入完整源数据');
    check((await createBtn()) === 'ok', '点「创建源」');
    const created = await waitFor(async () => {
      const list = await serverSources();
      const hit = list.find((s) => String(s.id).includes('probe-new')) ?? null;
      if (!hit) {
        const msg = await evalJs(`(document.querySelector('.we-msg') || {}).textContent || ''`);
        if (msg && !msg.includes('RULE_PARSE')) console.log('  (诊断 saveMsg: ' + JSON.stringify(msg) + ')');
      }
      return hit;
    }, 15000);
    check(!!created, '★ N4 服务端真值：新源入库（id=' + (created?.id ?? '-') + '）');
    const afterN4 = await waitFor(() => evalJs(`(() => {
      // ★ 精确匹配占位名：真源名「探针新建源」也含「新建源」三个字，宽匹配会永远红
      const draftRow = [...document.querySelectorAll('.ws-list .ws-item')].some((x) => (x.textContent || '').includes('·legado 新建源'));
      const hint = (document.querySelector('.ws-left .card')?.textContent || '').includes('未保存的新源');
      return !draftRow && !hint ? { ok: true } : null;
    })()`), 12000);
    check(!!afterN4, '★ N4-b 草稿清除（占位行 + 「未保存」提示都消失）');

    /* ================= N5. maccms 占位 + 创建 ================= */
    console.log('\n【N5 maccms 占位 + 创建】');
    await nav('/workshop?new=maccms');
    const st5 = await waitFor(() => evalJs(`(() => {
      const first = document.querySelector('.ws-list .ws-item');
      if (!first || !first.textContent.includes('新建源')) return null;
      return first.textContent.trim();
    })()`));
    check(String(st5).includes('·maccms 新建源'), '★ N5 maccms 占位（实得 ' + JSON.stringify(st5) + '）');
    check((await fillJson({ name: '探针CMS源', apiUrl: 'https://probe-cms.example.com/api.php/provide/vod' })) === 'ok',
      '在 CM6 编辑器输入 maccms 源数据');
    check((await createBtn()) === 'ok', '点「创建源」');
    const createdCms = await waitFor(async () => {
      const list = await serverSources();
      return list.find((s) => String(s.id).includes('probe-cms')) ?? null;
    }, 15000);
    check(!!createdCms, '★ N5-b maccms 新源入库（id=' + (createdCms?.id ?? '-') + '）');

    /* ================= N6. 三处入口存在 ================= */
    console.log('\n【N6 三处入口存在】');
    await nav('/workshop');
    const entries = await waitFor(() => evalJs(`(() => {
      const wsNew = !!document.querySelector('.ws-newbar button');
      const navBtn = [...document.querySelectorAll('.header-actions button')].length > 0;
      return wsNew && navBtn ? { wsNew, navBtn } : null;
    })()`));
    check(!!entries, '入口① 工坊左栏「＋ 新建源」+ 入口② 导航栏「+」都存在');
    // ★★ `#268` 回归（用户 2026-10-04 实测报「点 + 没弹出引擎选择」）：
    //    根因是 el-dropdown 的直接子级被 el-tooltip 夹了一层 ⇒ 现在必须真的弹出菜单。
    const ddOpen = await evalJs(`(() => {
      const btns = [...document.querySelectorAll('.header-actions button')];
      if (!btns.length) return 'no-btn';
      btns[0].click();
      return 'ok';
    })()`);
    await sleep(600);
    const menu = await waitFor(() => evalJs(`(() => {
      const items = [...document.querySelectorAll('.el-dropdown-menu__item')].map((x) => (x.textContent || '').trim());
      return items.length >= 2 ? items : null;
    })()`), 8000);
    check(ddOpen === 'ok' && !!menu, '★ N6-b 点导航栏「+」⇒ **真的弹出**引擎选择菜单（' + JSON.stringify(menu) + '）');
    check((menu ?? []).some((t) => t.includes('legado')) && (menu ?? []).some((t) => t.includes('CMS')),
      '★ N6-c 菜单含 legado 源 / CMS 源两项');
    // 点 legado ⇒ 应跳工坊并带 ?new=legado
    await evalJs(`(() => {
      const it = [...document.querySelectorAll('.el-dropdown-menu__item')].find((x) => (x.textContent || '').includes('legado'));
      if (it) it.click();
      return 'ok';
    })()`);
    const jumped = await waitFor(() => evalJs(`location.hash.includes('workshop') && location.hash.includes('new=legado') ? location.hash : null`), 10000);
    check(!!jumped, '★ N6-d 点「legado 源」⇒ 跳转 /workshop?new=legado（实得 ' + JSON.stringify(jumped) + '）');
    await nav('/source-mgr');
    const mgrBtn = await waitFor(() => evalJs(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('新建源'));
      const imp = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('导入源'));
      if (!b || !imp) return null;
      const all = [...document.querySelectorAll('button')];
      return all.indexOf(imp) < all.indexOf(b) ? 'ok' : 'order';
    })()`));
    check(mgrBtn === 'ok', '入口③ 源管理「新建源」在「导入源」之后（' + mgrBtn + '）');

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
