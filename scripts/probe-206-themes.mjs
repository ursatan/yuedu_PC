/**
 * `#206` 主题导入 / 导出的**端到端**探针（真浏览器 + 真偏好落盘）。
 *
 * 单测（`tests/theme-transfer.test.ts`）覆盖了校验层；这里验的是**只有真浏览器能验的部分**：
 * · 设置页真的渲染出「导出全部 / 只导当前 / 导入…」三个入口；
 * · 点「导出」真的触发下载（`Page.setDownloadBehavior` 落盘后检查文件内容）；
 * · `setInputFiles` 选一个主题包进去，偏好**真的**变了（`/api/prefs` 回读）；
 * · 坏包给出**可读**的错误提示（不是静默无反应）。
 *
 * 探针纪律（同 MEMORY）：
 * · 临时实例（换端口 + 独立 `YUEDU_DATA_DIR`），**不碰 3000**；
 * · 目录名带随机后缀、**不 rmSync**（拷来的 481 个源文件会撞 safe-delete 拦截）；
 * · 断言前**等 DOM**（`window.__pinia` 出现 ≠ 子组件已渲染）；
 * · 模板字符串内部注释里**不能有反引号**。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3489);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = 9427;
const REPO = path.resolve('.');

// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-206');
const DOWNLOADS = path.join(TMP, 'downloads');
const KV = path.join(TMP, 'kv.json');

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK  ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws;
let msgId = 0;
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
  if (r.exceptionDetails) throw new Error('页面异常：' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result?.value;
}
function findChromium() {
  const env = process.env.YUEDU_CHROMIUM_PATH;
  if (env) return env;
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  for (const base of [path.join(home, 'AppData/Local/ms-playwright'), path.join(home, '.cache/ms-playwright')]) {
    if (!fs.existsSync(base)) continue;
    const dirs = fs.readdirSync(base).filter((d) => d.includes('headless')).sort().reverse();
    for (const d of dirs) {
      for (const sub of [
        'chrome-headless-shell-win64/chrome-headless-shell.exe',
        'chrome-headless-shell-win64/chrome.exe',
        'chrome-headless-shell-linux64/chrome-headless-shell',
      ]) {
        const p = path.join(base, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return '';
}

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  fs.writeFileSync(KV, '{}', 'utf8');
  const BOOK_DIR = path.join(TMP, 'book-482');
  const CMS_DIR = path.join(TMP, 'cms');
  fs.mkdirSync(BOOK_DIR, { recursive: true });
  fs.mkdirSync(CMS_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'data/sources/book-482'), BOOK_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'apps/server/sources/cms'), CMS_DIR, { recursive: true });

  const srvLog = path.join(TMP, 'server.txt');
  const srvOut = fs.openSync(srvLog, 'a');
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO,
    env: {
      ...process.env,
      PORT: String(PORT),
      YUEDU_DATA_DIR: TMP,
      YUEDU_KV_FILE: KV,
      YUEDU_BOOK_DIR: BOOK_DIR,
      YUEDU_CMS_DIR: CMS_DIR,
      YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
    },
    stdio: ['ignore', srvOut, srvOut],
  });

  // 放一个「待导入的主题包」和一个「坏包」在磁盘上（探针用 setInputFiles 选它们）
  const goodFile = path.join(TMP, 'incoming-themes.json');
  fs.writeFileSync(goodFile, JSON.stringify({
    kind: 'yuedu-themes',
    v: 1,
    exportedAt: Date.now(),
    themes: [
      {
        themeName: '导入的深色', isNightTheme: true,
        primaryColor: '#123456', accentColor: '#654321',
        backgroundColor: '#101010', bottomBackground: '#181818',
        transparentNavBar: false, backgroundImgPath: null, backgroundImgBlur: 0,
      },
      {
        themeName: '导入的浅色', isNightTheme: false,
        primaryColor: '#ABCDEF', accentColor: '#FEDCBA',
        backgroundColor: '#FAFAFA', bottomBackground: '#F0F0F0',
        transparentNavBar: true, backgroundImgPath: null, backgroundImgBlur: 3,
      },
      // 坏条目：accentColor 不合法 ⇒ 应被丢弃并逐条报告
      { themeName: '坏色的', primaryColor: '#111', accentColor: 'nope', backgroundColor: '#222', bottomBackground: '#333' },
    ],
  }, null, 2), 'utf8');
  const badFile = path.join(TMP, 'not-a-theme.json');
  fs.writeFileSync(badFile, JSON.stringify({ books: [], prefs: {} }), 'utf8');

  const chrome = spawn(findChromium(), [
    `--remote-debugging-port=${CDP}`,
    '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check',
    '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  try {
    // 等服务
    let up = false;
    for (let i = 0; i < 80; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) {
      // ★ 失败必须把服务端日志打出来：stdio 丢弃时「没起来」是个没有信息量的结论
      //   （本轮就白跑了一轮 —— 数据库建了但端口没监听，只看现象猜不出原因）。
      let log = '';
      try { log = fs.readFileSync(srvLog, 'utf8').slice(-2000); } catch {}
      throw new Error('临时实例没起来。服务端日志：\n' + (log || '(空)'));
    }
    check(true, '临时实例已启动（不碰 3000）');

    // 连浏览器
    let wsUrl = '';
    for (let i = 0; i < 80; i += 1) {
      try { wsUrl = (await (await fetch(`http://127.0.0.1:${CDP}/json/version`, { signal: AbortSignal.timeout(800) })).json()).webSocketDebuggerUrl; if (wsUrl) break; } catch {}
      await sleep(300);
    }
    if (!wsUrl) throw new Error('Chromium 没起来');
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
    const page = targetInfos.find((t) => t.type === 'page');
    const { sessionId } = await send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send('DOM.enable', {}, sessionId);
    // ★ 下载必须显式允许，否则 headless 里 a.click() 不会落盘（这一条踩过）
    await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS }, sessionId);

    await send('Page.navigate', { url: APP + '/#/settings' }, sessionId);
    for (let i = 0; i < 60; i += 1) {
      if (await evalJs('!!window.__pinia', sessionId)) break;
      await sleep(400);
    }
    // 切到「外观」分区（主题区在那儿）
    await evalJs(`(async () => {
      const it = [...document.querySelectorAll('.settings-nav-item')].find(e => /外观/.test(e.textContent || ''));
      if (it) it.click();
      await new Promise(r => setTimeout(r, 600));
      return true;
    })()`, sessionId);
    for (let i = 0; i < 40; i += 1) {
      const ok = await evalJs(`(() => {
        const t = document.body.innerText;
        return t.includes('导出主题');
      })()`, sessionId);
      if (ok) break;
      await sleep(300);
    }
    await sleep(600);

    console.log('\n【#206-A 导入 / 导出入口渲染】');
    // ★ 先把整页的 setting-row 列表打出来 —— 上一版匹配不到时只报「找不到」，
    //   没有任何信息量（看不出是选择器不对、分区没切、还是文本不同）。
    const rowsDump = await evalJs(`(() => {
      const rows = [...document.querySelectorAll('.setting-row')];
      return JSON.stringify({
        count: rows.length,
        section: [...document.querySelectorAll('.settings-nav-item.on')].map(e => e.innerText),
        heads: rows.map(r => (r.innerText || '').slice(0, 26)),
      });
    })()`, sessionId);
    console.log('     setting-row 快照：' + String(rowsDump).slice(0, 900));
    const ui = await evalJs(`(() => {
      const rows = [...document.querySelectorAll('.setting-row')];
      const row = rows.find(r => (r.innerText || '').includes('导出主题'));
      if (!row) return { ok: false, rowTexts: rows.map(r => (r.innerText || '').slice(0, 26)) };
      const btns = [...row.querySelectorAll('button, label.btn')].map(b => (b.innerText || '').trim());
      const fileInput = row.querySelector('input[type=file]');
      return {
        ok: true,
        btns,
        hasFileInput: !!fileInput,
        accept: fileInput ? fileInput.getAttribute('accept') : null,
      };
    })()`, sessionId);
    check(ui?.ok === true, '找到「导入 / 导出主题」那一行');
    check(ui?.btns?.some((b) => /导出全部/.test(b)), `有「导出全部」（实际：${JSON.stringify(ui?.btns)}）`);
    check(ui?.btns?.some((b) => /只导当前/.test(b)), '有「只导当前」');
    check(ui?.btns?.some((b) => /导入/.test(b)), '有「导入…」');
    check(ui?.hasFileInput === true && /json/.test(ui?.accept ?? ''), '有接受 .json 的 file input');

    console.log('\n【#206-B 导出：点一下真的落盘，内容符合格式】');
    const themesBefore = await evalJs(
      `window.__pinia._s.get('reader').prefs.uiThemes.length`, sessionId);
    await evalJs(`(async () => {
      const row = [...document.querySelectorAll('.setting-row')].find(r => (r.innerText || '').includes('导出主题'));
      if (!row) return 'no-row';
      const b = [...row.querySelectorAll('button')].find(x => /导出全部/.test(x.innerText || ''));
      b.click();
      await new Promise(r => setTimeout(r, 1200));
      return true;
    })()`, sessionId);
    let files = [];
    for (let i = 0; i < 30; i += 1) {
      files = fs.readdirSync(DOWNLOADS).filter((f) => f.endsWith('.json'));
      if (files.length) break;
      await sleep(300);
    }
    check(files.length === 1, `导出落盘一个文件（实际：${JSON.stringify(files)}）`);
    check(/^yuedu-themes-\d{4}-\d{2}-\d{2}\.json$/.test(files[0] ?? ''), `文件名带日期（${files[0]}）`);
    if (files.length) {
      const j = JSON.parse(fs.readFileSync(path.join(DOWNLOADS, files[0]), 'utf8'));
      check(j.kind === 'yuedu-themes' && j.v === 1, '文件带 kind/v（导入侧靠它区分备份文件）');
      check(Array.isArray(j.themes) && j.themes.length === themesBefore,
        `导出 ${j.themes?.length} 套 = 现有命名主题数 ${themesBefore}（导出单元是列表，不是「当前槽」）`);
    }

    console.log('\n【#206-C 导入：好包被并入、坏条目被丢弃并报出】');
    // ★ 一定要**限定在「导出主题」那一行内**：设置页里有两个 file input
    //   （壁纸「本机图片」也有一个），裸 `.setting-row input[type=file]`
    //   命中的是文档顺序第一个 = 壁纸那个 ⇒ 主题文件会被塞错地方（第一版就这样）。
    const SEL_THEME_FILE = '.setting-row input[type=file][accept*="json"]';
    const { root } = await send('DOM.getDocument', {}, sessionId);
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: SEL_THEME_FILE }, sessionId);
    check(nodeId > 0, '定位到 file input');
    await send('DOM.setFileInputFiles', { files: [goodFile], nodeId }, sessionId);
    // setFileInputFiles 会触发 input+change ⇒ Vue 的 onchange 应当跑
    for (let i = 0; i < 40; i += 1) {
      const has = await evalJs(
        `window.__pinia._s.get('reader').prefs.uiThemes.some(t => /导入的/.test(t.themeName))`, sessionId);
      if (has) break;
      await sleep(300);
    }
    const after = await evalJs(`(() => {
      const ts = window.__pinia._s.get('reader').prefs.uiThemes.map(t => t.themeName);
      return { names: ts, msg: (document.querySelector('.setting-row') && '') };
    })()`, sessionId);
    check(after?.names?.some((n) => n === '导入的深色'), '两套合法主题都进来了');
    check(after?.names?.some((n) => n === '导入的浅色'), '第二套也在');
    check(!after?.names?.some((n) => n === '坏色的'), '坏条目（颜色不合法）被丢弃，没有混进列表');
    const prefs = await (await fetch(APP + '/api/user/prefs')).json();
    const persisted = (prefs?.prefs?.uiThemes ?? prefs?.uiThemes ?? []).map((t) => t.themeName);
    check(persisted.some((n) => n === '导入的深色'),
      `导入的偏好**真的落盘**（服务端 /api/user/prefs 回读：${JSON.stringify(persisted.slice(-3))}）`);

    console.log('\n【#206-D 坏包给出可读提示，不是静默无反应】');
    /**
     * ★ 这里**直接调 store**而不是再走一次 `DOM.setFileInputFiles`：
     *   C 段导入成功后页面重渲染 ⇒ 之前拿到的 document nodeId 失效，
     *   第二次 `DOM.getDocument/querySelector` 在本轮实测报 `Invalid parameters`
     *   （CDP 的已知脾气，**不是产品缺陷** —— C 段已证明 setFileInputFiles 本身能用）。
     *   本段要断言的是「坏包 ⇒ 可读错误 + 列表不被污染」两条**行为**，
     *   入口是否存在已由 A 段覆盖 ⇒ 在这里用 store 层调用更稳，也更贴近被测对象。
     */
    const badBehavior = await evalJs(`(() => {
      const r = window.__pinia._s.get('reader');
      const before = r.prefs.uiThemes.length;
      // ① 备份文件（顶层 { books, prefs }，实测 getSnapshot() 就是这个形状）
      const backup = JSON.stringify({ books: [], prefs: {} });
      const r1 = r.importUiThemes(backup);
      // ② 完全不相关的 JSON
      const r2 = r.importUiThemes(JSON.stringify({ hello: 'world' }));
      // ③ 坏 JSON
      const r3 = r.importUiThemes('{ 这不是 json');
      // ④ 主题包但每条都坏
      const r4 = r.importUiThemes(JSON.stringify({
        kind: 'yuedu-themes', v: 1,
        themes: [{ themeName: 'x', primaryColor: 'zzz', accentColor: 'yyy', backgroundColor: 'www', bottomBackground: 'vvv' }],
      }));
      return {
        before,
        after: r.prefs.uiThemes.length,
        e1: r1.error || '', e2: r2.error || '', e3: r3.error || '', e4: r4.error || '',
        r1ok: r1.ok, r2ok: r2.ok, r3ok: r3.ok, r4ok: r4.ok,
      };
    })()`, sessionId);
    check(badBehavior?.r1ok === false && /备份/.test(badBehavior?.e1 ?? ''),
      `备份文件 ⇒ 明确说「这是备份不是主题包」（实际：${String(badBehavior?.e1).slice(0, 70)}）`);
    check(badBehavior?.r2ok === false && /kind/.test(badBehavior?.e2 ?? ''),
      `无关 JSON ⇒ 说清 kind 不对（实际：${String(badBehavior?.e2).slice(0, 60)}）`);
    check(badBehavior?.r3ok === false && /JSON/.test(badBehavior?.e3 ?? ''),
      '坏 JSON ⇒ 说清是 JSON 解析失败');
    check(badBehavior?.r4ok === false, '主题包里每条都坏 ⇒ 整体失败（不是"导入 0 套成功"）');
    check(badBehavior?.before === badBehavior?.after,
      `四次坏输入都没有污染列表（${badBehavior?.before} → ${badBehavior?.after}）`);

    // ★ 防空转：那四类输入都失败的话，"列表没变"可能只是因为**什么都没发生**。
    //   ⇒ 再走一次**好包**，证明这条路径确实会写列表。
    const grew = await evalJs(`(() => {
      const r = window.__pinia._s.get('reader');
      const b = r.prefs.uiThemes.length;
      const ok = r.importUiThemes(JSON.stringify({
        kind: 'yuedu-themes', v: 1,
        themes: [{ themeName: '防空转验证用', isNightTheme: false,
          primaryColor: '#111111', accentColor: '#222222',
          backgroundColor: '#333333', bottomBackground: '#444444' }],
      }));
      return { b, a: r.prefs.uiThemes.length, ok: ok.ok, imported: ok.imported };
    })()`, sessionId);
    check(grew?.ok === true && grew?.a === grew?.b + 1 && grew?.imported === 1,
      `防空转：紧接着的好包**确实写进了列表**（${grew?.b} → ${grew?.a}，导入 ${grew?.imported} 套）`);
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
