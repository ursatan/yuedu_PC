/**
 * `#259` **真浏览器端到端探针**：`\b`/`\B` 折算在**打包产物**里真的生效。
 *
 * ## 为什么单测不够，还要这一层
 * 单测跑的是 `apps/web/src` 的源码；用户实际加载的是 `apps/web/dist` 的打包产物。
 * 折算是在 `compileAndroidRegex` 里做的，而它被 `replace-rules.ts` → store → 阅读器
 * 一层层调用 —— 任何一层出问题（比如打包时把 `\p{...}` 掉了、或 u 标志丢了），
 * 单测都不会红。这一层量的是「用户在真实界面上看到的正文」。
 *
 * ## ★★ 判据用**对偶**（这是本探针的核心设计）
 * 同一条 demo 正文里，`，` 后面紧跟的是汉字。两种语义的结果**完全相反**：
 *
 * | 规则        | ICU（= Android/Legado，本仓目标） | JS 原生 ASCII |
 * |-------------|-----------------------------------|---------------|
 * | `，\b` → `｜` | 逗号非词 + 汉字是词 ⇒ 是边界 ⇒ **命中** | 汉字非词 ⇒ 不是边界 ⇒ 不命中 |
 * | `，\B` → `％` | 同上 ⇒ 是边界 ⇒ `\B` 不成立 ⇒ **不命中** | 不是边界 ⇒ `\B` 成立 ⇒ 命中 |
 *
 * ⇒ **「A 命中」且「B 不命中」同时成立**，就只有 Unicode 一种解释。
 *   任一条单独看都可能是巧合（比如「A 命中」也可能是别的原因让它匹配上了）。
 *
 * 再加一条**管线活性对照**（`演示正文段落` → `<<活>>`）：它证明「净化管线此刻是开着的」，
 * 否则 A/B 两条的「没出现」会被误读成「折算生效」（其实就是管线压根没跑）。
 *
 * 跑法：node scripts/probe-259-word-boundary.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3571);
const APP = `http://127.0.0.1:${PORT}`;
const CDP = Number(process.env.SMOKE_CDP ?? 9481);
const REPO = path.resolve('.');
// 数据目录默认放系统临时目录：本机在仓库 tmp/ 下新建 SQLite 库会卡死在 migrate（见 _probe-env.mjs）
import { probeTmp } from './_probe-env.mjs';
const TMP = probeTmp('probe-259');
let pass = 0;
let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass += 1; console.log('  ✅', msg); } else { fail += 1; console.log('  ❌', msg); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws; let msgId = 0; let SID;
const pending = new Map();
function send(method, params = {}, sessionId) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evaluate(expression, sessionId = SID) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
async function waitFor(expr, ms = 30000, step = 400) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 页面切换中 */ }
    await sleep(step);
  }
  return false;
}

/* ---------------- 三条规则（名字带 `#259`，方便在留痕里点名） ----------------
 * ⚠️ **两条对偶规则必须落在不同的标点上**（`，` 与 `。`）。
 *   最初写成 `，\b` / `，\B`：规则是按顺序执行的，前一条先把那个 `，` 换成了 `｜`，
 *   后一条就**再也找不到那个位置**了 ⇒ 它的「不命中」就有了**替代解释**
 *   （可能是被前一条改掉了，而不是 `\B` 判定为假）—— 那样对偶就白设计了。
 */
/** ★ 对偶 A：ICU 下命中（ASCII 下不命中） */
const R_B = { name: '#259 探针·词边界', patch: '，\\b', repl: '｜' };
/** ★ 对偶 B（落在句号上）：ICU 下**不**命中（ASCII 下命中） */
const R_NB = { name: '#259 探针·非词边界', patch: '。\\B', repl: '％' };
/** 管线活性对照（不涉及词边界） */
const R_PLAIN = { name: '#259 探针·纯文本对照', patch: '演示正文段落', repl: '<<活>>' };
const ALL = [R_B, R_NB, R_PLAIN];

