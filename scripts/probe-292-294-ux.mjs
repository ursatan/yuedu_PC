/**
 * `#292`/`#293`/`#294` 三合一验收探针（用户 2026-10-05 晚四条 Add + 两个 Ask）。
 *
 * ## 断言清单
 * A. **搜索浮层封面填充**（`#292`）：结果卡默认封面**满铺**（`background-size: cover`），
 *    不是「只露图片左上角一小块」。根因 = `.poster` 写了 `background` **简写**，
 *    把 `CoverImage` 里 `.cv-gen { background-size: cover }` 重置成 `auto`（原始尺寸绘制）。
 *    探针直接读 computed `background-size` / `background-position` —— 这是**缺陷类别**本身，
 *    与「有没有配默认封面底图」无关（没配底图时走渐变，同样能看到值被重置）。
 *    防空转：同一张卡上同时断言「比例仍是 3:4」—— 证明这张卡确实是浮层的封面卡，
 *    而不是别的什么元素（如果选择器匹配到别的东西，比例断言会先炸）。
 * B. **搜索可中止 / 会话隔离**（`#292`，回答用户 Ask：关掉浮层后未完成的搜索 kill 了么）：
 *    B1 发起搜索后立刻关闭浮层 ⇒ 客户端**发了 abort**（fetch 桩监听 signal 计数），
 *       服务端同一信号会中止「尚未开始」的源（facade worker 循环 `signal.aborted` 检查）；
 *    B2 关闭后重开 ⇒ 结果为空 + 空态提示在（上一发的迟到事件**没有**污染新会话）；
 *    B3 连发两次（AAA 慢 → BBB）⇒ 只有 BBB 的结果留在界面上，且 AAA 那一发被 abort
 *       （防空转：桩记录里两个关键词都到过服务端，证明这是「后者取代前者」，
 *        而不是「前一次压根没发出去」）。★ 顺带钉一条 `#295` 回归护栏：
 *       **搜索中搜索按钮必须仍可点**（曾经是 `:disabled="loading"` ⇒ 慢源挂住时
 *        用户既等不到结果、又没有中止手段，症状与 `#292` 修掉的「按钮永久禁掉」无法区分）。
 * C. **搜索能力门控**（`#293`）：
 *    C1 源管理行内常驻按钮 = 编辑 / 置顶 / ⋯ 共 3 个（🔍 已收进 ⋯）；
 *    C2 能搜的源（demo）⋯ 菜单里有「🔍 搜索…」，点它打开浮层；
 *    C3 无搜索规则的源（legado 且 `hasSearch=false`）：搜索列滑块带 `off`（不可点），
 *       点它**服务端状态不变**，且 ⋯ 菜单里**没有**搜索项；
 *    C4 防空转：demo 源（`hasSearch=true`）的搜索滑块点了**真的会翻**（不是滑块整体坏了）；
 *    C5 发现页右栏「⌕ 搜索」只在当前源能搜时出现（切成不能搜的源 ⇒ 按钮消失）。
 * D. **详情页目录定位**（`#294`）：书架里的书读几章后走「详情」路径（不打开正文）
 *    ⇒ 目录里**上次读到的那一章**处于选中态（`.is-cur`），且在列表可视区内。
 *    防空转：同时断言 `chapterIdx === -1`（详情模式确实没打开正文）—— 证明选中不是
 *    从 `chapterIdx` 来的，只能来自新加的 `lastReadIdx`；再加一条**活性**断言：
 *    静念把 `lastReadIdx` 改成 28 ⇒ 高亮必须跟着跳到第 29 章、还原必须跳回第 26 章。
 *    ⚠️ 这条活性断言不是多余的：`#294` 第一版把模板表达式搬进 `<script setup>` 时漏了
 *    `.value`（模板自动解包 ref，脚本不会）⇒ `isAudio` 恒真 ⇒ 一章都不高亮；而
 *    「`lastReadIdx` 数字对不对」那条断言当时是**全绿**的 —— 只验数字会放过这个哑弹。
 *
 * 纪律：临时实例 + 独立数据目录（不碰 3000）；模板字符串内注释不能有反引号，
 *      测试桩里的换行要写 `\\n`（外层是模板字符串，单写 `\n` 会被提前吃掉）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeTmp } from './_probe-env.mjs';

const PORT = Number(process.env.SMOKE_PORT ?? 3541);
const APP = 'http://127.0.0.1:' + PORT;
const CDP = Number(process.env.SMOKE_CDP ?? 9455);
const REPO = path.resolve('.');
/**
 * ★ **临时数据目录一律走系统临时目录，不放仓库 `tmp/`**（本机实测，2026-10-06）。
 *
 * 症状与证据：数据目录在 `F:\yuedu_PC\tmp\` 下时，服务端**永久卡死**在
 * `packages/core/src/user-store/sqlite.ts` 的 `migrate()` 第一句
 * `db.prepare('PRAGMA user_version').get()`（用 V8 inspector `Debugger.pause` 抓到栈；
 * 事件循环被同步阻塞 ⇒ 连 `app.listen` 都不返回、日志停在「已加载源」那一行）。
 * 同一个 bundle、同样的参数，把数据目录换到 `%TEMP%` 后 **3 秒内就 listening**。
 * ⇒ 28 个老探针都栽在这个坑上（回归时全报「实例没起来」而日志无错），
 *   现已统一改走 `_probe-env.mjs` 的 `probeTmp()`（原因详注在该文件里，这里不再重复）。
 * 需要保留现场时设 `PROBE_TMP_ROOT` 覆盖。
 */
