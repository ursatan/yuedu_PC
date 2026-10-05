/**
 * `#250` **页脚拼接 / 背景图片透明度 / 栏位透明**的探针（用户 2026-10-04 三条实测反馈）。
 *
 * ## 覆盖三件事
 * A. **页脚不覆盖正文**：正文容器下端在页脚容器**上端**拼接，页脚下缘不再有正文文字透上来。
 *    对齐上游 `view_book_page.xml`：`ll_header`(wrap_content) + `content_text_view`(weight=1)
 *    + `ll_footer`(wrap_content) —— 正文被挤压在两者之间。
 * B. **`bgAlpha` 只淡图片**：底色恒不透明（上游 `PageView.kt:343` 只给 `bg` 设 alpha，
 *    而 `LayerDrawable` 第一层 `bgMeanColor` 恒不透明）。
 * C. **栏位透明开关**：标题栏 / 页眉 / 页脚各有开关 + 不透明度，且默认透明（背景图铺满整个界面）。
 *
 * ## ★ 防空转断言（本探针的重点，见每组 check 的注释）
 * 这三处都是「**设了看不出变化**」型缺陷，最容易**假通过**：
 * · A 组：只证明「页脚盖住正文」消失是不够的 —— 环境不同（页脚未渲染）也一样「没盖住」。
 *   ⇒ 同时断言「页脚**确实渲染了**且高度 > 0」。
 * · B 组：只证明「底色没变淡」不够 —— 那也可能压根没设背景图。
 *   ⇒ 同时断言「背景图**真的铺上了**」。
 * · C 组：只证明「关掉开关后不透明」不够 —— 也可能变量没注入、一直是默认值。
 *   ⇒ 用**两组不同的 alpha** 证明它真的跟着变。
 *
 * 探针纪律：临时实例（换端口 + 独立 `YUEDU_DATA_DIR`）；目录名带随机后缀、不删源目录；
 * 走内置 demo 源进正文（详情页标题栏没有「样式」按钮，必须真有 chapter）；
 * 模板字符串内部注释里不能有反引号。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3497);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = 9441;
const REPO = path.resolve('.');

// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-250');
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
    // ★ 就绪门限给足：冷启动要加载 479 书源 + CMS 源（实测本机 >32s），
    //   门限太短会误判成「实例没起来」—— 那是**探针的 bug**，不是被测代码的问题。
    let up = false;
    for (let i = 0; i < 300; i += 1) {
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
        // 页脚必须显示，否则 A 组是「假通过」（页脚压根没渲染 ⇒ 当然不重叠）
        r.patchPrefs({ footerMode: 0, headerMode: 1, footerPaddingTop: 6, footerPaddingBottom: 6 });
        await new Promise(x => setTimeout(x, 400));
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

    /* ============ A. 页脚与正文「拼接」（不覆盖） ============ */
    console.log('\n【#250-A 页脚不覆盖正文：正文下端在页脚上端拼接】');
    const geo = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      // 滚到接近末尾：只有滚到底才能真正测出「页脚下缘有没有正文」
      const sc = document.querySelector('.se-scroll');
      const body = document.querySelector('.se-body');
      const foot = document.querySelector('.rd-tip-footer');
      const head = document.querySelector('.rd-tip-header');
      if (!sc || !body) return { err: 'no-elems' };
      sc.scrollTop = sc.scrollHeight;
      await new Promise(x => setTimeout(x, 700));
      const fb = foot ? foot.getBoundingClientRect() : null;
      const bb = body.getBoundingClientRect();
      const cs = (el) => (el ? getComputedStyle(el) : null);
      // 正文内容盒的**下沿**（去掉 padding 之后才是真正的文字下沿）
      const padB = parseFloat(cs(body).paddingBottom) || 0;
      return {
        footExists: !!foot,
        footH: fb ? fb.height : 0,
        footTop: fb ? fb.top : null,
        footBottom: fb ? fb.bottom : null,
        headH: head ? head.getBoundingClientRect().height : 0,
        contentBottom: bb.bottom - padB,
        bodyPadBottom: padB,
        bodyPadTop: parseFloat(cs(body).paddingTop) || 0,
        scrollH: sc.scrollHeight, clientH: sc.clientHeight,
        scrolledToEnd: Math.abs(sc.scrollHeight - sc.clientHeight - sc.scrollTop) < 4,
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(geo).slice(0, 460));

    // ★ 防空转第一关：页脚**确实渲染了且有高度** —— 否则「没重叠」是假的
    check(geo?.footExists === true && Number(geo?.footH) > 4,
      `★ 防空转：页脚真的渲染了（footH=${geo?.footH}px）—— 否则「不重叠」是假通过`);
    // ★ 防空转第二关：预留的 padding 确实等于页脚高度（证明拼接机制在跑，不是碰巧没重叠）
    check(Math.abs(Number(geo?.bodyPadBottom) - Number(geo?.footH)) <= 2,
      `★ 正文下预留 ${geo?.bodyPadBottom}px ≈ 页脚高 ${geo?.footH}px（拼接机制生效）`);
    // 真正的判据：文字下沿不得越过页脚上沿
    check(Number(geo?.contentBottom) <= Number(geo?.footTop) + 1,
      `★ 正文文字下沿 ${Math.round(Number(geo?.contentBottom))} ≤ 页脚上沿 ${Math.round(Number(geo?.footTop))}`
      + ' —— 页脚不再浮在正文上方（用户 2026-10-04 报的现象消失）');
    // 反向：滚到底时页脚要贴住容器下沿（不是飘在半空）
    check(Number(geo?.scrolledToEnd) === 1, `已滚到末尾（scrolledToEnd=${geo?.scrolledToEnd}）—— 刚才量的是真实边界`);

    console.log('\n【#250-A2 滚动中段也成立（页脚吸底时正文不被盖）】');
    const mid = await evalJs(`(async () => {
      const sc = document.querySelector('.se-scroll');
      const body = document.querySelector('.se-body');
      const foot = document.querySelector('.rd-tip-footer');
      sc.scrollTop = Math.floor(sc.scrollHeight / 2);
      await new Promise(x => setTimeout(x, 600));
      const fb = foot.getBoundingClientRect();
      const bb = body.getBoundingClientRect();
      const padB = parseFloat(getComputedStyle(body).paddingBottom) || 0;
      return { footTop: fb.top, contentBottom: bb.bottom - padB };
    })()`, sessionId);
    check(Number(mid?.contentBottom) <= Number(mid?.footTop) + 1,
      `滚动中段同样成立（正文下沿 ${Math.round(Number(mid?.contentBottom))} ≤ 页脚上沿 ${Math.round(Number(mid?.footTop))}）`);

    /* ============ B. `bgAlpha` 只淡图片，底色恒不透明 ============ */
    console.log('\n【#250-B 背景图片透明度只作用图片，底色不变】');
    const bg = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ bgStr: '#EEEEEE', bgAlpha: 100, bgImgPath: '护眼漫绿' });
      await new Promise(x => setTimeout(x, 800));
      const panel = document.querySelector('.se-panel');
      const read = () => {
        const pc = getComputedStyle(panel);
        // 伪元素的 opacity 用 getComputedStyle(panel, '::before') 读
        const before = getComputedStyle(panel, '::before');
        return {
          panelBg: pc.backgroundColor,
          beforeImg: before.backgroundImage,
          beforeOpacity: before.opacity,
          beforeSize: before.backgroundSize,
        };
      };
      const at100 = read();
      r.patchPrefs({ bgAlpha: 40 });
      await new Promise(x => setTimeout(x, 800));
      const at40 = read();
      r.patchPrefs({ bgAlpha: 0 });
      await new Promise(x => setTimeout(x, 800));
      const at0 = read();
      return { at100, at40, at0 };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(bg).slice(0, 520));
    // ★ 防空转：背景图**真的铺上了** —— 否则「底色不变」毫无意义
    check(/reader-bg|url/.test(String(bg?.at100?.beforeImg)),
      `★ 防空转：背景图真的在图片层上（beforeImg=${String(bg?.at100?.beforeImg).slice(0, 60)}）`);
    check(String(bg?.at100?.beforeSize) === 'cover', `图片按 cover 铺满（size=${bg?.at100?.beforeSize}）`);
    // ★ 核心判据：底色在三个 alpha 下**完全一致**
    check(bg?.at100?.panelBg === bg?.at40?.panelBg && bg?.at40?.panelBg === bg?.at0?.panelBg,
      `★ 底色不随 bgAlpha 变化（100/40/0 都是 ${bg?.at100?.panelBg}）`
      + ' —— 对齐上游 LayerDrawable 第一层恒不透明');
    // ★ 图片层确实跟着变
    check(Number(bg?.at100?.beforeOpacity) === 1
      && Math.abs(Number(bg?.at40?.beforeOpacity) - 0.4) < 0.02
      && Math.abs(Number(bg?.at0?.beforeOpacity) - 0) < 0.02,
      `★ 图片层透明度跟着 bgAlpha 走（1 / ${bg?.at40?.beforeOpacity} / ${bg?.at0?.beforeOpacity}）`
      + ' —— 这才是「背景图片的透明度」');

    console.log('\n【#250-B2 无背景图时 alpha 退化为「底色不透明度」（与上游同义）】');
    const noImg = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ bgImgPath: null, bgAlpha: 100 });
      await new Promise(x => setTimeout(x, 700));
      const full = getComputedStyle(document.querySelector('.se-panel')).backgroundColor;
      r.patchPrefs({ bgAlpha: 40 });
      await new Promise(x => setTimeout(x, 700));
      const half = getComputedStyle(document.querySelector('.se-panel')).backgroundColor;
      return { full, half };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(noImg));
    check(noImg?.full !== noImg?.half,
      `★ 无图时 alpha 改的是底色（100 → ${noImg?.full}，40 → ${noImg?.half}）—— 与上游 ColorDrawable 分支同义`);

    /* ============ C. 栏位透明开关（标题栏 / 页眉 / 页脚） ============ */
    console.log('\n【#250-C 标题栏也铺图 + 三个栏位各有透明开关】');
    const bars = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({
        bgImgPath: '山水墨影', bgAlpha: 100,
        toolbarTransparent: true, headerTransparent: true, footerTransparent: true,
        toolbarAlpha: 100, headerAlpha: 100, footerAlpha: 100,
      });
      await new Promise(x => setTimeout(x, 800));
      const read = () => {
        const g = (sel) => {
          const el = document.querySelector(sel);
          return el ? getComputedStyle(el).backgroundColor : '(none)';
        };
        return { head: g('.se-head'), header: g('.rd-tip-header'), footer: g('.rd-tip-footer') };
      };
      const transparent = read();
      // 关掉页眉透明 + 给一个**具体的**不透明度
      r.patchPrefs({ headerTransparent: false, headerAlpha: 30 });
      await new Promise(x => setTimeout(x, 800));
      const h30 = read();
      r.patchPrefs({ headerAlpha: 90 });
      await new Promise(x => setTimeout(x, 800));
      const h90 = read();
      // 标题栏单独关掉
      r.patchPrefs({ toolbarTransparent: false, toolbarAlpha: 50 });
      await new Promise(x => setTimeout(x, 800));
      const t50 = read();
      r.patchPrefs({ headerTransparent: true, headerAlpha: 100, toolbarTransparent: true, toolbarAlpha: 100 });
      await new Promise(x => setTimeout(x, 800));
      return { transparent, h30, h90, t50, back: read() };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(bars).slice(0, 560));
    const T = (v) => String(v) === 'rgba(0, 0, 0, 0)' || String(v) === 'transparent';
    check(T(bars?.transparent?.head) && T(bars?.transparent?.header) && T(bars?.transparent?.footer),
      `★ 默认三处全透明（head=${bars?.transparent?.head} header=${bars?.transparent?.header} footer=${bars?.transparent?.footer}）`
      + ' —— 背景图铺满整个阅读界面');
    // ★ 防空转：两组**不同**的 alpha 必须给出**不同**的背景色
    check(!T(bars?.h30?.header) && !T(bars?.h90?.header) && bars?.h30?.header !== bars?.h90?.header,
      `★ 防空转：页眉不透明度真的生效且可调（30% → ${bars?.h30?.header}，90% → ${bars?.h90?.header}）`);
    // ★ 独立：关页眉不许连带关标题栏/页脚
    check(T(bars?.h30?.footer), '关掉页眉透明时，页脚仍保持透明（三个开关彼此独立）');
    check(T(bars?.h30?.head), '关掉页眉透明时，标题栏仍保持透明（三个开关彼此独立）');
    check(!T(bars?.t50?.head), `★ 标题栏开关也生效（toolbarAlpha=50 → ${bars?.t50?.head}）`);
    check(T(bars?.back?.head) && T(bars?.back?.header) && T(bars?.back?.footer),
      '三个开关都能各自改回透明（不是单向的）');

    console.log('\n【#250-C2 背景图确实铺到了标题栏区域（用户 2026-10-04 第 3 点）】');
    const onHead = await evalJs(`(() => {
      const panel = document.querySelector('.se-panel');
      const head = document.querySelector('.se-head');
      if (!panel || !head) return { err: 'no-elems' };
      const before = getComputedStyle(panel, '::before');
      return {
        headIsChildOfPanel: panel.contains(head),
        beforeImg: before.backgroundImage,
        headRect: head.getBoundingClientRect().toJSON(),
        panelRect: panel.getBoundingClientRect().toJSON(),
      };
    })()`, sessionId);
    check(onHead?.headIsChildOfPanel === true && /reader-bg|url/.test(String(onHead?.beforeImg)),
      '★ 背景层挂在 .se-panel（含标题栏）上 ⇒ 标题栏区域也铺图');
    const covers = onHead?.headRect && onHead?.panelRect
      && Math.abs(onHead.headRect.top - onHead.panelRect.top) < 2;
    check(covers === true,
      `★ 标题栏贴着面板顶端 ⇒ 落在背景层覆盖范围内（head.top=${Math.round(onHead?.headRect?.top ?? -1)} panel.top=${Math.round(onHead?.panelRect?.top ?? -1)}）`);

    /* ============ D. 分页模式不回归 ============ */
    console.log('\n【#250-D 分页模式仍正常（页数 > 1、页码显示、拼接 padding 仍在）】');
    const paged = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ bgImgPath: null, bgAlpha: 100 });
      await new Promise(x => setTimeout(x, 400));
      r.setViewMode('paged');
      await new Promise(x => setTimeout(x, 2500));
      const body = document.querySelector('.se-body');
      const nav = document.querySelector('[data-page-label]');
      const cs = body ? getComputedStyle(body) : null;
      return {
        viewMode: r.viewMode,
        isPaged: body ? body.classList.contains('se-paged') : false,
        colW: cs ? cs.columnWidth : null,
        nav: nav ? nav.textContent.trim() : '(no-nav)',
        padTop: cs ? parseFloat(cs.paddingTop) : null,
        padBottom: cs ? parseFloat(cs.paddingBottom) : null,
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(paged));
    check(paged?.isPaged === true, `已切到分页（viewMode=${paged?.viewMode}）`);
    // 页码形如「3 / 12」⇒ 用一次解析取值，别用正则（避免转义层数出错）
    const navText = String(paged?.nav ?? '');
    const navNums = navText.split('/').map((x) => Number(x.trim()));
    check(Number.isFinite(navNums[0]) && Number.isFinite(navNums[1]) && Math.max(navNums[0], navNums[1]) > 1,
      `★ 分页仍算出多页（页码=${navText}）—— 没被 #250 的改动打回「每章只有一页」`);
    check(parseFloat(String(paged?.colW)) > 10, `列宽仍是真实像素（${paged?.colW}）—— column 布局没坏`);
    check(Number(paged?.padTop) > 0 && Number(paged?.padBottom) > 0,
      `★ 分页模式的拼接 padding 仍在（上 ${paged?.padTop} / 下 ${paged?.padBottom}）`);

    /* ============ E. 切回滚动模式不残留 inline ============ */
    console.log('\n【#250-E 切回滚动模式：列宽/padding 正确清理】');
    const back = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      r.setViewMode('scroll');
      await new Promise(x => setTimeout(x, 1500));
      const body = document.querySelector('.se-body');
      const cs = body ? getComputedStyle(body) : null;
      return {
        isPaged: body ? body.classList.contains('se-paged') : null,
        colW: cs ? cs.columnWidth : null,
        // ★ 判「inline 残留」必须看 **inline style**，不能看 computed ——
        //   .se-body 样式表里本来就有 overflow:auto（滚动模式必须有），
        //   computed 永远是 auto ⇒ 用它断言必然假失败（探针第一版就踩了这个）。
        inlineOverflowX: body ? (body.style.overflowX || '(空)') : null,
        inlineColWidth: body ? (body.style.columnWidth || '(空)') : null,
        padTop: cs ? parseFloat(cs.paddingTop) : null,
        padBottom: cs ? parseFloat(cs.paddingBottom) : null,
      };
    })()`, sessionId);
    console.log('     ' + JSON.stringify(back));
    check(back?.isPaged === false, '已切回滚动');
    check(String(back?.inlineColWidth) === '(空)',
      `★ 分页的 inline column-width 已清（inline=${back?.inlineColWidth}）—— 没继承分页的列宽`);
    check(String(back?.inlineOverflowX) === '(空)',
      `★ 分页的 inline overflow-x 已清（inline=${back?.inlineOverflowX}）—— 底部不会多出一条横条`);
    // ★ 切回滚动后拼接 padding **仍应保留**（它是 #250 的修复，不是分页专属）
    check(Number(back?.padBottom) > 0, `★ 滚动模式拼接 padding 仍在（下=${back?.padBottom}）`);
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
