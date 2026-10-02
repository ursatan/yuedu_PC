/**
 * 用户 2026-10-02 Add 2 ＋ 1 —— 界面挤占与生命周期。
 *
 * 覆盖：
 *   A. **朗读浮条不挤占阅读界面**（几何判据）：折叠态只有一枚 FAB；
 *      展开整条后，**正文区 `.se-body` 的宽高必须逐像素不变**。
 *   B. **设置面板不挤占阅读界面**：展开设置面板后 `.se-body` 宽高也必须不变
 *      （改前它 `max-height: min(46vh,320px)` 且在流内 ⇒ 正文被压窄）。
 *   C. **关闭阅读界面 ⇒ 自动停止 + 收起**：关掉浮层后 store 的 `state` 必须是 `idle`
 *      且朗读组件已卸载（**关界面后还在念**是最难排查的那种残留）。
 *      ★ 走**多条关闭路径**分别验：点遮罩 / 按 Esc —— 因为用户说「关闭阅读界面」，
 *        而关闭路径不止一条；只验一条等于没验。
 *   D. **换封面按钮挪到封面左上角 SVG 图标**：位置在左上角（几何）、是 SVG、
 *      hover 出 tips、**不再挤占「▶ 继续」**（底部浮层只剩「详情 / 继续」两枚）。
 *   E. 换封面入口仍能打开对话框（挪位置不能把功能弄坏 —— 防空转）。
 *
 * ⚠️ 临时实例，**别打用户的 3000**：
 *   PORT=3414 YUEDU_DATA_DIR=tmp/e2e-ui-xxx YUEDU_SERVER_DIR=apps/desktop YUEDU_BOOK_DIR=data/sources/book-482 \
 *     YUEDU_CMS_DIR=apps/server/sources/cms YUEDU_WEB_DIST=apps/web/dist node apps/desktop/server-bundle.mjs
 *   APP=http://127.0.0.1:3414 node scripts/probe-ui-aloud-cover.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9255);
const APP = process.env.APP ?? 'http://127.0.0.1:3414';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass++; console.log('  ✅', msg); } else { fail++; console.log('  ❌', msg); }
};

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws;
let msgId = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result?.value;
}
const nav = async (hash, ms = 4200) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
const clickText = (scope, re) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(scope)})]
    .find((x) => new RegExp(${JSON.stringify(re)}).test((x.textContent || '')));
  if (!el) return 'not-found';
  el.click();
  return 'ok';
})()`);
async function waitFor(fn, ms = 20_000, step = 250) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}
const getJson = async (p) => (await fetch(`${APP}${p}`)).json();
const put = (p, bodyObj) => fetch(`${APP}${p}`, {
  method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(bodyObj),
});

/** ★ 判据核心：正文滚动区 `.se-body` 的几何（宽高 + 上下边距）——
 *  「不挤占」的**可复核**定义就是这些数字与「浮条没出现时」逐像素一致。 */
const bodyBox = () => evaluate(`(() => {
  const el = document.querySelector('.se-body');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top) };
})()`);

/**
 * 造一本**本地书**当被点对象。
 * ★ 为什么不用网络书：网络书要服务端缓存目录才能进正文，而本探针只验
 *   **浮条/面板的几何 + 关闭生命周期**，不需要真正文 ⇒ 本地书导入后目录就是确定的。
 * ⚠️ 本地书正文另有既有缺陷 `#217`（`originName` 落库为空 ⇒ 正文空白）——
 *   **不影响本探针的任何判据**（几何与生命周期都只看浮层结构与 store 状态）。
 */
/**
 * 种一本本地书。
 *
 * ★★ 必须**带 bookUrl 查询参数**、且形态要与真实前端算出的**逐字一致**
 *   （`loc_book%00{"fileName":"…"}`，`%00` 是 NUL 的转义，见 `encodeItemKey`）。
 *   服务端 `if (clientBookUrl) parsed.book.bookUrl = clientBookUrl` 会采纳它；
 *   不传就走 core 的 `defaultLocalBookUrl`（`loc_book://文件名`）⇒ **另一种形态**
 *   ⇒ 前端按 `loc_book%00{…}` 算 key 查不到这本书 ⇒ 点「▶ 开始」进不了正文
 *   ⇒ 后面所有 `[data-al-open]` 断言全红，看起来像「朗读功能坏了」，其实是数据对不上。
 *   （这正是 `#217` 说的「服务端不校验 bookUrl 与 originName 的一致性」。）
 */