const TMP = probeTmp('probe-292');
let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms = 12000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    let v = null;
    try { v = await fn(); } catch { v = null; }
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
async function nav(hash, ms = 3000) {
  await evalJs('location.hash = ' + JSON.stringify(hash) + '; true');
  await sleep(ms);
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

/**
 * fetch 桩：拦 `/api/aggregate/search`，**延迟 1.2s** 再回合成 SSE（便于测「未完成就关闭」）。
 * · `window.__sg.keywords` 记录到过服务端的关键词（顺序）
 * · `window.__sg.aborts` 记录 signal 被 abort 的次数
 * · 每本书的标题带关键词前缀 ⇒ 断言「界面上剩的是哪一发的结果」
 * ⚠️ 换行在**外层模板字符串**里必须是 `\\n`（写 `\n` 会被 JS 提前转义成真换行，桩就废了）。
 */
const STUB_FETCH = `(function () {
  window.__sg = { keywords: [], reqs: [], aborts: 0 };
  const real = window.fetch.bind(window);
  window.fetch = function (url, opts) {
    if (!String(url).includes('/api/aggregate/search')) return real(url, opts);
    const body = JSON.parse((opts && opts.body) || '{}');
    const kw = String(body.keyword || '');
    window.__sg.keywords.push(kw);
    // 记页码：不足一屏自动续载（loadNext）会用**同一个关键词**再打第 2 页，
    // 断言「用户点了几次搜索」时必须只数第 1 页的请求（否则 ["AAA","BBB","BBB"]）。
    window.__sg.reqs.push({ kw: kw, page: Number(body.page) || 1 });
    const titles = [0, 1, 2, 3, 4, 5].map(function (i) { return kw + '·作品' + (i + 1); });
    const events = [
      { type: 'items', sourceId: 'demo', items: titles.map(function (t, i) {
        return { kind: 'book', title: t, cover: '', payload: { bookUrl: '/' + kw + '/' + i, author: '作者' + (i + 1), lastChapter: '第' + (i + 1) + '章' } };
      }) },
      { type: 'done', sourceId: 'demo', ok: true },
      { type: 'scan', scanned: ['demo'], ok: ['demo'], failed: {} },
    ];
    const sse = events.map(function (e) { return 'data: ' + JSON.stringify(e); }).join('\\n\\n') + '\\n\\n';
    return new Promise(function (resolve, reject) {
      const t = setTimeout(function () { resolve(new Response(sse, { headers: { 'content-type': 'text/event-stream' } })); }, 1200);
      if (opts && opts.signal) {
        opts.signal.addEventListener('abort', function () {
          clearTimeout(t);
          window.__sg.aborts += 1;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }
    });
  };
  return 'stubbed';
})()`;

/** 在源管理里点某行的 ⋯，再点菜单里含 `text` 的那一项（返回点击结果字符串） */
async function openOpsItem(srcId, text) {
  return await evalJs(`(() => {
    const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\\n').pop() === ${JSON.stringify(srcId)});
    if (!row) return 'no-row';
    const dots = row.querySelector('td.src-ops button[title="更多操作"]');
    if (!dots) return 'no-dots';
    dots.click();
    return 'opened';
  })()`).then(async (r) => {
    if (r !== 'opened') return r;
    await sleep(200);
    return await evalJs(`(() => {
      const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\\n').pop() === ${JSON.stringify(srcId)});
      const menu = row && row.querySelector('.src-ops-menu');
      if (!menu) return 'no-menu';
      const items = [...menu.querySelectorAll('.src-ops-mi')];
      const hit = items.find((x) => (x.textContent || '').includes(${JSON.stringify(text)}));
      if (!hit) return 'no-item:' + items.map((x) => (x.textContent || '').trim()).join('|');
      hit.click();
      return 'ok';
    })()`);
  });
}

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  const BOOK_DIR = path.join(TMP, 'book-482');
  fs.mkdirSync(BOOK_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'data/sources/book-482'), BOOK_DIR, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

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
    '--remote-debugging-port=' + CDP, '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  try {
    let up = false;
    for (let i = 0; i < 300; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来：\n' + fs.readFileSync(path.join(TMP, 'server.txt'), 'utf8').slice(-1200));
    check(true, '临时实例已启动（端口 ' + PORT + '，不碰 3000）');

    let wsUrl = '';
    for (let i = 0; i < 80; i += 1) {
      try { wsUrl = (await (await fetch('http://127.0.0.1:' + CDP + '/json/version', { signal: AbortSignal.timeout(800) })).json()).webSocketDebuggerUrl; if (wsUrl) break; } catch {}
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
    const attached = await send('Target.attachToTarget', {
      targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true,
    });
    SID = attached.sessionId;
    await send('Page.enable', {}, SID);
    await send('Runtime.enable', {}, SID);
    await send('Page.navigate', { url: APP + '/#/' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');
    await sleep(1200);

    // 服务端 hasSearch 字段（`#293`）——先确认接口真的带了
    const srcs = await (await fetch(APP + '/api/sources')).json();
    const all = srcs.sources ?? [];
    check(all.length > 0 && all.every((s) => typeof s.hasSearch === 'boolean'),
      '★ `/api/sources` 每条源都带布尔 `hasSearch`（共 ' + all.length + ' 条）');
    // ★ 真实语料（479 条 legado）**全都有** searchUrl ⇒ 「无搜索规则的源」必须自己造一个
    //   （成卡时记录：语料里 hasSearch=false 的有 N 条 —— 这条断言本身就是那个事实的证据）
    const natNoSearch = all.filter((s) => s.kind === 'legado' && s.hasSearch === false);
    /**
     * ⚠️ 注入的桩**必须带一个规则对象**（这里给 `ruleBookInfo`）：
     * 引擎 `detectBookSource`（`engine-legado/src/model/book-source.ts:116`）判据是
     * `bookSourceUrl` 是字符串 **且** `searchUrl`/`ruleSearch`/`ruleBookInfo`/`ruleToc` 里
     * 至少有一个是 object；只写 name+url 的桩会被判「不是 Legado 书源」⇒
     * `compile` 报 `RULE_PARSE@validate` ⇒ 导入 `failed:1, inserted:0`
     *（本探针第一版就是这么挂的，用 `scripts/_diag-import.mjs` 打到 `import-preview` 才看清）。
     * 给 `ruleBookInfo` 而**不给** `searchUrl`/`ruleSearch` ⇒ 编译通过且 `hasSearch=false`，
     * 正是我们要的「合法的、不具备搜索能力的源」。
     */
    const impRes = await (await fetch(APP + '/api/sources/import', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: JSON.stringify({
          bookSourceName: '探针无搜索源', bookSourceUrl: 'https://probe-nosearch.local/',
          bookSourceGroup: '探针', ruleBookInfo: { name: 'h1', tocUrl: 'a' },
        }),
        format: 'auto',
      }),
    })).json();
    const srcs2 = (await (await fetch(APP + '/api/sources')).json()).sources ?? [];
    const noSearch = srcs2.filter((s) => s.kind === 'legado' && s.hasSearch === false);
    check(noSearch.length > 0 && noSearch.length === natNoSearch.length + 1,
      '★ 无搜索规则的源被判为 `hasSearch=false`（语料自带 ' + natNoSearch.length + ' 条 + 探针注入 1 条；导入 ' +
        JSON.stringify(impRes.inserted ?? impRes) + '）');
    /**
     * ⚠️ 导入只改了**服务端**；前端源 store 是应用启动时 `loadMeta()` 拉的那一份（已缓存）。
     * 不刷新的话界面与 store 里都没有这条新源 ⇒ C3/C4（滑块门控）与 C5（发现页按钮）
     * 会因为「找不到无搜索能力的源」而整段假失败。故这里强制重取一次。
     */
    await evalJs(`(async () => {
      const st = window.__pinia._s.get('sources');
      await st.loadMeta(true);
      return st.sources.filter((s) => s.hasSearch === false).length;
    })()`);

    // 装 fetch 桩
    await evalJs(STUB_FETCH);

    /* ================= A. 搜索浮层封面填充（#292） ================= */
    console.log('\n【A 搜索浮层封面填充（#292）】');
    await nav('#/source-mgr', 3000);
    const a0 = await openOpsItem('demo', '搜索');
    check(a0 === 'ok', '源管理 ⋯ 菜单里点「🔍 搜索…」⇒ 打开浮层（' + a0 + '）');
    await sleep(500);
    await evalJs(`(() => {
      const el = document.querySelector('.mask .ss-bar .kw');
      if (!el) return 'no-kw';
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, '封面');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })()`);
    await evalJs(`(() => { const b = document.querySelector('.mask .ss-bar .btn.primary'); if (b) b.click(); return 'ok'; })()`);
    const a1 = await waitFor(() => evalJs(`(() => {
      if (!document.querySelectorAll('.mask .pcard').length) return null;
      const el = document.querySelector('.mask .pcard .poster');
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        cls: el.className,
        size: cs.backgroundSize, pos: cs.backgroundPosition,
        w: Math.round(r.width), h: Math.round(r.height),
        cards: document.querySelectorAll('.mask .pcard').length,
      };
    })()`), 12000);
    check(!!a1 && a1.cards >= 6, '浮层出结果卡（' + (a1 && a1.cards) + ' 张）');
    check(!!a1 && a1.size === 'cover',
      '★ 默认封面**满铺**：computed background-size = cover（实际 ' + JSON.stringify(a1 && a1.size) + '）');
    check(!!a1 && /50%|center/.test(String(a1.pos)) && !/^0%/.test(String(a1.pos)),
      '★ 底图居中而不是锚在左上角（background-position = ' + JSON.stringify(a1 && a1.pos) + '）');
    check(!!a1 && a1.w > 0 && Math.abs(a1.h / a1.w - 4 / 3) < 0.25,
      '防空转：这张卡确实是浮层的 3:4 封面卡（实测 ' + (a1 && a1.w) + '×' + (a1 && a1.h) + '）');

    /* ================= B. 可中止 / 会话隔离（#292） ================= */
    console.log('\n【B 搜索可中止 / 会话隔离（#292）】');
    const b1 = await evalJs(`(async () => {
      // 关掉当前浮层，重开（走源管理 ⋯）
      const closeBtn = [...document.querySelectorAll('.mask .dlg-head button')].find((x) => (x.textContent || '').includes('✕'));
      if (closeBtn) closeBtn.click();
      await new Promise((r) => setTimeout(r, 300));
      return window.__sg.aborts;
    })()`);
    await sleep(300);
    const b1b = await openOpsItem('demo', '搜索');
    check(b1b === 'ok', '重开浮层（' + b1b + '）');
    await sleep(400);
    await evalJs(`(() => {
      const el = document.querySelector('.mask .ss-bar .kw');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, '慢搜');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.mask .ss-bar .btn.primary').click();
      return 'ok';
    })()`);
    await sleep(250);
    const b2 = await evalJs(`(async () => {
      const closeBtn = [...document.querySelectorAll('.mask .dlg-head button')].find((x) => (x.textContent || '').includes('✕'));
      if (closeBtn) closeBtn.click();
      await new Promise((r) => setTimeout(r, 200));
      return window.__sg.aborts;
    })()`);
    check(b2 > b1, '★ 搜索未完成就关闭 ⇒ 客户端发出 abort（计数 ' + b1 + ' → ' + b2 + '）');
    // 重开：等超过桩的 1.2s 延迟，确认「上一发的迟到结果」没被写进新会话
    await sleep(400);
    const b3 = await openOpsItem('demo', '搜索');
    check(b3 === 'ok', '再次重开浮层（' + b3 + '）');
    await sleep(1800);
    const b4 = await evalJs(`(() => ({
      cards: document.querySelectorAll('.mask .pcard').length,
      idle: [...document.querySelectorAll('.mask .dlg-body .hint')].map((h) => h.textContent.trim()).join('|'),
    }))()`);
    check(b4.cards === 0, '★ 新会话干净：上一次未完成的搜索没把结果漏进来（卡片数 ' + b4.cards + '）');
    check(/输入关键词开始搜索/.test(b4.idle || ''), '★ 打开绝不自动搜（空态提示在：' + JSON.stringify(b4.idle) + '）');
    // B3 串台：AAA（慢）→ 300ms 后改 BBB ⇒ 只有 BBB 留在界面
    const b5 = await evalJs(`(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      const el = document.querySelector('.mask .ss-bar .kw');
      setter.call(el, 'AAA');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.mask .ss-bar .btn.primary').click();
      await new Promise((r) => setTimeout(r, 300));
      const busyBtn = document.querySelector('.mask .ss-bar .btn.primary');
      const busy = { disabled: busyBtn.disabled, label: (busyBtn.textContent || '').trim() };
      setter.call(el, 'BBB');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.mask .ss-bar .btn.primary').click();
      await new Promise((r) => setTimeout(r, 2200));
      return {
        // ⚠️ 只数**第 1 页**的请求：loadNext（不足一屏自动续载）会用同一个关键词
        //   再打一次 /api/aggregate/search（第 2 页），桩也会记进去 —— 数全部的话
        //   拿到的是 ["AAA","BBB","BBB"]，「用户点了几次搜索」就判错了。
        //   ★ 本行以上**绝不能出现反引号**：外层是模板字符串，反引号会把它提前终止（本文件已踩 3 次）。
        keywords: window.__sg.reqs.filter(function (r) { return r.page === 1; }).slice(-2).map(function (r) { return r.kw; }),
        allReqs: window.__sg.reqs,
        aborts: window.__sg.aborts,
        busy,
        titles: [...document.querySelectorAll('.mask .pc-title')].map((x) => (x.textContent || '').trim()),
      };
    })()`);
    // ★ 这条本身就是 `#295` 的回归护栏：搜索中按钮**必须仍可点**。
    //   若退回 `:disabled="loading"`，第二次 `.click()` 打在 disabled 按钮上无效，
    //   下面两条断言会一起失败（第一次改的就是这里）。
    check(!!b5 && b5.busy && b5.busy.disabled === false,
      '★ 搜索中搜索按钮仍可点（disabled=' + (b5 && b5.busy && b5.busy.disabled) +
        '，label=' + JSON.stringify(b5 && b5.busy && b5.busy.label) + '）—— 慢源挂住时用户有中止手段');
    check(!!b5 && b5.keywords.length === 2 && b5.keywords[0] === 'AAA' && b5.keywords[1] === 'BBB',
      '防空转：两次搜索都真的发出去了（' + JSON.stringify(b5 && b5.keywords) + '）');
    check(!!b5 && b5.titles.length > 0 && b5.titles.every((t) => t.startsWith('BBB')),
      '★ 后发取代先发：界面上只有后一次（BBB）的结果（' + JSON.stringify((b5 && b5.titles) || []).slice(0, 90) + '）');
    const b6 = await evalJs(`(async () => {
      const closeBtn = [...document.querySelectorAll('.mask .dlg-head button')].find((x) => (x.textContent || '').includes('✕'));
      if (closeBtn) closeBtn.click();
      await new Promise((r) => setTimeout(r, 300));
      return 'ok';
    })()`);
    check(b6 === 'ok', '关闭浮层');

    /* ================= C. 搜索能力门控（#293） ================= */
    console.log('\n【C 搜索能力门控（#293）】');
    const c1 = await evalJs(`(() => {
      const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\\n').pop() === 'demo');
      if (!row) return null;
      const btns = [...row.querySelectorAll('td.src-ops > button')];
      return { n: btns.length, titles: btns.map((b) => b.title || (b.textContent || '').trim()) };
    })()`);
    check(!!c1 && c1.n === 3, '★ 行内常驻按钮 = 编辑 / 置顶 / ⋯ 共 3 个（' + JSON.stringify(c1 && c1.titles) + '）');
    const c2 = await evalJs(`(() => {
      const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\\n').pop() === 'demo');
      row.querySelector('td.src-ops button[title="更多操作"]').click();
      return 'ok';
    })()`);
    await sleep(200);
    const c2b = await evalJs(`(() => {
      const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\\n').pop() === 'demo');
      const items = [...(row.querySelector('.src-ops-menu') || { querySelectorAll: () => [] }).querySelectorAll('.src-ops-mi')].map((x) => (x.textContent || '').trim());
      return items;
    })()`);
    check(c2 === 'ok' && c2b.some((t) => t.includes('搜索')), '★ 能搜的源（demo）⋯ 菜单里有「🔍 搜索…」（' + JSON.stringify(c2b) + '）');
    await evalJs(`(() => { const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\\n').pop() === 'demo'); row.querySelector('td.src-ops button[title="更多操作"]').click(); return 'ok'; })()`);
    await sleep(150);

    // ⚠️ 注入失败时不能直接 `noSearch[0].id`（undefined.id 会把整个探针炸在这儿，
    //    D 段一条都跑不到）—— 如实报 FAIL 并跳过 C3/C4，让后面的段落继续。
    const noId = noSearch[0] ? noSearch[0].id : '';
    if (!noId) {
      check(false, '前置：拿不到「无搜索规则」的源 id ⇒ C3/C4（滑块门控 / ⋯ 无搜索项）跳过，见上方注入断言');
    } else {
      const c3 = await evalJs(`(() => {
        const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\\n').pop() === ${JSON.stringify(noId)});
        if (!row) return 'no-row';
        const sw = row.children[5].querySelector('.switch');
        if (!sw) return 'no-switch';
        const before = sw.className;
        sw.click();
        return { cls: before, off: sw.className.includes('off') };
      })()`);
      check(!!c3 && typeof c3 === 'object' && c3.off === true,
        '★ 无搜索规则的源「搜索」滑块是禁用态（class=' + JSON.stringify(c3 && c3.cls) + '）');
      await sleep(600);
      const c3b = await (await fetch(APP + '/api/sources')).json();
      const st3 = (c3b.sources ?? []).find((s) => s.id === noId);
      check(!!st3 && st3.state.searchEnabled !== false,
        '★ 点它不会改服务端状态（searchEnabled 仍是 ' + (st3 && st3.state.searchEnabled) + '，滑块点了等于没点）');
      const c4 = await openOpsItem(noId, '搜索');
      check(typeof c4 === 'string' && c4.startsWith('no-item'),
        '★ 无搜索规则的源 ⋯ 菜单里没有搜索项（' + c4 + '）');
      await evalJs(`(() => { const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\\n').pop() === ${JSON.stringify(noId)}); if (row) row.querySelector('td.src-ops button[title="更多操作"]').click(); return 'ok'; })()`);
      await sleep(150);
    }
    // C4 防空转：demo 的搜索滑块点了**真的会翻**
    const c5 = await evalJs(`(async () => {
      const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\\n').pop() === 'demo');
      const sw = row.children[5].querySelector('.switch');
      const before = sw.className.includes('on');
      sw.click();
      await new Promise((r) => setTimeout(r, 700));
      const row2 = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\\n').pop() === 'demo');
      const after = row2.children[5].querySelector('.switch').className.includes('on');
      row2.children[5].querySelector('.switch').click(); // 还原
      await new Promise((r) => setTimeout(r, 700));
      return { before, after };
    })()`);
    check(!!c5 && c5.before !== c5.after,
      '★ 防空转：能搜的源（demo）滑块真的会翻（' + JSON.stringify(c5) + '）—— 证明上面的「点了不变」是门控而不是滑块坏了');

    // C5 发现页按钮门控
    await nav('#/discovery/books', 3500);
    const c6 = await evalJs(`(async () => {
      const disc = window.__pinia._s.get('discover');
      const stx = window.__pinia._s.get('sources');
      const legado = stx.sources.filter((s) => s.kind === 'legado');
      const can = legado.find((s) => s.hasSearch !== false);
      const cant = legado.find((s) => s.hasSearch === false);
      const probe = async (id) => {
        disc.buckets['legado'].sourceId = id;
        await new Promise((r) => setTimeout(r, 400));
        const head = document.querySelector('.right-head');
        return !!(head && [...head.querySelectorAll('button')].some((x) => (x.textContent || '').includes('搜索')));
      };
      const withCan = can ? await probe(can.id) : null;
      const withCant = cant ? await probe(cant.id) : null;
      return { canId: can && can.id, cantId: cant && cant.id, withCan, withCant };
    })()`);
    check(!!c6 && c6.withCan === true,
      '★ 发现页：能搜的源选中时「⌕ 搜索」按钮在（源 ' + (c6 && c6.canId) + '）');
    check(!!c6 && c6.withCant === false,
      '★ 发现页：不能搜的源选中时按钮消失（源 ' + (c6 && c6.cantId) + '）');

    /* ================= D. 详情页目录定位（#294） ================= */
    console.log('\n【D 详情页目录定位（#294）】');
    const d1 = await evalJs(`(async () => {
      const r = window.__pinia._s.get('reader');
      const list = await (await fetch('/api/sources?kind=demo')).json();
      const srcId = list.sources && list.sources[0] && list.sources[0].id;
      const resp = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sourceId: srcId, action: 'search', keyword: 'x' }) });
      const hit = ((await resp.json()).items || [])[0];
      if (!hit) return { err: 'no-hit' };
      // ① 详情 → 加书架
      r.openDetail(srcId, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
      for (let i = 0; i < 80; i += 1) {
        if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break;
        await new Promise((x) => setTimeout(x, 250));
      }
      const toc = (r.detail && r.detail.chapters) || [];
      if (toc.length < 10) return { err: 'toc-too-short', n: toc.length };
      if (!r.inCurrentShelf) r.addToShelf();
      await new Promise((x) => setTimeout(x, 500));
      // ② 读第 26 章（下标 25）⇒ 产生进度
      const target = 25;
      await r.openChapter(toc[target]);
      for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise((x) => setTimeout(x, 250));
      const readIdx = r.chapterIdx;
      // ③ 关闭，改走「详情」路径（read:false）
      const key = r.currentKey;
      r.close();
      await new Promise((x) => setTimeout(x, 400));
      const b = r.shelf.find((x) => x.key === key);
      if (!b) return { err: 'no-shelf-book' };
      await r.openShelfBook(b, { read: false });
      for (let i = 0; i < 80 && r.detailLoading; i += 1) await new Promise((x) => setTimeout(x, 250));
      await new Promise((x) => setTimeout(x, 500));
      const cur = document.querySelector('.rd-toc .rd-ch.is-cur');
      const tocEl = document.querySelector('.rd-toc');
      const cr = cur && cur.getBoundingClientRect();
      const lr = tocEl && tocEl.getBoundingClientRect();
      const allCh = [...document.querySelectorAll('.rd-toc .rd-ch')];
      /**
       * ★ 防空转（这条是本轮吃过的亏换来的）：把进度章改成 28 再还原，看高亮跟不跟着动。
       *
       * 为什么必须有：#294 第一版把模板表达式搬进 script setup 的函数时漏了 .value
       * （模板会自动解包 ref，脚本里不会）⇒ isAudio 这个 ComputedRef **恒为真** ⇒
       * 所有章节都落进音频分支 ⇒ 一章都不高亮。当时「上次读到哪章」这个数字是对的
       * （lastReadIdx=25），只断言数字会**全绿通过**，而界面上一个选中态都没有 ——
       * 静默改值能跟着动，才证明这条绑定真的活着。
       * ★ 本段注释里不能出现反引号：外层就是模板字符串（本文件已因此炸过 3 次）。
       */
      const r2 = window.__pinia._s.get('reader');
      const before = (allCh[25] && allCh[25].className) || null;
      r2.lastReadIdx = 28;
      await new Promise((x) => setTimeout(x, 350));
      const at28 = [...document.querySelectorAll('.rd-ch.is-cur')].map((x) => (x.textContent || '').trim());
      r2.lastReadIdx = 25;
      await new Promise((x) => setTimeout(x, 350));
      const back = [...document.querySelectorAll('.rd-ch.is-cur')].map((x) => (x.textContent || '').trim());
      return {
        readIdx, lastReadIdx: r.lastReadIdx, chapterIdx: r.chapterIdx, hasChapter: !!r.chapter,
        targetTitle: (toc[target] && toc[target].title) || '',
        curText: cur ? (cur.textContent || '').trim() : null,
        inside: !!(cr && lr && cr.top >= lr.top - 1 && cr.bottom <= lr.bottom + 1),
        tocH: lr ? Math.round(lr.height) : 0, tocScrollH: tocEl ? tocEl.scrollHeight : 0,
        live: { before, at28, back },
      };
    })()`);
    check(!!d1 && d1.readIdx === 25, '前置：读过第 26 章（chapterIdx=' + (d1 && d1.readIdx) + '）');
    check(!!d1 && d1.hasChapter === false && d1.chapterIdx === -1,
      '★ 防空转：详情模式确实**没打开正文**（chapter=' + (d1 && d1.hasChapter) + '，chapterIdx=' + (d1 && d1.chapterIdx) + '）');
    check(!!d1 && d1.lastReadIdx === 25,
      '★ 详情模式算出「上次读到第几章」（lastReadIdx=' + (d1 && d1.lastReadIdx) + '）');
    check(!!d1 && !!d1.curText, '★ 目录里那一章处于选中态（.is-cur = ' + JSON.stringify(d1 && d1.curText) + '）');
    check(!!d1 && d1.curText === d1.targetTitle,
      '★ 选中的正是上次读的那一章（期望 ' + JSON.stringify(d1 && d1.targetTitle) + '）');
    check(!!d1 && d1.inside === true, '★ 选中项在列表可视区内（列表可见高 ' + (d1 && d1.tocH) + 'px）');
    // ★ 防空转：静念改值 ⇒ 高亮跟着动（证明这条绑定是活的，而不是恰好有一个静态类）
    check(!!d1 && d1.live && d1.live.at28.length === 1 && /第29章/.test(d1.live.at28[0] || '') &&
        d1.live.back.length === 1 && /第26章/.test(d1.live.back[0] || ''),
      '★ 防空转：改 lastReadIdx=28 ⇒ 高亮跳到「第29章」，还原 ⇒ 回到「第26章」（' +
        JSON.stringify((d1 && d1.live) || null) + '）—— 证明高亮真的由 lastReadIdx 驱动');
    // D2：把列表压矮制造「必须滚动」的受控条件，重开详情 ⇒ 列表确实滚动了
    const d2 = await evalJs(`(async () => {
      const style = document.createElement('style');
      style.id = 'probe-toc-shrink';
      style.textContent = '.rd-toc { max-height: 110px !important; }';
      document.head.appendChild(style);
      const r = window.__pinia._s.get('reader');
      const key = r.currentKey;
      const b = r.shelf.find((x) => x.key === key);
      r.close();
      await new Promise((x) => setTimeout(x, 300));
      await r.openShelfBook(b, { read: false });
      for (let i = 0; i < 80 && r.detailLoading; i += 1) await new Promise((x) => setTimeout(x, 250));
      await new Promise((x) => setTimeout(x, 600));
      const tocEl = document.querySelector('.rd-toc');
      const cur = tocEl && tocEl.querySelector('.rd-ch.is-cur');
      const cr = cur && cur.getBoundingClientRect();
      const lr = tocEl && tocEl.getBoundingClientRect();
      const out = {
        scrollTop: tocEl ? Math.round(tocEl.scrollTop) : -1,
        tocH: lr ? Math.round(lr.height) : 0, scrollH: tocEl ? tocEl.scrollHeight : 0,
        inside: !!(cr && lr && cr.top >= lr.top - 1 && cr.bottom <= lr.bottom + 1),
      };
      style.remove();
      return out;
    })()`);
    check(!!d2 && d2.scrollH > d2.tocH, '防空转：受控条件下目录确实溢出（内容高 ' + (d2 && d2.scrollH) + ' > 可见高 ' + (d2 && d2.tocH) + '）');
    check(!!d2 && d2.scrollTop > 0, '★ 目录自动滚到该章（scrollTop=' + (d2 && d2.scrollTop) + '）');
    check(!!d2 && d2.inside === true, '★ 滚动后选中项确实落在可视区内');

    console.log('\n===== 结果：' + pass + ' 过 / ' + fail + ' 败 =====');
    process.exitCode = fail ? 1 : 0;
  } finally {
    try { server.kill(); } catch {}
    try { chrome.kill(); } catch {}
  }
}

main().catch((e) => { console.error('探针异常：', e); process.exit(2); });