const OPEN_DEMO_BOOK = `(async () => {
  try {
    const r = window.__pinia._s.get('reader');
    const list = await (await fetch('/api/sources?kind=demo')).json();
    const srcId = list.sources && list.sources[0] && list.sources[0].id;
    const resp = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceId: srcId, action: 'search', keyword: 'x' }) });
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
    await new Promise(x => setTimeout(x, 400));
    await r.openChapter(toc[Math.min(1, toc.length - 1)]);
    for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
    return { hasChapter: !!r.chapter, paras: document.querySelectorAll('.rd-content p[data-p]').length };
  } catch (e) { return { err: String((e && e.message) || e) }; }
})()`;

/**
 * 正文（store 层 + DOM 层各读一份 —— 语义断言看 store，用户可见性看 DOM）。
 *
 * ★★ **必须按「替换点后面跟的是什么」拆开数**，不能只看「有没有出现」：
 *   store 里的段落用 `\n` 连接 ⇒ 同一个 `。` 有两种上下文：
 *     · `。汉字`（段内）⇒ ICU 下是边界（标点非词 / 汉字是词）
 *     · `。\n`（段末）⇒ 两侧都是非词字符 ⇒ **不是**边界
 *   `\B` 只在后者成立。第一版断言写成「`。\B` 不该命中」⇒ 直接红了，
 *   但**红的是断言自己**（12 处段末的 `。` 本来就该命中）—— 这条注释就是那次教训。
 */