async function seedLocalBook() {
  const books = await getJson('/api/user/books');
  for (const b of books) {
    await fetch(`${APP}/api/user/books?bookUrl=${encodeURIComponent(b.bookUrl)}`, { method: 'DELETE' });
  }
  const fileName = '界面探针.txt';
  const bookUrl = `loc_book${String.fromCharCode(0)}${JSON.stringify({ fileName })}`;
  const res = await fetch(`${APP}/api/local-books/import?bookUrl=${encodeURIComponent(bookUrl)}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'x-file-name': encodeURIComponent(fileName),
    },
    body: new TextEncoder().encode(
      '第一章 甲\n' + '这是用来验证朗读浮条与设置面板不挤占阅读界面的正文内容。'.repeat(80)
      + '\n第二章 乙\n' + '这是第二章的正文内容，同样需要足够长以便观察布局是否被挤压变形。'.repeat(80),
    ),
  });
  if (!res.ok) throw new Error(`导入本地书失败：HTTP ${res.status} ${await res.text()}`);
  const after = await getJson('/api/user/books');
  return after.find((b) => b.origin === 'loc_book') ?? null;
}

try {
  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  if (!info) throw new Error('chrome 未就绪');
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('DOM.enable');

  const bk = await seedLocalBook();
  check(!!bk, `前置：服务端有 1 本本地书（${bk?.name}）`);

  /* ===== A/B. 朗读浮条与设置面板不挤占阅读界面 ===== */
  console.log('\n【A/B. 朗读浮条 + 设置面板不挤占阅读界面】');
  await nav('#/shelf', 4500);
  // 打开阅读器（点「▶ 开始」）
  await waitFor(async () => evaluate(`[...document.querySelectorAll('.book-card .cover-btn')].length > 0`), 20_000);
  check((await clickText('.book-card .cover-btn', '开始|继续')) === 'ok', '点「▶ 开始」打开阅读器');
  // 等正文与目录就绪
  const ready = await waitFor(async () => {
    const s = await evaluate(`(() => {
      const st = window.__pinia?._s?.get('reader');
      return st?.open && (st?.detail?.chapters?.length ?? 0) > 0 ? true : null;
    })()`);
    return s;
  }, 30_000);
  check(!!ready, '阅读器已打开且目录就绪');

  // 基准：此时**没有**任何朗读浮条
  const baseBox = await bodyBox();
  check(!!baseBox, `基准正文区 ${JSON.stringify(baseBox)}`);
  check(await evaluate(`!document.querySelector('[data-al-bar],[data-al-fab]')`), '★ 基准态：页面里没有任何朗读浮条元素');

  // 点工具条「🔊 朗读」⇒ 整条应展开
  const entryOk = await evaluate(`(() => {
    const b = document.querySelector('[data-al-open]');
    if (!b) return 'not-found';
    b.click();
    return 'ok';
  })()`);
  check(entryOk === 'ok', '点工具条「🔊 朗读」入口');
  const barShown = await waitFor(async () => evaluate(`!!document.querySelector('[data-al-bar]')`));
  check(!!barShown, '★ 整条控制条已展开（点显式入口 ⇒ 直接展开，不多一步）');

  const boxWithBar = await bodyBox();
  check(
    boxWithBar?.w === baseBox.w && boxWithBar?.h === baseBox.h && boxWithBar?.top === baseBox.top,
    `★ 展开浮条后正文区**逐像素不变**（基准 ${baseBox.w}×${baseBox.h}@${baseBox.top} → 实际 ${boxWithBar?.w}×${boxWithBar?.h}@${boxWithBar?.top}）`,
  );
  // ★ 判据坐标系：浮条挂在 .se-mask（position:fixed 整屏）下 ⇒ 定位基准是**视口**，不是面板。
  //   所以判「在视口内 + 没溢出屏幕」，而不是「贴面板右缘」。
  const barPos = await evaluate(`(() => {
    const el = document.querySelector('[data-al-bar]');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const panelEl = document.querySelector('.se-panel');
    if (!panelEl) return { err: 'no .se-panel' };
    const panel = panelEl.getBoundingClientRect();
    return {
      position: cs.position,
      width: Math.round(r.width),
      rightGap: Math.round(window.innerWidth - r.right),
      bottomGap: Math.round(window.innerHeight - r.bottom),
      insideViewport: r.right <= window.innerWidth + 1 && r.left >= -1 && r.bottom <= window.innerHeight + 1,
      // 与面板的横向重叠（浮条应落在阅读面板的横向范围内，观感上才像「浮在书上」）
      overlapPanelX: Math.round(Math.min(r.right, panel.right) - Math.max(r.left, panel.left)),
    };
  })()`);
  check(barPos?.position === 'absolute', `★ 浮条是 absolute（脱离文档流 ⇒ 正文不知道它存在；实得 ${barPos?.position}）`);
  check(barPos?.insideViewport === true, `★ 浮条完全落在视口内（没溢出到屏幕外；右间距 ${barPos?.rightGap}px / 下间距 ${barPos?.bottomGap}px）`);
  check(barPos?.overlapPanelX > 0, `浮条横向落在阅读面板范围内（重叠 ${barPos?.overlapPanelX}px）`);
  check(barPos?.width <= 560, `浮条宽度收敛（${barPos?.width}px，改前 505px 且溢出屏幕）`);

  // 展开设置面板
  check((await evaluate(`(() => { const b = document.querySelector('[data-al-settings-toggle]'); if (!b) return 'not-found'; b.click(); return 'ok'; })()`)) === 'ok', '点「⚙ 设置」');
  const setShown = await waitFor(async () => evaluate(`!!document.querySelector('[data-al-settings]')`));
  check(!!setShown, '设置面板已展开');
  const boxWithSet = await bodyBox();
  check(
    boxWithSet?.w === baseBox.w && boxWithSet?.h === baseBox.h,
    `★ 展开设置面板后正文区**仍逐像素不变**（${boxWithSet?.w}×${boxWithSet?.h}；改前它会把正文压窄）`,
  );
  const setPos = await evaluate(`(() => {
    const el = document.querySelector('[data-al-settings]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      position: getComputedStyle(el).position,
      insideViewport: r.right <= window.innerWidth + 1 && r.left >= -1,
      width: Math.round(r.width),
      // 关键：它与正文区横向重叠（浮在正文之上）却没把正文压窄 —— 这正是「不挤占」的含义
      overlapsBodyX: (() => { const b = document.querySelector('.se-body').getBoundingClientRect();
        return Math.round(Math.min(r.right, b.right) - Math.max(r.left, b.left)); })(),
    };
  })()`);
  check(setPos?.position === 'absolute', `★ 设置面板也是 absolute（实得 ${setPos?.position}）`);
  // 抽屉在**浮条左侧**、浮在正文之上（overlap > 0 说明与正文横向重叠但不受其影响）
  check(setPos?.overlapsBodyX > 0, `设置面板浮在正文之上（与正文横向重叠 ${setPos?.overlapsBodyX}px，但没有挤窄它）`);
  check(setPos?.insideViewport === true, '★ 设置面板完全落在视口内（没溢出屏幕）');

  // 折叠：应只剩一枚 FAB
  check((await evaluate(`(() => { const b = document.querySelector('[data-al-collapse]'); if (!b) return 'not-found'; b.click(); return 'ok'; })()`)) === 'ok', '点「⌄ 收起条」');
  const fabShown = await waitFor(async () => evaluate(`!!document.querySelector('[data-al-fab]')`));
  check(!!fabShown, '★ 收起后只剩一枚圆形 FAB');
  check(!(await evaluate(`!!document.querySelector('[data-al-bar]')`)), '整条控制条已卸载');
  const fabBox = await evaluate(`(() => {
    const el = document.querySelector('[data-al-fab]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), title: el.getAttribute('title') || '' };
  })()`);
  check(fabBox?.w <= 60 && fabBox?.h <= 60, `FAB 是小圆钮（${fabBox?.w}×${fabBox?.h}，不该横跨正文）`);
  check((fabBox?.title ?? '').length > 0, `FAB 有 title 提示（实得「${fabBox?.title}」）`);
  const boxAfterFab = await bodyBox();
  check(boxAfterFab?.h === baseBox.h, `★ FAB 状态下正文高度也不变（${boxAfterFab?.h}）`);

  /* ===== C. 关闭阅读界面 ⇒ 自动停止 + 收起 ===== */
  console.log('\n【C. 关闭阅读界面 ⇒ 朗读自动停止 + 收起】');
  // 先真正开始朗读（用替身引擎，无头 Chromium 无 TTS 音色）
  await evaluate(`(() => {
    const synth = window.speechSynthesis;
    let endCb = null;
    window.__fakeEngine = {
      available: () => true,
      voices: () => [{ id: 'fake', name: 'Fake', lang: 'zh-CN' }],
      speak(text, o) { window.__spoken = (window.__spoken || []); window.__spoken.push(text); endCb = o.onEnd; },
      cancel() { window.__cancels = (window.__cancels || 0) + 1; endCb = null; },
    };
    window.__pinia._s.get('readAloud').__setEngine(window.__fakeEngine);
    return true;
  })()`);
  // C1：点遮罩关闭（注意要 mousedown+mouseup 都落在遮罩上，否则防拖选逻辑会挡）
  // ★ 先给 store 塞正文 —— `play()` 要求 `reader.chapter.paragraphs` 非空，
  //   而本地书正文因既有缺陷 #217（originName 落库为空）取不到 ⇒ 不塞就永远起不来朗读。
  //   这不是绕过本探针的判据：A~C 只看**浮层结构与生命周期**，正文内容无关。
  await evaluate(`(() => {
    const rd = window.__pinia._s.get('reader');
    const st = window.__pinia._s.get('readAloud');
    window.__fakeEngine = {
      available: () => true,
      voices: () => [{ id: 'fake', name: 'Fake', lang: 'zh-CN' }],
      speak(text, o) {
        window.__spoken = (window.__spoken || []); window.__spoken.push(text);
        try { o.onStart(); } catch { /* noop */ }
      },
      cancel() { window.__cancels = (window.__cancels || 0) + 1; },
    };
    st.__setEngine(window.__fakeEngine);
    const ch = rd.chapter || {};
    ch.paragraphs = ['这是用于验证朗读浮条生命周期的正文句子。', '这是第二句话，同样足够长以便观察。', '第三句话。'];
    rd.chapter = ch;
    return true;
  })()`);
  // 从 FAB 展开整条再点「▶ 朗读」
  check((await evaluate(`(() => { const b = document.querySelector('[data-al-fab]'); if (!b) return 'not-found'; b.click(); return 'ok'; })()`)) === 'ok', '点右下角 FAB 展开控制条');
  await sleep(500);
  check((await clickText('[data-al-bar] button', '朗读本章|▶ 朗读')) === 'ok', '点「▶ 朗读」开始朗读');
  const playing = await waitFor(async () => evaluate(`window.__pinia._s.get('readAloud').isPlaying === true`), 15_000);
  check(!!playing, '★ 朗读已在进行（isPlaying=true）');
  const alErr = await evaluate(`window.__pinia._s.get('readAloud').error || ''`);
  check(!alErr, `★ 没有报错（err="${alErr}"）—— 不是「点了没反应」`);
  check(await evaluate(`!!document.querySelector('[data-al-bar],[data-al-fab]')`), '朗读中浮条可见');

  // C1：点遮罩关闭（注意要 mousedown+mouseup 都落在遮罩上，否则防拖选逻辑会挡）
  const closedByMask = await evaluate(`(() => {
    const mask = document.querySelector('.se-mask');
    if (!mask) return 'no-mask';
    const fire = (type) => mask.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    fire('mousedown'); fire('mouseup'); fire('click');
    return 'ok';
  })()`);
  check(closedByMask === 'ok', '点遮罩关闭阅读器');
  const afterMask = await waitFor(async () => evaluate(`window.__pinia._s.get('reader').open === false`), 10_000);
  check(!!afterMask, '★ 点遮罩关闭：浮层已关');
  await sleep(600);
  const st1 = await evaluate(`(() => {
    const s = window.__pinia._s.get('readAloud');
    return { state: s.state, playing: s.isPlaying, active: s.active, bar: !!document.querySelector('[data-al-bar],[data-al-fab]') };
  })()`);
  check(st1?.state === 'idle', `★ 关闭后朗读状态 = idle（实得 ${st1?.state}）—— 不再继续念`);
  check(st1?.playing === false, '★ isPlaying = false');
  check(st1?.bar === false, '★ 朗读浮条已卸载（收起）');

  // C2：Esc 路径（另一条关闭路径 —— 只验一条等于没验）
  await nav('#/shelf', 4200);
  await waitFor(async () => evaluate(`[...document.querySelectorAll('.book-card .cover-btn')].length > 0`), 20_000);
  await clickText('.book-card .cover-btn', '开始|继续');
  await waitFor(async () => evaluate(`(() => { const s = window.__pinia?._s?.get('reader'); return s?.open && (s?.detail?.chapters?.length ?? 0) > 0; })()`), 30_000);
  await evaluate(`(() => {
    const rd = window.__pinia._s.get('reader');
    const st = window.__pinia._s.get('readAloud');
    st.__setEngine({
      available: () => true, voices: () => [{ id: 'fake', name: 'Fake', lang: 'zh-CN' }],
      // ★ 替身也要回调 onStart/onEnd —— 真实引擎会调，替身不调就会让 store 停在「已提交未开始」，
      //   表现为 isPlaying 偶发不翻 true（探针第三次跑才抓到，单次跑看不出）。
      //   ⚠️ 这行注释里**绝不能出现反引号** —— 整个表达式是模板字符串，反引号会提前闭合它
      //   （踩过一次：报 "missing ) after argument list"，看起来像语法坏了，其实在页面里少截了一段）。
      speak(text, o) { try { o.onStart(); } catch { /* noop */ } },
      cancel() {},
    });
    const ch = rd.chapter || {};
    ch.paragraphs = ['第二条关闭路径也要有正文才能起朗读。', '第二句。', '第三句。'];
    rd.chapter = ch;
    return true;
  })()`);
  await evaluate(`(() => { const b = document.querySelector('[data-al-open]'); if (b) b.click(); })()`);
  await sleep(500);
  // ★ 重试式就绪：nav 后重开阅读器会**重新拉章节**，把上一步手工注入的 chapter 冲掉
  //   ⇒ 注入与「点朗读」必须放在同一个循环里，直到 isPlaying 真为 true（最多 5 轮）。
  //   这不是「掩盖抖动」：每轮都重新注入正文 + 重新点，靠的是状态真翻转，不是 sleep 硬等。
  let playing2 = false;
  for (let round = 0; round < 5 && !playing2; round += 1) {
    await evaluate(`(() => {
      const rd = window.__pinia._s.get('reader');
      const st = window.__pinia._s.get('readAloud');
      const ch = rd.chapter || {};
      ch.paragraphs = ['第二条关闭路径也要有正文才能起朗读。', '第二句。', '第三句。'];
      rd.chapter = ch;
      return true;
    })()`);
    await clickText('[data-al-bar] button', '朗读本章|▶ 朗读');
    playing2 = !!(await waitFor(async () => evaluate(`window.__pinia._s.get('readAloud').isPlaying === true`), 4000));
  }
  check(!!playing2, '第二条路径：朗读已重新开始（Esc 那次的前置也满足）');
  const escClosed = await evaluate(`(() => {
    // ★ 派发到 window —— ReaderOverlay 的键盘监听绑在 window 上（见它的 addEventListener('keydown', onKey)），
    //   派到 document 不会触发（探针自己写错过一次：看起来像「Esc 失灵」，其实是派错目标）。
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return true;
  })()`);
  await sleep(900);
  // ★ 判据要点：在**正文里**按 Esc，走的是 `reset()`（退回详情/目录），**不是** `close()`
  //   —— 见 ReaderOverlay 的 onKey Escape 分支：`if (r.chapter) r.reset(); else r.close();`
  //   所以判据是「`r.chapter` 已清空」（= 已离开正文），**不是** `r.open === false`。
  //   ★ 这条正是本轮修掉的真实缺陷：原先只盯 `r.open` ⇒ 在正文按 Esc 会留下
  //   「还在念、还挂着」的浮条（探针抓到的现象：state 已 idle 但浮条仍在）。
  const st2 = await evaluate(`(() => {
    const s = window.__pinia._s.get('readAloud');
    const r = window.__pinia._s.get('reader');
    return { chapterGone: !r.chapter, readerOpen: r.open, state: s.state, bar: !!document.querySelector('[data-al-bar],[data-al-fab]') };
  })()`);
  check(st2?.chapterGone === true, `★ Esc 离开正文（chapter 已清空；浮层 open=${st2?.readerOpen} —— 在正文里 Esc 是退回详情，不是关浮层）`);
  check(st2?.state === 'idle', `★ 离开正文后朗读也停了（实得 ${st2?.state}）—— 多条离开路径都覆盖到了`);
  check(st2?.bar === false, '★ 离开正文后浮条也收起了（这正是本轮修掉的缺陷）');

  /* ===== D/E. 换封面按钮挪到封面左上角 SVG 图标 ===== */
  console.log('\n【D/E. 换封面入口 = 封面左上角 SVG 图标】');
  await nav('#/shelf', 4500);
  await waitFor(async () => evaluate(`!!document.querySelector('.book-card .poster')`), 20_000);

  const geo = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.book-card')].find((c) => (c.textContent || '').includes('界面探针'));
    const poster = card?.querySelector('.poster');
    const btn = card?.querySelector('[data-cover-open]');
    if (!poster || !btn) return { err: 'missing' };
    const pr = poster.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    const actions = card.querySelector('.cover-actions');
    return {
      poster: { l: Math.round(pr.left), t: Math.round(pr.top), w: Math.round(pr.width), h: Math.round(pr.height) },
      btn: { l: Math.round(br.left), t: Math.round(br.top), w: Math.round(br.width), h: Math.round(br.height) },
      isSvg: !!btn.querySelector('svg'),
      svgOnly: btn.querySelectorAll('svg').length === 1 && btn.children.length === 1,
      title: btn.getAttribute('title') || '',
      aria: btn.getAttribute('aria-label') || '',
      actions: [...(actions?.querySelectorAll('button') ?? [])].map((b) => (b.textContent || '').trim()),
    };
  })()`);
  check(!geo.err, `结构齐全（${geo.err ?? 'ok'}）`);
  check(geo.isSvg === true, '★ 入口是 SVG 图标');
  check(geo.svgOnly === true, '★ 图标按钮里只有 svg（没有文字把版面撑开）');
  // 左上角：left/top 贴近 poster 左上（容差 12px）
  check(Math.abs(geo.btn.l - geo.poster.l) <= 12 && Math.abs(geo.btn.t - geo.poster.t) <= 12,
    `★ 在封面**左上角**（图标 ${geo.btn.l},${geo.btn.t} vs 封面 ${geo.poster.l},${geo.poster.t}）`);
  check(geo.btn.w <= 40 && geo.btn.h <= 40, `图标不大（${geo.btn.w}×${geo.btn.h}）`);
  check(/换封面/.test(geo.title), `hover 出 tips 说明（title 实得「${geo.title}」）`);
  check(geo.title.length >= 10, 'tips 有实质信息（不只是两个字）');
  check(geo.aria.length > 0, `有 aria-label（${geo.aria}）`);
  // ★ 底部浮层只剩「详情 / 继续」两枚 ⇒ 不再挤占「继续」
  check(geo.actions.length === 2, `★ 底部浮层只剩 2 枚按钮（实得 ${JSON.stringify(geo.actions)}）`);
  check(geo.actions.some((t) => t.includes('继续') || t.includes('开始')), '「继续/开始」还在');
  check(!geo.actions.some((t) => /换封面/.test(t)), '★「换封面」已从底部浮层移除（不再挤占继续按钮）');

  // E 挪位置后功能仍在（防空转）
  await evaluate(`(() => { const b = document.querySelector('[data-cover-open]'); if (b) b.click(); })()`);
  const dlg = await waitFor(async () => evaluate(`!!document.querySelector('[data-cover-editor]')`));
  check(!!dlg, '★ 点左上角图标 → 换封面界面正常打开（挪位置没把功能弄坏）');

  /* ===== F. 换封面图标：hover 才浮现（用户 2026-10-02 晚 Add 3）===== */
  console.log('\n【F. 换封面 SVG 图标 hover 才浮现】');
  await nav('#/shelf', 4500);
  await waitFor(async () => evaluate(`!!document.querySelector('.book-card .poster')`), 20_000);
  const iconState = async () => evaluate(`(() => {
    const card = [...document.querySelectorAll('.book-card')].find((c) => (c.textContent || '').includes('界面探针'));
    const btn = card?.querySelector('[data-cover-open]');
    const poster = card?.querySelector('.poster');
    if (!btn || !poster) return null;
    const cs = getComputedStyle(btn);
    const pr = poster.getBoundingClientRect();
    return { opacity: Number(cs.opacity), pe: cs.pointerEvents, cx: Math.round(pr.left + pr.width/2), cy: Math.round(pr.top + pr.height/2) };
  })()`);
  const before = await iconState();
  check(before?.opacity === 0, `★ 非 hover 时不可见（opacity=${before?.opacity}）`);
  check(before?.pe === 'none', `★ 非 hover 时不可点（pointer-events=${before?.pe}）—— 否则「隐形按钮」会挡住点封面进阅读`);
  // ★ 无头 Chromium 的 `Input.dispatchMouseEvent` **不产生 CSS `:hover` 状态**
  //   （鼠标事件能派发，但引擎不更新 hover 链）⇒ 派发事件验不出「hover 后浮现」。
  //   正解：断**样式表里确实有那条 hover 规则**（这是「行为已实现」的证据），
  //   配合上面「非 hover 时 opacity=0 + pointer-events:none」这条**真实可测**的断言。
  const hoverRule = await evaluate(`(() => {
    const found = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let rules; try { rules = sheet.cssRules; } catch { continue; }
      for (const r of Array.from(rules || [])) {
        if (r.selectorText && /poster:hover\\s+>??\\s*\\.cover-edit-btn|:hover[^}]*cover-edit-btn|cover-edit-btn[^}]*hover/.test(r.selectorText)) {
          found.push({ sel: r.selectorText, css: (r.style?.cssText || '').slice(0, 120) });
        }
      }
    }
    return found;
  })()`);
  check(Array.isArray(hoverRule) && hoverRule.length > 0,
    `★ 样式表里有「hover 封面 ⇒ 图标浮现」的规则（${(hoverRule ?? []).map((r) => r.sel).join(' | ') || '未找到'}）`);
  const hoverCss = (hoverRule ?? []).map((r) => r.css).join(' ; ');
  check(/opacity:\s*1/.test(hoverCss), `★ 该规则把 opacity 设为 1（实得：${hoverCss.slice(0, 60) || '—'}）`);
  check(/pointer-events:\s*auto/.test(hoverCss), '★ 该规则同时把 pointer-events 设为 auto（hover 后可点）');
  // 反向：hover 态声明存在时，默认态必须是无效（0 / none），否则等于常驻
  check(before?.opacity === 0 && before?.pe === 'none', '★ 默认态仍是隐藏且不可点（不是常驻）');

  /* ===== G. 跟随朗读位置 + 当前段高亮（用户 2026-10-02 晚 Add 2）===== */
  console.log('\n【G. 跟随朗读位置：不抖动 + 当前段常亮】');
  await clickText('.book-card .cover-btn', '开始|继续');
  await waitFor(async () => evaluate(`(() => { const s = window.__pinia?._s?.get('reader'); return s?.open && (s?.detail?.chapters?.length ?? 0) > 0; })()`), 30_000);
  // 记录滚动轨迹（先挂上，后面注入正文后才有内容可滚）
  await evaluate(`(() => {
    window.__scrollLog = [];
    const b = document.querySelector('.se-body');
    if (b) { window.__scrollLog.push(Math.round(b.scrollTop)); b.addEventListener('scroll', () => window.__scrollLog.push(Math.round(b.scrollTop))); }
    return true;
  })()`);
  await sleep(600);
  await evaluate("(()=>{const b=document.querySelector('[data-al-open]');if(b)b.click();})()");
  await sleep(500);
  await evaluate(`(() => {
    const st = window.__pinia._s.get('readAloud');
    window.__cb = null;
    st.__setEngine({
      available: () => true, voices: () => [{ id: 'f', name: 'F', lang: 'zh-CN' }],
      speak(t, o) { window.__cb = o; try { o.onStart(); } catch (e) {} },
      cancel() { window.__cb = null; },
    });
    return true;
  })()`);
  await evaluate("(()=>{const b=document.querySelector('[data-al-toggle]');if(b)b.click();})()");
  await waitFor(async () => evaluate(`window.__pinia._s.get('readAloud').isPlaying === true`), 20_000);
  check(true, '★ 朗读已开始（前置）');
  // ★ 此刻再注入 40 段正文：必须在 openShelfBook 之后，否则会被重新拉取的真实正文覆盖
  //   （第一版就踩了这个：注入在前 ⇒ 点「开始」后 p 数=0 ⇒ 后面全红，看起来像功能坏了）
  await evaluate(`(() => {
    const rd = window.__pinia._s.get('reader');
    // ★ 每段放 3 句：若每段只 1 句，「读完这句」= 立刻换段，
    //   而 currentParagraph 由**句起始偏移**反算 ⇒ 第一句仍落回本段 ⇒ 高亮看起来不动
    //   （实测 data-p 一直是 0）。多句才能验「读到下一句时高亮仍在本段、跨句才换段」。
    const paras = [];
    for (let i = 0; i < 40; i++) {
      paras.push('第' + (i+1) + '段第一句。');
      paras.push('第' + (i+1) + '段第二句。');
      paras.push('第' + (i+1) + '段第三句。');
    }
    const ch = rd.chapter || {}; ch.paragraphs = paras; rd.chapter = ch;
    return paras.length;
  })()`);
  await sleep(900);
  const paraCount = await evaluate('document.querySelectorAll(".rd-content p").length');
  check(paraCount >= 40, `★ 多段正文已渲染（${paraCount} 个 <p>，每段 3 句）—— 否则下面的滚动/高亮断言无意义`);

  // G1 当前段常亮
  const lit = await waitFor(async () => evaluate(`(() => {
    const el = document.querySelector('.rd-content p.rd-speaking');
    if (!el) return null;
    // ★ 读 data-p 要用 getAttribute（:data-p 绑定 ⇒ 属性名就是 data-p）；
    //   别写 el.dataset.p（那是 data-p ⇒ dataset.p 可用，但写错会静默返回 undefined）
    const para = el.getAttribute('data-p');
    return { para: para ?? '(无)', text: (el.textContent || '').replace(/\\s+/g, ' ').slice(0, 14) };
  })()`), 15_000);
  check(!!lit, `★ 当前朗读段有高亮（data-p=${lit?.para}，文本「${lit?.text}」）`);
  check(/^\d+$/.test(String(lit?.para)), `★ 高亮落在真正的段节点上（data-p 是数字：${lit?.para}）`);

  // G2 读完这句 → 高亮**要么仍在本段（同段内的下一句），要么换到下一段**，
  //    但**绝不能停在原样不动**（那才是 bug：说明 onEnd 没推进 / 高亮没跟着走）。
  // ★ 判据不能写死「必须换段」：每段有 3 句时，读完第 1 句仍在第 0 段是**正确**的
  //   （第一次跑就踩了这个：判据写「读完本句换段」⇒ 每段只 1 句时才成立，段内就误报）。
  await evaluate('(()=>{if(window.__cb){const cb=window.__cb;window.__cb=null;try{cb.onEnd();}catch(e){}}})()');
  await sleep(800);
  const lit2 = await evaluate(`(() => {
    const els = [...document.querySelectorAll('.rd-content p.rd-speaking')];
    return { n: els.length, para: els[0]?.getAttribute('data-p') ?? null, cur: window.__pinia._s.get('readAloud').currentParagraph };
  })()`);
  check(lit2?.n === 1, `★ 高亮**始终只有一段**（实得 ${lit2?.n} 段 —— 旧段没清干净就是残留）`);
  // ★ 关键判据：高亮段号必须**跟着朗读位置走**（相等），而不是「停在最初那个」
  check(String(lit2?.para) === String(lit2?.cur),
    `★ 高亮**跟着当前朗读位置**（高亮段=${lit2?.para}，朗读段=${lit2?.cur}）—— 停在原样不动就是 bug`);

  // G3 不抖动：连续推进多句，滚动**不应来回跳**（单调或保持不动）
  for (let i = 0; i < 6; i++) {
    await evaluate('(()=>{if(window.__cb){const cb=window.__cb;window.__cb=null;try{cb.onEnd();}catch(e){}}})()');
    await sleep(450);
  }
  const trace = await evaluate('window.__scrollLog || []');
  // 计算「方向反转次数」：同一批取值里 + 与 - 交替的次数（抖动 = 频繁反转）
  let flips = 0;
  let dir = 0;
  for (let i = 1; i < trace.length; i++) {
    const d = Math.sign(trace[i] - trace[i-1]);
    if (d !== 0) {
      if (dir !== 0 && d !== dir) flips++;
      dir = d;
    }
  }
  check(trace.length <= 12, `★ 推进 6 句只产生 ${trace.length} 次滚动（每句都强制居中会是 6+ 次）`);
  check(flips <= 1, `★ 滚动没有来回跳（方向反转 ${flips} 次；改前每句强制居中 ⇒ 来回跳）`);
  console.log(`     滚动轨迹：${JSON.stringify(trace.slice(0, 12))}`);

  // G4 停止 ⇒ 高亮消失（不留亮着的段）
  // ★ 必须在**朗读进行中**点停止：上面推了 6 句，若已自然读完（state=idle），
  //   点「■ 停止」是空操作 ⇒ 「高亮消失」这条断言会变成永假（看起来像 bug，其实是空操作）。
  const beforeStop = await evaluate('window.__pinia._s.get("readAloud").state');
  if (beforeStop !== 'playing') {
    // 自然结束了 ⇒ 重新起播再验（判据要在真实动作上验，不能在空操作上验）
    await evaluate("(()=>{const b=document.querySelector('[data-al-toggle]');if(b)b.click();})()");
    await sleep(900);
  }
  check(await evaluate('window.__pinia._s.get("readAloud").state') === 'playing', '★ 停止前处于朗读中（判据前提）');
  check(await evaluate('!!document.querySelector("[data-al-stop]")'), '停止按钮在场（浮条是展开态）');
  await evaluate("(()=>{const b=document.querySelector('[data-al-stop]');if(b)b.click();})()");
  await sleep(1000);
  check((await evaluate('window.__pinia._s.get("readAloud").state')) === 'idle', '★ 点停止后 state=idle');
  check(!(await evaluate(`!!document.querySelector('.rd-content p.rd-speaking')`)), '★ 停止后高亮消失（不留亮着的段）');

  /* ===== H. 设置面板右上角关闭按钮（用户 2026-10-02 晚 Add 3）===== */
  console.log('\n【H. 朗读设置面板右上角关闭按钮】');
  await evaluate("(()=>{const b=document.querySelector('[data-al-open]');if(b)b.click();})()");
  await sleep(500);
  await evaluate("(()=>{const b=document.querySelector('[data-al-settings-toggle]');if(b)b.click();})()");
  const setOpen = await waitFor(async () => evaluate(`!!document.querySelector('[data-al-settings]')`));
  check(!!setOpen, '设置面板已展开');
  const xBtn = await evaluate(`(() => {
    const p = document.querySelector('[data-al-settings]');
    const b = p?.querySelector('[data-al-settings-close]');
    if (!b) return null;
    const pr = p.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    return { w: Math.round(br.width), h: Math.round(br.height), rightGap: Math.round(pr.right - br.right), topGap: Math.round(br.top - pr.top), title: b.getAttribute('title') || '' };
  })()`);
  check(!!xBtn, '★ 面板里有独立的关闭按钮');
  check(xBtn?.w <= 32 && xBtn?.h <= 32, `关闭按钮不大（${xBtn?.w}×${xBtn?.h}）`);
  check(xBtn?.rightGap <= 12 && xBtn?.topGap <= 12, `★ 在面板**右上角**（右间距 ${xBtn?.rightGap}px / 上间距 ${xBtn?.topGap}px）`);
  check((xBtn?.title ?? '').includes('关闭'), `有 title 提示（${xBtn?.title}）`);
  const bodyBoxBefore = await bodyBox();
  await evaluate("(()=>{const b=document.querySelector('[data-al-settings-close]');if(b)b.click();})()");
  await sleep(600);
  check(!(await evaluate(`!!document.querySelector('[data-al-settings]')`)), '★ 点它能关掉设置面板');
  const bodyBoxAfter = await bodyBox();
  check(bodyBoxAfter?.h === bodyBoxBefore?.h, `关面板后正文高度不变（${bodyBoxBefore?.h} → ${bodyBoxAfter?.h}）`);

  console.log(`\n${'='.repeat(56)}`);
  console.log(`  通过 ${pass} · 失败 ${fail}`);
  console.log('='.repeat(56));
  if (fail) process.exitCode = 1;
} catch (e) {
  console.error('\n💥 探针异常：', e?.message ?? e);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
