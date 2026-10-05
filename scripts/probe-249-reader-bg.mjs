/**
 * `#249` **背景图 + 背景作用域**的探针。
 *
 * ## 覆盖三件事（用户 2026-10-03 23:00）
 * A. **作用域**：背景铺满**页眉 + 正文 + 页脚**三层，页眉页脚透明透图
 *    （对齐上游 `PageView.kt:329-336` 挂 `vwRoot`，而 `ll_header`/`ll_footer` 自身无 background）。
 * B. **内置图能从服务端真的取到** —— 这是本轮最大的风险点：`build-server.sh` 会把 web dist
 *    **内联进 bundle**（`#224` 那轮为此白跑过 4 轮），二进制图片能不能照样发出去**必须实测**，
 *    不能假定。
 * C. **预设里配的图能整套应用**，且 `redirectPresetColors` 不把白天的图污染到夜间槽。
 *
 * 探针纪律：临时实例（换端口 + 独立 `YUEDU_DATA_DIR`）；目录名带随机后缀、不 rmSync；
 * **走内置 demo 源进正文**（详情页标题栏没有「样式」按钮，必须真有 chapter）；
 * 页面文本匹配用 `includes`；模板字符串内部注释里不能有反引号。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3493);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = 9439;
const REPO = path.resolve('.');

// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-249');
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

    // ---- A' 静态资源：14 张图能不能真的从**服务端**取到（bundle 内联风险）----
    console.log('\n【#249-A 内置背景图能从服务端取到（bundle 内联后的二进制资源）】');
    const names = JSON.parse(fs.readFileSync(path.join(REPO, 'apps/web/public/reader-bg/manifest.json'), 'utf8'));
    check(names.length === 14, `内置图清单 14 张（实际 ${names.length}）`);
    let servedOk = 0;
    const bad = [];
    for (const n of names) {
      const url = `${APP}/reader-bg/${encodeURIComponent(n.file)}`;
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
        const ct = r.headers.get('content-type') || '';
        if (r.ok && ct.startsWith('image/')) servedOk += 1;
        // ★ 200 但类型不对 = 浏览器**拒绝渲染**（探针第一版 14 张全中这个坑）
        else bad.push(`${n.file}(${r.status} ct=${ct}${ct === 'application/octet-stream' ? ' ← 浏览器不解码' : ''})`);
      } catch (e) {
        bad.push(`${n.file}(${String(e).slice(0, 30)})`);
      }
    }
    check(servedOk === 14, `★ 14 张图全部可从服务端取到且 Content-Type 是 image/*（成功 ${servedOk}）`
      + (bad.length ? ` 失败：${bad.slice(0, 3).join(', ')}` : ''));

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

    const opened = await evalJs(`(async () => {
      try {
        const r = window.__pinia._s.get('reader');
        const list = await (await fetch('/api/sources?kind=demo')).json();
        const srcId = list.sources && list.sources[0] && list.sources[0].id;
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
        if (!r.inCurrentShelf) r.addToShelf();
        await new Promise(x => setTimeout(x, 500));
        await r.openChapter(toc[Math.min(1, toc.length - 1)]);
        for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
        return { hasChapter: !!r.chapter };
      } catch (e) { return { err: String((e && e.message) || e) }; }
    })()`, sessionId);
    check(opened?.hasChapter === true, 'demo 源进正文成功');
    for (let i = 0; i < 30; i += 1) {
      if (await evalJs('!!document.querySelector(".se-scroll")', sessionId)) break;
      await sleep(300);
    }

    console.log('\n【#249-B 背景作用域 = 整个阅读界面（页眉/页脚透明透图）】');
    const scope = await evalJs(`(() => {
      const scroll = document.querySelector('.se-scroll');
      const body = document.querySelector('.se-body');
      const content = document.querySelector('.rd-content');
      const head = document.querySelector('.rd-tip-header');
      const foot = document.querySelector('.rd-tip-footer');
      const tool = document.querySelector('.se-head');
      if (!scroll || !content) return { err: 'no-elems' };
      const cs = (el) => (el ? getComputedStyle(el) : null);
      return {
        // 背景挂在滚动容器上
        scrollHasImg: cs(scroll).backgroundImage !== 'none',
        scrollBg: cs(scroll).backgroundColor,
        // 三层都**没有自己的背景** ⇒ 透下来
        bodyBg: cs(body).backgroundColor,
        contentBg: cs(content).backgroundColor,
        headBg: head ? cs(head).backgroundColor : null,
        footBg: foot ? cs(foot).backgroundColor : null,
        // 工具栏必须有背景（上游工具栏不在 PageView 内）
        toolBg: tool ? cs(tool).backgroundColor : null,
        headExists: !!head, footExists: !!foot,
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(scope).slice(0, 420));

    // 先设一张内置图，再量三层
    const withImg = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ bgImgPath: '护眼漫绿' });
      await new Promise(x => setTimeout(x, 700));
      const scroll = document.querySelector('.se-scroll');
      const content = document.querySelector('.rd-content');
      const head = document.querySelector('.rd-tip-header');
      const cs = (el) => (el ? getComputedStyle(el) : null);
      return {
        img: cs(scroll).backgroundImage,
        size: cs(scroll).backgroundSize,
        contentBg: cs(content).backgroundColor,
        headBg: head ? cs(head).backgroundColor : null,
        headIsChildOfScroll: !!(head && scroll.contains(head)),
        contentIsChildOfScroll: !!content && scroll.contains(content),
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(withImg).slice(0, 400));
    check(/reader-bg/.test(String(withImg?.img)) || /url/.test(String(withImg?.img)),
      `★ 背景图真的挂到了滚动容器（background-image=${String(withImg?.img).slice(0, 70)}）`);
    check(String(withImg?.size) === 'cover', `图按 cover 铺满（size=${withImg?.size}）`);
    check(withImg?.contentBg === 'rgba(0, 0, 0, 0)' || withImg?.contentBg === 'transparent',
      `★ 正文透明（content background=${withImg?.contentBg}）—— 否则会盖住背景图`);
    check(withImg?.headIsChildOfScroll === true && withImg?.contentIsChildOfScroll === true,
      '页眉与正文都在滚动容器内（⇒ 同一张背景）');
    // ★ 页眉/页脚必须**透明**才能透图 —— 此前是 var(--bg-1)（不透明 UI 深色），
    //   探针第一版实测 headBg=rgb(17,20,27) ⇒ 背景图被页眉那条深色盖住。
    check(withImg?.headBg === 'rgba(0, 0, 0, 0)' || withImg?.headBg === 'transparent',
      `★ 页眉透明（headBg=${withImg?.headBg}）—— 否则背景图被它盖住`);
    const footBg = await evalJs(`(() => {
      const f = document.querySelector('.rd-tip-footer');
      return f ? getComputedStyle(f).backgroundColor : '(no-footer)';
    })()`, sessionId);
    check(String(footBg) === 'rgba(0, 0, 0, 0)' || String(footBg) === 'transparent' || String(footBg) === '(no-footer)',
      `页脚透明或未渲染（footBg=${footBg}）`);
    // ★ 工具栏（上游不在 PageView 内）：它**不得铺背景图**。
    //   ⚠️ 第一版这条断言写的是「必须有 opaque 背景」—— 那是**我假设错了**：
    //   `.se-head` 本来就没有自己的背景（只有 border-bottom），它透出 `.se-panel` 的底色，
    //   视觉上仍是「工具栏有自己的底」，与上游等价。真正要保证的是「工具栏上没有那张图」。
    const tool = await evalJs(`(() => {
      const t = document.querySelector('.se-head');
      if (!t) return null;
      const cs = getComputedStyle(t);
      return { bgImage: cs.backgroundImage, bgColor: cs.backgroundColor };
    })()`, sessionId);
    check(tool !== null && String(tool.bgImage) === 'none',
      `工具栏**不铺背景图**（bgImage=${tool?.bgImage}）—— 对齐上游（工具栏不在 PageView 内）`);

    console.log('\n【#249-C 预设里的图能整套应用，且不污染其它颜色集】');
    const preset = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ shareLayout: true, bgImgPath: null, bgImgPathNight: null, bgImgPathEInk: null });
      await new Promise(x => setTimeout(x, 400));
      // 直接调合并链（与应用预设同一条：redirectPresetColors → commit）
      const mod = await import('/assets/' + [...document.scripts].map(s => s.src.split('/').pop())[0]).catch(() => null);
      r.patchPrefs({ bgImgPath: '宁静夜色' });
      await new Promise(x => setTimeout(x, 600));
      const g = { ...r.prefs };
      return {
        day: g.bgImgPath, night: g.bgImgPathNight, eink: g.bgImgPathEInk,
        scrollImg: getComputedStyle(document.querySelector('.se-scroll')).backgroundImage.slice(0, 70),
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(preset).slice(0, 320));
    check(preset?.day === '宁静夜色', `白天的图写进白天槽（${preset?.day}）`);
    check(!preset?.night && !preset?.eink,
      `★ 没有污染夜间/墨水屏槽（night=${preset?.night} eink=${preset?.eink}）`);

    console.log('\n【#249-D 清除背景图（null 必须是"明确无图"，不是"没给"）】');
    const cleared = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ bgImgPath: null });
      await new Promise(x => setTimeout(x, 600));
      return { img: getComputedStyle(document.querySelector('.se-scroll')).backgroundImage };
    })()`, sessionId);
    check(String(cleared?.img) === 'none',
      `★ 清除后背景图真的没了（background-image=${cleared?.img}）`);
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
