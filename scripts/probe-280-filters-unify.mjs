/**
 * `#280` 五页筛选组件统一 —— 真浏览器端到端验收。
 *
 * ## 跑法（自带临时实例，不碰 3000）
 * ```bash
 * SMOKE_PORT=3616 SMOKE_CDP=9526 node scripts/probe-280-filters-unify.mjs
 * ```
 *
 * ## 判据（★ = 防空转）
 *  D1 ★ 跨源搜索页工具栏：引擎/类型 = FilterDropdown（.fd-btn ×2）、分组 = SourceGroupFilter
 *      （.sg-btn，「分组 · 全部分组」）—— 与其它页同一份组件；
 *  D2 ★ 搜索页源列表筛选框占位含「分组」（字段口径 = 名称/URL/注释/分组）；
 *  D3 ★ 分组下拉弹层：全部分组 / 各分组（含合成源的 科幻/玄幻/mock280）/ 未分组 行齐全；
 *  S1 ★ 分组计数**按类型下钻**（store 级）：legado+image ⇒ 池子只剩 image 源，
 *      分组选项只剩该类型有的组（无此类型源的分组被过滤、未分组行消失）；
 *  S2 ★ 不选类型 ⇒ 全量池 + 未分组兜底行；
 *  S3 ★ 筛选框字段口径（源管理 store）：按注释、按分组名都能命中（名称/URL 不含该词）；
 *  S4 ★ 组件高度统一：fd-btn / sg-btn / 筛选输入框 全部 32px（±1）；
 *  S5 ★ fd 弹层样式：li 行 + 右侧计数徽章（.fd-menu li em），首行「全部引擎」；
 *  D4 ★ 书院发现页有类型 FilterDropdown + 分组 sg-btn + 筛选框含「分组」；影院无类型控件。
 *
 * ## 造数
 *  4 个合成源直接注入 sources store（不落服务端，探针会话内有效）：
 *  a1 legado/text/科幻,玄幻/备注甲 · a2 legado/image/科幻 · a3 legado/text/未分组 · a4 maccms/科幻
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3616);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9526);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-280');
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 20000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    let v = null;
    try { v = await fn(); } catch { /* 页面未挂载等瞬时异常按未就绪处理 */ }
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

  const log = fs.openSync(path.join(TMP, 'server.txt'), 'a');
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO,
    env: {
      ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: TMP,
      YUEDU_KV_FILE: path.join(TMP, 'kv.json'),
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
    await send('Page.navigate', { url: APP + '/#/search' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');
    // ★ 先等 store 从服务端加载完成（loaded 守卫）再注入 mock —— 否则 onMounted 的
    //   loadMeta() 异步返回会把整表替换覆盖掉（数据变多后加载变慢，竞态翻车，S1~S3 假红）
    const loadDone = await waitFor(() => evalJs(`window.__pinia._s.get('sources').loaded === true`), 20000);
    check(!!loadDone, '前置：sources store 已从服务端加载完成（loaded=true）');

    /* 注入合成源（store 级，不落服务端）。
       ★★★ 竞态（踩了两轮才定位）：MainLayout 与 SearchView 的 onMounted **并发**各调一次
         loadMeta()，loaded 守卫拦不住 in-flight 的第二个 —— 它的 fetch 早已发出，
         稍后返回时**从闭包里直接写 ref**（sources.value = ...），连封死 store 实例的
         loadMeta 都拦不住。修法 = 注入后开一个静默观察窗（900ms）确认 mock 没被覆盖，
         被覆盖就重注（最多 8 轮）；确认后所有 in-flight 都已落定，断言才可信。 */
    let synthStable = false;
    for (let i = 0; i < 8 && !synthStable; i += 1) {
      await evalJs(`(() => {
        const st = window.__pinia._s.get('sources');
        st.loadMeta = async () => 'noop';
        const mk = (id, kind, sourceType, group, comment) => ({
          id, kind, name: '源' + id.toUpperCase(), comment, group, sourceType,
          state: { enabled: true, searchEnabled: true, exploreEnabled: true },
          addedAt: 0, customOrder: 0,
        });
        const synth = [
          mk('s280a', 'legado', 'text', '科幻,玄幻', '备注甲'),
          mk('s280b', 'legado', 'image', '科幻', ''),
          mk('s280c', 'legado', 'text', '', ''),
          mk('s280d', 'maccms', 'video', '科幻', ''),
        ];
        st.sources = [...synth];
        return st.sources.length;
      })()`);
      await sleep(900);
      synthStable = await evalJs(`(() => {
        const st = window.__pinia._s.get('sources');
        return st.sources.length === 4 && st.sources[0]?.id === 's280a';
      })()`);
    }
    check(synthStable, '前置：合成源注入稳定（静默窗 900ms 后未被 in-flight loadMeta 覆盖）');

    /* ===== D1：搜索页工具栏 = fd-btn×2（引擎/类型）+ sg-btn（分组，SourceGroupFilter） ===== */
    const d1 = await evalJs(`(() => {
      const bar = document.querySelector('.toolbar.searchbar');
      if (!bar) return null;
      const fd = bar.querySelectorAll('.fd-btn').length;
      const sg = bar.querySelector('.sg-btn');
      return { fd, sgText: sg ? sg.textContent.replace(/\\s+/g, ' ').trim() : '' };
    })()`);
    check(!!d1 && d1.fd === 2 && !!d1.sgText && d1.sgText.includes('分组 · 全部分组'),
      '★ D1 搜索页：引擎/类型=FilterDropdown、分组=SourceGroupFilter（' + JSON.stringify(d1) + '）');

    /* ===== D2：源列表筛选框占位含「分组」（输入框在下拉打开时才渲染 ⇒ 先点开） ===== */
    await evalJs(`(() => {
      document.querySelector('.toolbar.searchbar .tb-src-btn').click();
      return 'open';
    })()`);
    await sleep(300);
    const d2 = await evalJs(`(() => {
      const el = document.querySelector('.sp-search input');
      return { ph: el ? el.placeholder : '' };
    })()`);
    check(!!d2 && d2.ph.includes('分组') && d2.ph.includes('注释'),
      '★ D2 搜索页筛选框占位 = 名称/URL/注释/分组（' + JSON.stringify(d2) + '）');
    await evalJs(`(() => { document.body.click(); return 'ok'; })()`);
    await sleep(200);

    /* ===== D3：分组下拉弹层行齐全（全部分组/各分组/未分组） ===== */
    await evalJs(`(() => {
      const bar = document.querySelector('.toolbar.searchbar');
      bar.querySelector('.sg-btn').click();
      return 'open';
    })()`);
    await sleep(300);
    const d3 = await evalJs(`(() => {
      const menu = document.querySelector('.toolbar.searchbar .sg-menu');
      if (!menu) return null;
      const lis = [...menu.querySelectorAll('li')].map((x) => (x.textContent || '').replace(/\\s+/g, ' ').trim());
      return {
        all: lis.some((t) => t.startsWith('全部分组')),
        keHuan: lis.some((t) => t.startsWith('科幻')),
        xuanHuan: lis.some((t) => t.startsWith('玄幻')),
        ungrouped: lis.some((t) => t.startsWith('未分组')),
        n: lis.length,
      };
    })()`);
    check(!!d3 && d3.all && d3.keHuan && d3.xuanHuan && d3.ungrouped,
      '★ D3 分组弹层：全部分组/各分组/未分组 行齐全（' + JSON.stringify(d3) + '）');
    await evalJs(`(() => { document.body.click(); return 'ok'; })()`);
    await sleep(200);

    /* ===== 切到源管理页 ===== */
    await evalJs(`(() => { location.hash = '#/source-mgr'; return 'ok'; })()`);
    const srcPage = await waitFor(() => evalJs(`(() => (document.querySelector('.src-count') ? 'sources' : null))()`), 10000);
    check(srcPage === 'sources', '★ B0 已切到源管理页（.src-count 就绪门）');

    /* ===== S1/S2：分组计数按类型下钻（store 级） ===== */
    const s1 = await evalJs(`(() => {
      const st = window.__pinia._s.get('sources');
      st.srcKind = 'legado'; st.srcSourceType = 'image';
      return { opts: st.srcGroupOptions.map((o) => o.name + ':' + o.count), allCount: st.srcGroupPool.length };
    })()`);
    check(!!s1 && s1.opts.length === 1 && s1.opts[0] === '科幻:1' && s1.allCount === 1,
      '★ S1 legado+image ⇒ 分组只剩「科幻:1」（玄幻/未分组被过滤；' + JSON.stringify(s1) + '）');
    const s2 = await evalJs(`(() => {
      const st = window.__pinia._s.get('sources');
      st.srcKind = 'all'; st.srcSourceType = '';
      // store 返回的是 name（「未分组」是哨兵 \u0000__ungrouped__，渲染层才译成人话 —— D3 已验 UI）
      return { opts: st.srcGroupOptions.map((o) => o.name + ':' + o.count), allCount: st.srcGroupPool.length };
    })()`);
    check(!!s2 && s2.opts.includes('科幻:3') && s2.opts.includes('玄幻:1') && s2.opts.includes('\u0000__ungrouped__:1') && s2.allCount === 4,
      '★ S2 不选类型 ⇒ 全量池（科幻3/玄幻1/未分组1，' + JSON.stringify(s2) + '）');

    /* ===== S3：筛选框字段口径（注释/分组可搜） ===== */
    const s3a = await evalJs(`(() => {
      const st = window.__pinia._s.get('sources');
      st.srcQuery = '备注甲';
      return st.shownSources.map((s) => s.id);
    })()`);
    check(s3a.length === 1 && s3a[0] === 's280a', '★ S3-a 按注释「备注甲」命中（' + JSON.stringify(s3a) + '）');
    const s3b = await evalJs(`(() => {
      const st = window.__pinia._s.get('sources');
      st.srcQuery = '科幻';
      return st.shownSources.map((s) => s.id);
    })()`);
    check(s3b.length === 3 && s3b.includes('s280a') && s3b.includes('s280b') && s3b.includes('s280d'),
      '★ S3-b 按分组「科幻」命中 3 源（名称/URL 都不含该词；' + JSON.stringify(s3b) + '）');
    const s3ph = await evalJs(`(() => {
      const row = [...document.querySelectorAll('.toolbar')].find((r) => r.querySelector('input[placeholder*="搜索"]'));
      return { ph: row ? row.querySelector('input').placeholder : '' };
    })()`);
    check(!!s3ph && s3ph.ph.includes('分组'), '★ S3-c 源管理筛选框占位含「分组」（' + JSON.stringify(s3ph) + '）');
    await evalJs(`(() => { const st = window.__pinia._s.get('sources'); st.srcQuery = ''; return 'ok'; })()`);

    /* ===== S4：组件高度统一 32px ===== */
    const s4 = await evalJs(`(() => {
      const row = [...document.querySelectorAll('.toolbar')].find((r) => r.querySelector('input[placeholder*="搜索"]'));
      if (!row) return null;
      const h = (el) => (el ? Math.round(el.getBoundingClientRect().height) : null);
      return {
        fd: h(row.querySelector('.fd-btn')),
        sg: h(row.querySelector('.src-group-filter .sg-btn')),
        input: h(row.querySelector('input[placeholder*="搜索"]')),
      };
    })()`);
    check(!!s4 && s4.fd === 32 && s4.sg === 32 && s4.input === 32,
      '★ S4 组件高度统一：fd/sg/input = 32/32/32（' + JSON.stringify(s4) + '）');

    /* ===== S5：fd 弹层样式（li 行 + 计数徽章 + 首行全部引擎） ===== */
    await evalJs(`(() => {
      [...document.querySelectorAll('.toolbar .fd-btn')][0].click();
      return 'open';
    })()`);
    await sleep(300);
    const s5 = await evalJs(`(() => {
      const menu = document.querySelector('.toolbar .fd-menu');
      if (!menu) return null;
      const first = menu.querySelector('li');
      return {
        first: first ? first.textContent.replace(/\\s+/g, ' ').trim() : '',
        hasBadge: !!first?.querySelector('em'),
        n: menu.querySelectorAll('li').length,
      };
    })()`);
    check(!!s5 && s5.first.startsWith('全部引擎') && s5.hasBadge && s5.n >= 2,
      '★ S5 fd 弹层：首行「全部引擎」+ 计数徽章（' + JSON.stringify(s5) + '）');
    await evalJs(`(() => { document.body.click(); return 'ok'; })()`);
    await sleep(200);

    /* ===== D4：书院发现页 / 影院发现页 ===== */
    await evalJs(`(() => { location.hash = '#/discovery/books'; return 'ok'; })()`);
    await waitFor(() => evalJs(`(() => (document.querySelector('.disc-page') ? 'ok' : null))()`), 10000);
    await sleep(600);
    const d4a = await evalJs(`(() => {
      const lp = document.querySelector('.left-panel');
      if (!lp) return null;
      return {
        typeFd: !!lp.querySelector('.src-type-filter .fd-btn'),
        sg: !!lp.querySelector('.sg-btn'),
        ph: lp.querySelector('.disc-search')?.placeholder ?? '',
      };
    })()`);
    check(!!d4a && d4a.typeFd && d4a.sg && d4a.ph.includes('分组'),
      '★ D4-a 书院发现页：类型 FilterDropdown + 分组 sg-btn + 筛选框含「分组」（' + JSON.stringify(d4a) + '）');
    await evalJs(`(() => { location.hash = '#/discovery/video'; return 'ok'; })()`);
    await sleep(900);
    const d4b = await evalJs(`(() => {
      const lp = document.querySelector('.left-panel');
      if (!lp) return null;
      return {
        typeFd: !!lp.querySelector('.src-type-filter .fd-btn'),
        sg: !!lp.querySelector('.sg-btn'),
      };
    })()`);
    check(!!d4b && !d4b.typeFd && d4b.sg,
      '★ D4-b 影院发现页：无类型控件（恒 video）、分组 sg-btn 在（' + JSON.stringify(d4b) + '）');

    /* ===== D5：`#281` 纵向排列场景宽度统一（引擎/类型 = 分组组件满宽） ===== */
    await evalJs(`(() => { location.hash = '#/workshop'; return 'ok'; })()`);
    await waitFor(() => evalJs(`(() => (document.querySelector('.ws-filters') ? 'ok' : null))()`), 10000);
    await sleep(600);
    const d5a = await evalJs(`(() => {
      const wrap = document.querySelector('.ws-filters');
      if (!wrap) return null;
      const col = getComputedStyle(wrap).flexDirection === 'column';
      const fd = wrap.querySelector('.fd-btn');
      const sg = document.querySelector('.src-panel .sg-btn');
      if (!fd || !sg) return { col, fd: !!fd, sg: !!sg };
      const w1 = Math.round(fd.getBoundingClientRect().width);
      const w2 = Math.round(sg.getBoundingClientRect().width);
      return { col, fdW: w1, sgW: w2, same: Math.abs(w1 - w2) <= 2 };
    })()`);
    check(!!d5a && d5a.col && d5a.same,
      '★ D5-a 工坊页：引擎/类型纵向排列且宽度 = 分组组件（' + JSON.stringify(d5a) + '）');
    await evalJs(`(() => { location.hash = '#/discovery/books'; return 'ok'; })()`);
    await waitFor(() => evalJs(`(() => (document.querySelector('.disc-page') ? 'ok' : null))()`), 10000);
    await sleep(600);
    const d5b = await evalJs(`(() => {
      const lp = document.querySelector('.left-panel');
      if (!lp) return null;
      const fd = lp.querySelector('.src-type-filter .fd-btn');
      const sg = lp.querySelector('.sg-btn');
      if (!fd || !sg) return { fd: !!fd, sg: !!sg };
      const w1 = Math.round(fd.getBoundingClientRect().width);
      const w2 = Math.round(sg.getBoundingClientRect().width);
      return { fdW: w1, sgW: w2, same: Math.abs(w1 - w2) <= 2 };
    })()`);
    check(!!d5b && d5b.same,
      '★ D5-b 书院发现页：类型下拉宽度 = 分组组件（' + JSON.stringify(d5b) + '）');

    console.log('\n===== 结果：通过 ' + pass + ' / 失败 ' + fail + ' =====');
  } finally {
    server.kill();
    chrome.kill();
    console.log('(临时实例已关闭；TMP=' + TMP + ')');
  }
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('探针异常：', e); process.exit(1); });
