/**
 * `#248` 样式面板重构的探针。
 *
 * ## 覆盖三件事（都是用户 2026-10-03 22:00 报的）
 * A. **Tab 合并**：移除独立的「下划线」「背景与颜色」Tab，内容收进「样式预设」。
 * B. **预设整套应用**：单击预设要**连下划线一起**生效
 *    （此前内置预设只有 9 个颜色键 ⇒「点了预设但下划线没变」）。
 *    ★ 对照上游：`readConfig.json` 的 6 个预设**一个 `underline*` 字段都没有**
 *    ⇒ 下划线纳入预设是**本仓按用户要求做的增强**，不是照抄。
 * C. **读取端尊重 `shareLayout`**：用户实测「**只有『病宠成瘾』这一本样式不生效**」。
 *    真因：`readStyle = mergeReadStyle(prefs, currentReadStyleOverride)` **不看开关**，
 *    而那本书有 9 个键的本书覆盖 ⇒ 改全局对它毫无影响；其余书 `readStyle=null` ⇒ 都跟全局。
 *
 * ## 探针纪律（见 MEMORY）
 * 临时实例（换端口 + 独立 `YUEDU_DATA_DIR`）；目录名带随机后缀、不 rmSync；
 * **走内置 demo 源进正文**（零网络、不依赖 sources store；详情页标题栏没有「样式」按钮，必须真有 chapter）；
 * 页面文本匹配用 `includes`；模板字符串内部注释里不能有反引号。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3491);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = 9437;
const REPO = path.resolve('.');

// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-248');
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK  ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws, msgId = 0;
const pending = new Map();
function send(method, params = {}, sessionId) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evalJs(expr, sessionId) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error('页面异常：' + JSON.stringify(r.exceptionDetails).slice(0, 300));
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
  const BOOK_DIR = path.join(TMP, 'book-482');
  const CMS_DIR = path.join(TMP, 'cms');
  fs.mkdirSync(BOOK_DIR, { recursive: true });
  fs.mkdirSync(CMS_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'data/sources/book-482'), BOOK_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'apps/server/sources/cms'), CMS_DIR, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

  const srvLog = path.join(TMP, 'server.txt');
  const out = fs.openSync(srvLog, 'a');
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO,
    env: {
      ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: TMP,
      YUEDU_KV_FILE: path.join(TMP, 'kv.json'), YUEDU_BOOK_DIR: BOOK_DIR,
      YUEDU_CMS_DIR: CMS_DIR, YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
    },
    stdio: ['ignore', out, out],
  });
  const chrome = spawn(findChromium(), [
    `--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  try {
    let up = false;
    for (let i = 0; i < 80; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来：\n' + (fs.readFileSync(srvLog, 'utf8').slice(-1200) || '(空)'));
    check(true, '临时实例已启动（不碰 3000）');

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
      }
    });
    const { targetInfos } = await send('Target.getTargets');
    const { sessionId } = await send('Target.attachToTarget', {
      targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true,
    });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);

    await send('Page.navigate', { url: APP + '/#/' }, sessionId);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', sessionId)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', sessionId))) throw new Error('应用没挂载');

    // ---- 用内置 demo 源进正文（零网络；详情页没有「样式」按钮，必须有 chapter）----
    const opened = await evalJs(`(async () => {
      try {
        const r = window.__pinia._s.get('reader');
        const list = await (await fetch('/api/sources?kind=demo')).json();
        const srcId = list.sources && list.sources[0] && list.sources[0].id;
        if (!srcId) return { err: 'no-demo' };
        const resp = await fetch('/api/run', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sourceId: srcId, action: 'search', keyword: 'x' }),
        });
        const hit = ((await resp.json()).items || [])[0];
        if (!hit) return { err: 'no-hit' };
        r.openDetail(srcId, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
        for (let i = 0; i < 80; i += 1) {
          if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break;
          await new Promise(x => setTimeout(x, 300));
        }
        const toc = (r.detail && r.detail.chapters) || [];
        if (!toc.length) return { err: 'no-toc' };
        // ★ 放进书架（本书覆盖存在书架条目上，不放则 canOverride 恒假）
        if (!r.inCurrentShelf) r.addToShelf();
        await new Promise(x => setTimeout(x, 500));
        await r.openChapter(toc[Math.min(1, toc.length - 1)]);
        for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
        return { open: r.open, hasChapter: !!r.chapter, canOverride: r.canOverrideReadStyle };
      } catch (e) { return { err: String((e && e.message) || e) }; }
    })()`, sessionId);
    check(opened?.hasChapter === true, `demo 源进正文成功（canOverride=${opened?.canOverride}）`);

    for (let i = 0; i < 30; i += 1) {
      if (await evalJs('!!document.querySelector(".se-head")', sessionId)) break;
      await sleep(300);
    }
    await evalJs(`(async () => {
      const btn = [...document.querySelectorAll('.se-head button')].find(b => (b.textContent || '').includes('样式'));
      if (btn) btn.click();
      await new Promise(x => setTimeout(x, 1000));
      return true;
    })()`, sessionId);
    for (let i = 0; i < 30; i += 1) {
      if (await evalJs('!!document.querySelector("[data-read-style-panel]")', sessionId)) break;
      await sleep(300);
    }

    console.log('\n【#248-A Tab 合并：下划线 / 背景与颜色 已收进「样式预设」】');
    const tabs = await evalJs(`(() => {
      const p = document.querySelector('[data-read-style-panel]');
      if (!p) return { open: false };
      return { open: true, tabs: [...p.querySelectorAll('[data-tab]')].map(e => e.getAttribute('data-tab')) };
    })()`, sessionId);
    console.log('     Tab 列表：' + JSON.stringify(tabs.tabs));
    check(tabs?.open === true, '样式面板已渲染');
    check(!(tabs?.tabs || []).includes('underline'),
      '★ 独立的「下划线」Tab 已移除');
    check(!(tabs?.tabs || []).includes('color'),
      '★ 独立的「背景与颜色」Tab 已移除');
    const need = ['layout', 'font', 'convert', 'padding', 'info', 'anim', 'preset', 'title'];
    const missing = need.filter(x => !(tabs?.tabs || []).includes(x));
    check(missing.length === 0, `需求点名的 Tab 都在（缺：${JSON.stringify(missing)}）`);

    console.log('\n【#248-B 预设整套应用（含下划线）】');
    const apply = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      // ★ 预设区是 v-if=activeSection==='preset' ⇒ **必须先切到那一页**，否则按钮不存在
      //   （第一版报 'no-p3' 就是漏了这一步）
      document.querySelector('[data-tab="preset"]').click();
      await new Promise(x => setTimeout(x, 500));
      // 回到全局（共用）模式，确保测的是「预设 → 生效」而不是写进本书覆盖
      r.patchPrefs({ shareLayout: true });
      await new Promise(x => setTimeout(x, 400));
      const g0 = { bg: r.readStyle.bgStr, ul: r.readStyle.underlineMode };
      // 点「预设3」（C2D8AA）
      const btn = document.querySelector('[data-preset="p3"]');
      if (!btn) return { err: 'no-p3', tab: !!document.querySelector('[data-tab="preset"]'),
                         presets: [...document.querySelectorAll('[data-preset]')].map(e => e.getAttribute('data-preset')) };
      btn.click();
      await new Promise(x => setTimeout(x, 900));
      const body = document.querySelector('.rd-content');
      const cs = body ? getComputedStyle(body) : null;
      return {
        g0,
        effBg: r.readStyle.bgStr,
        effUl: r.readStyle.underlineMode,
        // ★ 真实渲染证据：正文背景是不是真的变成预设色
        domBg: cs ? cs.backgroundColor : null,
        domColor: cs ? cs.color : null,
        domDecoration: cs ? cs.textDecorationLine : null,
      };
    })()`, sessionId);
    console.log('     预设应用结果：' + JSON.stringify(apply).slice(0, 420));
    check(apply?.effBg?.toUpperCase?.() === '#C2D8AA',
      `单击预设真的改了背景（${apply?.g0?.bg} → ${apply?.effBg}）`);
    // #C2D8AA = rgb(194, 216, 170)
    check(/rgb\(194,\s*216,\s*170\)/.test(String(apply?.domBg)),
      `★ DOM 上正文背景真的变成预设色（computed background-color=${apply?.domBg}）`);
    check(apply?.effUl === 0,
      `★ 预设同时带上了下划线（underlineMode=${apply?.effUl}）—— 此前内置预设只有颜色键`);

    // ★ 复位：还原成「本书覆盖」模式，否则 C 段一开始就在共用模式，
    //   `withBook` 会读到全局值（第一版就是这里栽的 ⇒ 4 条里错 1 条）
    await evalJs(`window.__pinia._s.get('reader').patchPrefs({ shareLayout: false })`, sessionId);
    await sleep(400);

    console.log('\n【#248-C 读取端尊重 shareLayout（「病宠成瘾」的真根因）】');
    const scoped = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      // 先确保在「本书覆盖」模式，否则 withBook 会读到全局值
      r.patchPrefs({ shareLayout: false });
      await new Promise(x => setTimeout(x, 400));
      // 造一个「有本书覆盖」的状态（模拟用户点过一次预设）
      r.patchBookReadStyle({ bgStr: '#123456', textColor: '#654321' });
      await new Promise(x => setTimeout(x, 500));
      const withBook = r.readStyle.bgStr;
      // 勾「共用布局」⇒ 读取端必须**忽略**本书覆盖
      r.patchPrefs({ shareLayout: true });
      await new Promise(x => setTimeout(x, 500));
      const withShare = r.readStyle.bgStr;
      const body = document.querySelector('.rd-content');
      const domBg = body ? getComputedStyle(body).backgroundColor : null;
      // 取消勾选 ⇒ 本书覆盖重新生效
      r.patchPrefs({ shareLayout: false });
      await new Promise(x => setTimeout(x, 500));
      const back = r.readStyle.bgStr;
      return { withBook, withShare, domBg, back,
               coverKept: r.currentReadStyleOverride ? r.currentReadStyleOverride.bgStr : null };
    })()`, sessionId);
    console.log('     结果：' + JSON.stringify(scoped).slice(0, 360));
    check(scoped?.withBook?.toUpperCase?.() === '#123456',
      `本书覆盖生效时生效值 = 覆盖（${scoped?.withBook}）`);
    check(scoped?.withShare?.toUpperCase?.() !== '#123456',
      `★★ 勾「共用布局」后生效值**不再被本书覆盖**（${scoped?.withShare}）—— 这就是「病宠成瘾」不生效的修点`);
    check(scoped?.coverKept?.toUpperCase?.() === '#123456',
      `★ 覆盖**本身没被删**（${scoped?.coverKept}）—— 共享布局是「暂时不读」，不是破坏性清除`);
    check(scoped?.back?.toUpperCase?.() === '#123456',
      `取消勾选后本书覆盖重新生效（${scoped?.back}）`);

    console.log('\n【#248-D 共用布局只管「样式预设」这一 Tab】');
    const onlyPreset = await evalJs(`(async () => {
      const p = document.querySelector('[data-read-style-panel]');
      const rowAt = (key) => {
        p.querySelector('[data-tab="' + key + '"]').click();
        return new Promise(res => setTimeout(() => {
          res(!!p.querySelector('[data-share-layout-row]'));
        }, 350));
      };
      const out = {};
      for (const k of ['layout', 'font', 'padding', 'info', 'title', 'anim']) out[k] = await rowAt(k);
      out.preset = await rowAt('preset');
      return out;
    })()`, sessionId);
    console.log('     各 Tab 是否显示共用布局行：' + JSON.stringify(onlyPreset));
    check(onlyPreset?.preset === true, '★ 「样式预设」Tab 显示共用布局开关');
    check(['layout', 'font', 'padding', 'info', 'title', 'anim'].every(k => onlyPreset?.[k] === false),
      '★ 其他 Tab **不显示**该开关（它们的设置默认对所有书生效）');
  } catch (e) {
    console.log('\n  探针自身异常：' + (e instanceof Error ? e.message : String(e)));
    fail += 1;
  } finally {
    try { server.kill(); } catch {}
    try { chrome.kill(); } catch {}
  }
  console.log(`\n—— 结果：${pass} 通过 / ${fail} 失败 ——`);
  process.exit(fail ? 1 : 0);
}

main();
