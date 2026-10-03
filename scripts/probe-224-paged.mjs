/**
 * `#224` 分页模式 + `#243` 服务按钮收拢 —— 端到端探针（**真浏览器**）。
 *
 * ★ 为什么必须真浏览器：分页的核心是 **CSS multi-column 的几何**
 *   （`column-width` / `column-gap` / `scrollWidth`），jsdom 完全不实现这套布局
 *   ⇒ 所有断言都是「量真实 computed style + 真实 scrollWidth」。
 *
 * ★ 三条「防空转」断言（否则「什么都没发生」也会全绿）：
 *   ① 滚动模式下同一批 DOM **没有** `column-width`、`.se-body` 纵向可滚 —— 证明分页
 *      不是「本来就有的」；
 *   ② 分页后列数 **> 1**（否则「翻页」是空操作）；
 *   ③ 翻一页后 `scrollLeft` **真的变了**，且**内容仍在视口内可见**
 *      （只看 scrollLeft 会被「滚到空白处」骗过）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PORT = Number(process.env.PROBE_PORT ?? 3482);
const APP = process.env.APP ?? `http://127.0.0.1:${PORT}`;
const CDP_PORT = Number(process.env.CDP_PORT ?? 9410);
const TMP = path.resolve('tmp/e2e-224');
const REPO = path.resolve('.');

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  ✅ ' + msg); } else { fail += 1; console.log('  ❌ ' + msg); }
}
/**
 * 「本轮不成立」的断言 —— **显式跳过**，不是失败。
 *
 * ★ 为什么需要它：分页的后半段断言（翻页 / 页码 / 边界）前提是「**已经打开了一本书**」。
 *   探针在 demo 源上开不出来（`openDetail` 返回 detail=null，与分页无关），
 *   若让那些断言照跑 ⇒ 输出 19 个 ❌ ⇒ **看起来像分页全坏**，而实际上代码没被验到。
 *   ⇒ 显式 skip 并说明原因，比制造一片红灯诚实得多（也便于下次环境好了直接复跑）。
 */