const READ_BODY = `(() => {
  const r = window.__pinia._s.get('reader');
  const store = (r.displayParagraphs || []).join('\\n');
  const dom = [...document.querySelectorAll('.rd-content p[data-p]')].map((p) => p.textContent || '').join('\\n');
  const count = (re) => (store.match(re) || []).length;
  return {
    storeLen: store.length,
    domLen: dom.length,
    hasCut: store.includes('｜'),
    hasTilde: store.includes('％'),
    hasPlain: store.includes('<<活>>'),
    /** 逗号词边界 → 竖线：命中后是「竖线 + 汉字」（逗号后本来就是汉字） */
    cutBeforeHan: count(/｜[\\u4e00-\\u9fff]/g),
    cutCount: count(/｜/g),
    /** 句号非词边界 落在**段末**（句号 + 换行）：两侧都非词 ⇒ 该命中。这条证明规则本身是活的 */
    tildeBeforeNl: count(/％\\n/g),
    /** 句号非词边界 落在**段内**（句号 + 汉字）：那是边界 ⇒ 不该命中。这是对偶的关键判据 */
    tildeBeforeHan: count(/％[\\u4e00-\\u9fff]/g),
    tildeCount: count(/％/g),
    plainCount: count(/<<活>>/g),
    sample: store.slice(0, 120),
  };
})()`;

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
    `--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  try {
    let up = false;
    for (let i = 0; i < 300; i += 1) {
      try { const r = await fetch(`${APP}/api/diag`, { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch { /* 等 */ }
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来：\n' + (fs.readFileSync(path.join(TMP, 'server.txt'), 'utf8').slice(-1200) || '(空)'));
    check(true, `临时实例已启动（端口 ${PORT}，不碰 3000）`);

    let wsUrl = '';
    for (let i = 0; i < 80; i += 1) {
      try {
        const v = await (await fetch(`http://127.0.0.1:${CDP}/json/version`, { signal: AbortSignal.timeout(800) })).json();
        wsUrl = v.webSocketDebuggerUrl;
        if (wsUrl) break;
      } catch { /* 等 */ }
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
    await send('Page.navigate', { url: `${APP}/#/` }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evaluate('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evaluate('!!window.__pinia', SID))) throw new Error('应用没挂载');

    /* ============ 前置 1：先在**没有规则**的情况下读一遍正文（真正的基线） ============ */
    console.log('\n【前置 1 无规则时的正文（基线）】');
    const opened = await evaluate(OPEN_DEMO_BOOK);
    check(opened?.hasChapter === true, `打开 demo 源第 2 章进入正文（${JSON.stringify(opened)}）`);
    if (!opened?.hasChapter) throw new Error('没有正文，后续无从验证');
    const base = await evaluate(READ_BODY);
    check(base.storeLen > 100, `基线正文字数 ${base.storeLen}（store）/ ${base.domLen}（DOM）`);
    check(!base.hasCut && !base.hasTilde && !base.hasPlain, '基线：三种替换标记**都还没有**（否则后面的断言全是假的）');
    // demo 正文里逗号后面确实紧跟汉字（`，用于…` / `，主角…`）⇒ `，\b` 才有意义
    check(/，[\u4e00-\u9fff]/.test(base.sample), `正文里「逗号 + 汉字」确实存在（样本：${JSON.stringify(base.sample.slice(0, 60))}）`);
    // 对偶 B 落在句号上 ⇒ 也要先确认这个情境真的存在
    check(/。[\u4e00-\u9fff]/.test(base.sample), '正文里「句号 + 汉字」也存在（对偶 B 的落点）');

    /* ============ 前置 2：建三条规则 ============ */
    console.log('\n【前置 2 建三条规则（词边界 / 非词边界 / 纯文本对照）】');
    async function gotoPurify() {
      await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/settings` }, SID);
      await sleep(4500);
      const r = await evaluate(`(() => {
        const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => x.textContent.trim() === '净化');
        if (!b) return 'no-nav';
        b.click();
        return 'ok';
      })()`);
      await sleep(700);
      return r;
    }
    async function addRule({ name, patch, repl }) {
      const at = await gotoPurify();
      if (at !== 'ok') return at;
      await evaluate(`(() => { document.querySelector('[data-rr-new]').click(); return 1; })()`);
      if (!(await waitFor(`!!document.querySelector('[data-rr-dlg]')`, 8000))) return 'no-dlg';
      const fill = (sel, val) => evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(sel)});
        if (!el) return 'no-el:' + ${JSON.stringify(sel)};
        el.value = ${JSON.stringify(val)};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return 'ok';
      })()`);
      const f = [
        await fill('[data-rr-dlg-name]', name),
        await fill('[data-rr-dlg-pattern]', patch),
        await fill('[data-rr-dlg-replacement]', repl),
      ];
      if (f.some((x) => x !== 'ok')) return `fill:${f.join(',')}`;
      const rx = await evaluate(`(() => {
        const el = document.querySelector('[data-rr-dlg-regex]');
        if (!el) return 'no-el';
        if (!el.checked) el.click();
        return el.checked ? 'ok' : 'unchecked';
      })()`);
      if (rx !== 'ok') return `regex:${rx}`;
      await sleep(250);
      await evaluate(`(() => { document.querySelector('[data-rr-dlg-save]').click(); return 1; })()`);
      await sleep(1000);
      return 'ok';
    }

    for (const r of ALL) {
      const res = await addRule(r);
      check(res === 'ok', `建规则「${r.name}」（pattern=${JSON.stringify(r.patch)} ⇒ ${JSON.stringify(r.repl)}）`);
      if (res !== 'ok') throw new Error('规则没建成，后面没法验');
    }
    const srv = await (await fetch(`${APP}/api/user/replace-rules`)).json();
    const names = (srv.rules ?? []).map((x) => x.name);
    check(ALL.every((r) => names.includes(r.name)), `服务端已有这三条（${names.filter((n) => n.startsWith('#259')).join(' / ')}）`);

    /* ============ A. 回阅读器重开章节 ⇒ 断言对偶 ============ */
    console.log('\n【A 回阅读器重开章节：对偶断言】');
    await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/` }, SID);
    await sleep(4500);
    const reopened = await evaluate(OPEN_DEMO_BOOK);
    check(reopened?.hasChapter === true, `重新打开第 2 章（${JSON.stringify(reopened)}）`);
    await sleep(600);
    const out = await evaluate(READ_BODY);

    // A1 ★ 管线活性对照：证明净化此刻真的在跑（否则下面两条的「没出现」毫无意义）
    check(out.hasPlain, `★ A1 防空转：纯文本对照命中（${out.plainCount} 处 <<活>>）⇒ 净化管线此刻是活的`);
    // A2 ★★ 词边界折算生效：`，\b` 在 ICU 下命中
    check(out.cutBeforeHan > 0, `★★ A2 「，\\b」命中（${out.cutBeforeHan} 处「｜汉字」）⇒ 逗号 + 汉字被判为**词边界**（Unicode 语义）`);
    // A3 ★ 先证明**规则本身是活的**：`。\B` 落在段末（`。\n`，两侧都非词字符）时必须命中
    check(out.tildeBeforeNl > 0, `★ A3 同一条「。\\B」规则在**段末**命中了（${out.tildeBeforeNl} 处「％换行」）⇒ 这条规则确实在跑（不是整条没生效）`);
    // A4 ★★ 对偶的关键判据：同一对「标点 + 汉字」，`\b` 成立而 `\B` 不成立
    check(
      out.tildeBeforeHan === 0,
      `★★ A4 「。\\B」在**段内**（「。汉字」）一处都没命中（${out.tildeBeforeHan} 处）`
        + ' ⇒ 那里是**边界**（标点非词 / 汉字是词）—— 这正是 Unicode 语义；'
        + '若仍是 JS 默认的 ASCII 语义，汉字会被当成非词 ⇒ 这里会命中一大片',
    );
    check(
      out.cutBeforeHan !== out.tildeBeforeHan,
      `★★ A5 对偶成立：同一种「标点 + 汉字」上下文里，`
        + `，\\b 命中 ${out.cutBeforeHan} 处、。\\B 命中 ${out.tildeBeforeHan} 处 —— 两个方向同时成立，只有 Unicode 词边界能解释`,
    );

    /* ============ B. 正文没被别的规则吃掉（折算不能变成"删字"） ============ */
    console.log('\n【B 折算不改删除量（只换标点，不动正文）】');
    // `，`→`｜`、`。`→`％` 都是**等长**替换；只有 `演示正文段落`→`<<活>>` 会缩短（6 字 → 5 字）
    const delta = base.storeLen - out.storeLen;
    check(
      delta >= 0 && delta < 60,
      `★ B1 只有「演示正文段落→<<活>>」这一条会缩短正文 ⇒ 总长只少一点点`
        + `（基线 ${base.storeLen} ⇒ 现在 ${out.storeLen}，少 ${delta} 字；若某条规则把正文吃掉了这里会明显变小）`,
    );
    check(
      out.cutCount > 0 && out.cutCount < 100,
      `★ B2 命中次数合理（${out.cutCount}）—— 不是 0（没生效）也不是上百（正则失控）`,
    );

    /* ============ C. 收尾：删掉规则 ⇒ 正文回到基线 ============ */
    console.log('\n【C 收尾：删规则后重开 ⇒ 回到基线（证明前面看到的标记确实由这些规则产生）】');
    const list = (await (await fetch(`${APP}/api/user/replace-rules`)).json()).rules ?? [];
    for (const r of list.filter((x) => x.name.startsWith('#259'))) {
      await fetch(`${APP}/api/user/replace-rules?id=${encodeURIComponent(String(r.id))}`, { method: 'DELETE' });
    }
    await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/` }, SID);
    await sleep(4500);
    await evaluate(OPEN_DEMO_BOOK);
    await sleep(600);
    const back = await evaluate(READ_BODY);
    check(!back.hasCut && !back.hasTilde && !back.hasPlain, '★★ C1 三种标记全部消失 ⇒ 前面的变化确实来自这三条规则');
    check(back.storeLen === base.storeLen, `★ C2 正文字数回到基线（${back.storeLen} = ${base.storeLen}）`);
  } finally {
    try { chrome.kill(); } catch { /* ignore */ }
    try { server.kill(); } catch { /* ignore */ }
    await sleep(700);
    console.log(`\n===== 结果：通过 ${pass} / 失败 ${fail} =====`);
    console.log(`(临时实例已关闭；TMP=${TMP})`);
  }
  process.exitCode = fail > 0 ? 1 : 0;
}

main().catch((e) => { console.error('FAILED:', e.message); process.exitCode = 1; });