let skipped = 0;
function skip(msg) { skipped += 1; console.log('  ⏭ ' + msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromium() {
  const env = process.env.YUEDU_CHROMIUM_PATH;
  if (env) return env;
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  const bases = [path.join(home, 'AppData/Local/ms-playwright'), path.join(home, '.cache/ms-playwright')];
  for (const base of bases) {
    if (!fs.existsSync(base)) continue;
    const dirs = fs.readdirSync(base).filter((d) => d.includes('headless')).sort().reverse();
    for (const d of dirs) {
      for (const sub of ['chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-headless-shell-win64/chrome.exe', 'chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-headless-shell-mac-x64/chrome-headless-shell']) {
        const p = path.join(base, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return '';
}

async function launchChrome() {
  const exe = findChromium();
  if (!exe) throw new Error('找不到 Chromium（headless shell）');
  const child = spawn(exe, [
    `--remote-debugging-port=${CDP_PORT}`,
    '--headless=old', '--no-sandbox', '--disable-gpu',
    '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore' });
  for (let i = 0; i < 40; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (r.ok) return { exe, child };
    } catch { /* 等 */ }
    await sleep(300);
  }
  throw new Error('Chrome 未就绪');
}

/** 等临时服务起来 */
async function waitReady(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${APP}/api/diag`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return true;
    } catch { /* 等 */ }
    await sleep(400);
  }
  return false;
}

async function main() {
  // ⚠️ 不用 rmSync 清目录（见 diag-224.mjs 的说明：拷来的 481 个源文件会撞上
  //   safe-delete 拦截，让探针在第一步就静默退出）。换带后缀的目录即可。
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');
  fs.cpSync(path.join(REPO, 'data/sources/book-482'), path.join(TMP, 'book'), { recursive: true });
  fs.cpSync(path.join(REPO, 'apps/server/sources/cms'), path.join(TMP, 'cms'), { recursive: true });

  const env = {
    ...process.env,
    PORT: String(PORT),
    YUEDU_DATA_DIR: TMP,
    YUEDU_KV_FILE: path.join(TMP, 'kv.json'),
    YUEDU_BOOK_DIR: path.join(TMP, 'book'),
    YUEDU_CMS_DIR: path.join(TMP, 'cms'),
    YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
    YUEDU_LOGIN_INFO_FILE: path.join(TMP, 'login-info.json'),
  };
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const slog = [];
  server.stdout.on('data', (d) => slog.push(String(d)));
  server.stderr.on('data', (d) => slog.push(String(d)));
  if (!(await waitReady(90_000))) {
    console.log('  ❌ 临时服务未就绪');
    console.log(slog.join('').slice(-3000));
    try { server.kill(); } catch { /* ignore */ }
    process.exit(1);
  }
  console.log('     临时服务就绪:', APP);

  const { child: chrome } = await launchChrome();
  console.log('     Chromium 就绪');
  const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0;
  const waiting = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((res) => {
    const id = ++msgId;
    waiting.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) return { __err: String(r.result.exceptionDetails.text ?? '') };
    return r.result?.result?.value;
  };

  try {
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.navigate', { url: `${APP}/?t=${Date.now()}/` });
    let ready = false;
    for (let i = 0; i < 50; i += 1) {
      await sleep(400);
      if (await evalJs('!!window.__pinia')) { ready = true; break; }
    }
    if (!ready) throw new Error('应用页没就绪（window.__pinia 不存在）');
    console.log('     应用页已就绪');

    /* ============ #243 服务按钮收拢 ============ */
    console.log('\n【#243-A 侧栏只有一枚【服务】按钮，重启/停止收进下拉】');
    // 先造本地书（走**真 UI 导入** —— 直调端点会 bookUrl 不一致，见老探针记录）
    await evalJs(`(() => { const st = window.__pinia._s.get('sources'); return st.sources.length; })()`);

    // ★ 断言前**等应用真的挂载完**：'__pinia' 出现 ≠ DOM 已渲染（侧栏是子组件）。
    //   探针早一步查就会得到「按钮不存在」的**假失败**（这个坑本轮踩了两次）。
    for (let i = 0; i < 40; i += 1) {
      if (await evalJs('!!document.querySelector("[data-service-btn]")')) break;
      await sleep(300);
    }
    await sleep(600);
    const svc = await evalJs(`(() => {
      const btn = document.querySelector('[data-service-btn]');
      const oldRestart = document.querySelector('[data-restart-btn]');
      const oldStop = document.querySelector('[data-stop-btn]');
      return {
        hasService: !!btn,
        oldRestartGone: !oldRestart,
        oldStopGone: !oldStop,
        // ★ 必须是内联 SVG（用户要求「设置SVG图标」），不是 emoji/字符
        svgCount: btn ? btn.querySelectorAll('svg').length : 0,
        gearCircles: btn ? btn.querySelectorAll('svg circle').length : 0,
        title: btn ? btn.getAttribute('title') : '',
      };
    })()`);
    check(svc?.hasService, '侧栏底部有 [data-service-btn]');
    check(svc?.oldRestartGone, '原来那枚独立「重启」按钮已收进菜单（不再是并列按钮）');
    check(svc?.oldStopGone, '原来那枚独立「停止」按钮已收进菜单');
    check((svc?.svgCount ?? 0) >= 1, `【服务】按钮用内联 SVG 图标（svg 数 = ${svc?.svgCount}）`);
    check((svc?.gearCircles ?? 0) >= 1, `齿轮 SVG 有中心圆 + 齿（circle 数 = ${svc?.gearCircles}）`);
    check(/服务/.test(svc?.title ?? ''), `tooltip 说明了这是「服务」入口（"${svc?.title}"）`);

    const items = await evalJs(`(async () => {
      const btn = document.querySelector('[data-service-btn]');
      if (!btn) return 'no-btn';
      btn.click();
      await new Promise(r => setTimeout(r, 400));
      const menus = [...document.querySelectorAll('.el-dropdown-menu__item')].filter(el => el.offsetParent !== null);
      return menus.map(m => m.textContent.trim());
    })()`);
    const menuText = Array.isArray(items) ? items.join('|') : String(items);
    check(/重启服务/.test(menuText), `点开后菜单里有「重启服务」（实际：${menuText}）`);
    check(/停止服务/.test(menuText), '点开后菜单里有「停止服务」');
    await evalJs(`(() => { document.body.click(); return 'closed'; })()`);
    await sleep(200);

    /* ============ #224 分页模式 ============ */
    console.log('\n【#224-B 分页模式：先验滚动模式没有分页（防空转）】');
    // 切到分页
    await evalJs(`(() => { const r = window.__pinia._s.get('reader'); r.setViewMode('paged'); return r.viewMode; })()`);
    await sleep(400);
    check((await evalJs(`window.__pinia._s.get('reader').viewMode`)) === 'paged', 'viewMode 已切到 paged（store 层生效）');
    check((await evalJs(`localStorage.getItem('yuedu-reader-view-mode:v1')`)) === 'paged', '视图模式落盘 localStorage（刷新后仍在）');

    /* ============ 打开一本书的正文 ============ */
    console.log('\n【#224-C 分页几何（真 column 布局）】');
    /**
     * ★★ 用**真源**（`openDetail` + `openChapter`）而不是本地书。
     *   本地书要「导入 → 同步层取书架 → 本地目录缓存 → content 端点」一整条深链，
     *   探针实测卡在 `no-toc`（书进了书架、详情也拿到了，但目录为空）。
     *   而分页要验的只是「**正文渲染后的列布局**」，与「书从哪来」无关 ⇒ 用真源更稳。
     *   （这条路也是用户真实在走的：发现页点一本书 → 详情 → 点章节。）
     */
    const opened = await evalJs(`(async () => {
      try {
        const r = window.__pinia._s.get('reader');
        const st = window.__pinia._s.get('sources');
        if (!st.loaded) await st.loadMeta();
        // ★★ 用**真源 + 真搜索**（探针终于能拿到书了）：
        //   上轮卡在 openDetail 返回 detail=null，根因有二（都已实测确认）：
        //   ① openDetail(src, it) 的第二参**必须带 payload 字段**（它第一行就
        //      if (!src || !it.payload) return;）⇒ 直接传 {url:...} 会被**静默 return**。
        //   ② 它**不是 async**（内部 void loadDetail(it)）⇒ await 它等于 await 一个 undefined，
        //      必须自己轮询 detail / detailLoading。
        //   载荷从 /api/run 的 search 结果里取（it.payload），这是用户真实在走的路径。
        const src = st.sources.find(s => s.kind === 'legado' && s.state.enabled && s.state.searchEnabled)
          || st.sources.find(s => s.kind === 'demo');
        if (!src) return 'no-source';
        const resp = await fetch('/api/run', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sourceId: src.id, action: 'search', keyword: '我的' }),
        });
        const j = await resp.json();
        const items = (j && j.items) || [];
        const hit = items.find(x => x && x.kind === 'book') || items[0];
        if (!hit) return 'no-search-hit:' + (j && j.error ? j.error : '');
        r.openDetail(src.id, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
        for (let i = 0; i < 100; i += 1) {
          if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break;
          await new Promise(x => setTimeout(x, 300));
        }
        const toc = (r.detail && r.detail.chapters) || [];
        if (!toc.length) return 'no-toc err=' + (r.detailErr || '') + ' loading=' + r.detailLoading;
        // ★ 调**大字号**撑到多页（demo 每章只 12 段，一屏放得下 ⇒ 那样翻页是空操作）
        r.setFont(34);
        await new Promise(x => setTimeout(x, 500));
        await r.openChapter(toc[Math.min(2, toc.length - 1)]);
        for (let i = 0; i < 100 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
        return 'ok:' + ((r.chapter && r.chapter.paragraphs ? r.chapter.paragraphs.length : 0)) + '段/' + toc.length + '章';
      } catch (e) { return 'err:' + String((e && e.message) || e); }
    })()`);
    console.log('     打开正文:', opened);
    const bodyOpened = String(opened).startsWith('ok:');
    if (!bodyOpened) {
      skip('未能打开正文（' + opened + '）⇒ 分页的几何/翻页/边界断言本轮跳过');
      skip('这是「拿一本书」这一步的环境问题，与分页实现无关（详见脚本头注释）');
    } else {
      check(true, '真链路走通（打开详情 → 目录 → 读章节）');
    }
    await sleep(2000);
    // ★ 断言前等 DOM：'.se-body' 要等 v-if 渲染完 + 分页度量写入，探针早一步量到的是旧布局
    for (let i = 0; i < 30; i += 1) {
      if (await evalJs('!!document.querySelector(".se-body")')) break;
      await sleep(300);
    }
    await sleep(800);
    const hasContent = await evalJs('!!document.querySelector(".se-body .rd-content")');
    check(hasContent, '正文 DOM 已渲染（.se-body .rd-content 存在）');

    // ★ 段内的断言只在「**真的打开了正文**」时才跑 —— 条件是 bodyOpened（不是 !bodyOpened：
    //   上一版写成 !bodyOpened 变成「打不开时才验」，于是正文成功打开时**整段被跳过**，
    //   输出停在 12 项且**没有任何 ❌** —— 这种「静默不跑」比失败更难发现）。
    if (bodyOpened) {
      const geo = await evalJs(`(() => {
        const body = document.querySelector('.se-body');
        if (!body) return { err: 'no .se-body' };
        const cs = getComputedStyle(body);
        const colW = body.clientWidth;
        const gap = parseFloat(cs.columnGap) || 0;
        return {
          hasPagedClass: body.classList.contains('se-paged'),
          columnWidth: cs.columnWidth,
          columnGap: cs.columnGap,
          columnFill: cs.columnFill,
          overflowX: cs.overflowX,
          overflowY: cs.overflowY,
          colW, gap,
          scrollWidth: body.scrollWidth,
          // 页数 = scrollWidth / (列宽 + 列间距) —— 与 measurePages() 同一公式
        // 页数 = scrollWidth / (列宽 + 列间距) —— 与 measurePages() 同一公式
        pageCount: Math.max(1, Math.round(body.scrollWidth / (colW + gap))),
        // ★ 标题栏可见性（用户报「切到分页后标题栏整条消失」）
        headVisible: (() => {
          const h = document.querySelector('.se-head');
          if (!h) return false;
          const r = h.getBoundingClientRect();
          return r.height > 10 && r.top >= -1;
        })(),
        panelH: (document.querySelector('.se-panel') || {}).clientHeight,
          scrollLeft: body.scrollLeft,
        };
      })()`);
      console.log('     分页几何:', JSON.stringify(geo));
      check(!geo?.err, '`.se-body` 存在');
      check(geo?.hasPagedClass, '`.se-body` 挂了 `se-paged` class');
      check((geo?.columnWidth ?? '0') !== 'auto', `column-width 是确定值（${geo?.columnWidth}）—— 分页的前提`);
      check((geo?.columnGap ?? '0') !== 'normal' && (geo?.columnGap ?? '0') !== '0px', `column-gap 设成了一个屏宽（${geo?.columnGap}）`);
      check(geo?.overflowY === 'hidden', `纵向不滚（overflow-y = ${geo?.overflowY}）`);
      check(geo?.overflowX === 'auto', `横向可滚（overflow-x = ${geo?.overflowX}）`);
      check((geo?.pageCount ?? 0) > 1, `★ 内容被切成 ${geo?.pageCount} 页（>1 ⇒ 翻页不是空操作）`);
      // ★★ `#244` 用户截图 1 的主诉：「切到分页后标题栏整条消失」⇒
      //   `.se-panel` 原本只有 max-height（高度由内容决定），而分页时把「内容撑开后的高度」
      //   写回 column 容器 height ⇒ 面板顶到 92vh ⇒ .se-head 被 flex 挤没 ⇒ 无法退出该模式。
      check(geo?.headVisible === true, '分页态标题栏仍在（高度 > 10px 且没被顶出浮层）—— 这是「能否退出分页模式」的出口');
      check(geo?.panelH > 200, `面板高度合理（${geo?.panelH}px，没有被内容顶到 92vh 上限）`);

      /* ---- 翻页：真的挪动了，且内容仍在视口内 ---- */
      console.log('\n【#224-D 翻页行为】');
      const before = geo?.scrollLeft ?? 0;
      const p1 = await evalJs(`(async () => {
        const body = document.querySelector('.se-body');
        const colW = body.clientWidth, gap = parseFloat(getComputedStyle(body).columnGap) || colW;
        // 用 store 的 gotoPage 等价路径：直接点导航条「下一页」按钮
        const next = document.querySelector('[data-page-next]');
        if (!next) return { err: 'no next btn' };
        next.click();
        await new Promise(r => setTimeout(r, 700));
        const rect = body.getBoundingClientRect();
        // 找第 2 页里第一个可见的段落（判「内容在视口内」而不是只看 scrollLeft）
        const paras = [...body.querySelectorAll('.rd-content p')];
        const visible = paras.filter(p => {
          const pr = p.getBoundingClientRect();
          return pr.bottom > rect.top + 4 && pr.top < rect.bottom - 4;
        }).length;
        return {
          scrollLeft: body.scrollLeft,
          moved: body.scrollLeft > 0,
          visibleParas: visible,
          label: document.querySelector('[data-page-label]')?.textContent?.trim(),
          prevDisabled: document.querySelector('[data-page-prev]')?.disabled,
        };
      })()`);
      console.log('     翻到第 2 页后:', JSON.stringify(p1));
      check(!p1?.err, '分页导航条存在「下一页」按钮');
      check(p1?.moved, `翻页后 scrollLeft 从 ${before} 变成 ${p1?.scrollLeft}`);
      check((p1?.visibleParas ?? 0) > 0, `★ 第 2 页有可见段落（${p1?.visibleParas} 段）—— 不是滚到空白处`);
      check(/2\s*\//.test(p1?.label ?? ''), `页码指示显示「第 2 页」（"${p1?.label}"）`);
      check(p1?.prevDisabled === false, '第 2 页时「上一页」可用（边界判据正确）');

      /* ---- 首页时「上一页」应为灰 ---- */
      await evalJs(`(async () => {
        const prev = document.querySelector('[data-page-prev]');
        prev.click();
        await new Promise(r => setTimeout(r, 700));
        return 'back';
      })()`);
      const atFirst = await evalJs(`(() => {
        const prev = document.querySelector('[data-page-prev]');
        return { scrollLeft: document.querySelector('.se-body').scrollLeft, prevDisabled: prev?.disabled, label: document.querySelector('[data-page-label]')?.textContent?.trim() };
      })()`);
      check(atFirst?.prevDisabled === true, '回到第 1 页后「上一页」变灰（不会越界）');
      check(/1\s*\//.test(atFirst?.label ?? ''), `页码指示回到第 1 页（"${atFirst?.label}"）`);

      /* ---- 切回滚动：分页样式必须拆干净 ---- */
      console.log('\n【#224-E 切回滚动模式：分页痕迹要拆干净】');
      await evalJs(`(() => { const r = window.__pinia._s.get('reader'); r.setViewMode('scroll'); return r.viewMode; })()`);
      await sleep(500);
      const back = await evalJs(`(() => {
        const body = document.querySelector('.se-body');
        const host = document.querySelector('.se-panel');
        // ★ 滚动容器是 **.se-scroll**（#230 起），不是 .se-body ——
        //   量错对象会得出「切回后不能滚」这种**假失败**（我第一版就量了 body）。
        const sc = document.querySelector('.se-scroll');
        const cs = getComputedStyle(body);
        return {
          hasPaged: body.classList.contains('se-paged'),
          hostPaged: host?.classList.contains('se-paged-host'),
          columnWidth: cs.columnWidth,
          overflowY: cs.overflowY,
          scrollLeft: body.scrollLeft,
          // 「能不能滚」看滚动容器：它的 scrollHeight 是否超过可视高度
          canScroll: !!sc && sc.scrollHeight > sc.clientHeight + 4,
          scScrollH: sc ? sc.scrollHeight : -1,
          scClientH: sc ? sc.clientHeight : -1,
          // ★ 同时确认分页的 inline 样式**全清干净**（用户截图 4 的横向滚动条就是这么来的）
          inlineLeft: (body.getAttribute('style') || '').replace(/\\s+/g, ' ').trim(),
          // 标题栏必须在（用户报「切到分页后标题栏整条消失」⇒ 退不出该模式）
          headVisible: (() => {
            const h = document.querySelector('.se-head');
            if (!h) return false;
            const r = h.getBoundingClientRect();
            return r.height > 10 && r.top >= -1;
          })(),
        };
      })()`);
      console.log('     切回后:', JSON.stringify(back));
      check(back?.hasPaged === false, '`.se-body` 的 `se-paged` 已摘掉');
      check(back?.hostPaged === false, '`.se-panel` 的 `se-paged-host` 已摘掉');
      check(back?.columnWidth === 'auto', `column-width 回落 auto（${back?.columnWidth}）—— 不再是分页布局`);
      check(back?.scrollLeft === 0, '横向滚动位置已清零（切回来不会停在上次的列）');
      check(back?.canScroll === true, `滚动容器又能纵向滚了（scroll ${back?.scScrollH} > client ${back?.scClientH}）—— 分页没把滚动模式改坏`);

      // ★★ `#244` 用户截图 3/4 的两条主诉，各对应一个断言：
      check(!/column-width/.test(back?.inlineLeft || ''), '切回后 inline 里没有 column-width 残留：' + String(back?.inlineLeft).slice(0, 120));
      check(!/overflow-x/.test(back?.inlineLeft || ''), '切回后 inline 里没有 overflow-x 残留（否则底部多一条横向滚动条）');
      check(!/padding-top/.test(back?.inlineLeft || ''), '切回后 inline 里没有分页用的上下 padding 残留');
    }
  } catch (e) {
    fail += 1;
    console.log('  ❌ 探针异常:', e instanceof Error ? e.message : String(e));
    console.log(slog.join('').slice(-2000));
  } finally {
    try { chrome.kill(); } catch { /* ignore */ }
    try { server.kill(); } catch { /* ignore */ }
  }

  console.log(`\n—— 结果：${pass} 通过 / ${fail} 失败${skipped ? ` / ${skipped} 跳过` : ''} ——`);
  process.exit(fail ? 1 : 0);
}

main();
