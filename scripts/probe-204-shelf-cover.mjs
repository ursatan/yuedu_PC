/**
 * `#204` 封面自定义 UI ＋ 用户 Add 1（点书架封面 = 点「继续」）—— 浏览器级验收。
 *
 * 覆盖：
 *   A. **Add 1 主诉**：书架卡封面**本体**点击 ⇒ 与浮层「▶ 继续」**完全等价**（进同一章）。
 *      ★ 防空转：先证明点「▶ 继续」按钮能打开且章号 = X，再点封面断言**也是 X**
 *        （否则「都点不动」也会让两条断言同时为真）。
 *   B. 封面本体可点区域**含角标**：点未读数 / 进度条所���位置也进阅读
 *      （`pointer-events:none` 是否真的穿透了 —— 这两个是纯展示层）。
 *   C. **管理模式不回归**：管理模式下点封面 = **选中**，且**不**打开阅读器。
 *      ★ 这是本轮最容易踩的坑：封面 handler 冒泡到卡片的 `manageMode && toggleSelect`
 *        ⇒ 切换两次 = 「点了没反应」（与本文件历史记录的 checkbox label 坑同类）。
 *   D. 点**封面下方文字**（书名/作者）**不**进阅读 —— 明确边界，别让整卡都可点
 *      （整卡可点会与「拖拽排序」和选择文本冲突；本轮只按用户诉求覆盖封面）。
 *   E. `#204` 本体：封面自定义入口（换图 / 上传 / 清除）可用，且写进 `customCoverUrl`。
 *
 * ⚠️ 会往服务端写数据 ⇒ **必须用临时 `YUEDU_DATA_DIR`** 起服务端（**别打用户的 3000**）：
 *   PORT=3413 YUEDU_DATA_DIR=tmp/e2e-204-xxx YUEDU_SERVER_DIR=apps/desktop YUEDU_BOOK_DIR=data/sources/book-482 \
 *     YUEDU_CMS_DIR=apps/server/sources/cms YUEDU_WEB_DIST=apps/web/dist node apps/desktop/server-bundle.mjs
 *   APP=http://127.0.0.1:3413 node scripts/probe-204-shelf-cover.mjs
 *
 * ★ 用**本地书**做被点对象：正文与章节是本地确定的，才能断言「进的是**哪一章**」；
 *   网络书要点详情/目录（可能因站点失败而 flaky，测不出「等价」这件事）。
 * ⚠️ 本地书的首个标题前若有空内容，`#202` 的分章规则会把它算成**前言**章
 *   （上游口径：首标题前内容 ⇒ 前言章）⇒ 新书首次点开进的是「前言 1/3」，
 *   所以下面的章号断言认的是「前言」，不是「第一章」。这不是缺陷，是既有行为。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9247);
const APP = process.env.APP ?? 'http://127.0.0.1:3413';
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

/* ---------------- 造被点的书：本地 txt，3 章，每章正文带**可断言的标记** ---------------- */

const FIX = path.resolve('tmp/probe204');
fs.mkdirSync(FIX, { recursive: true });
/** 每章正文里插一个可断言的标记 —— 这样「进的是哪一章」不靠肉眼，也不靠标题是否渲染出来 */
const MARK = (t) => `【${t}·正文标记】`;
const body = (t) => `${t}\n${MARK(t)}\n${'正文内容用来验证点封面能否进入阅读。'.repeat(70)}\n`;
const TXT = path.join(FIX, '点我封面.txt');
fs.writeFileSync(
  TXT,
  body('第一章 封面甲') + body('第二章 封面乙') + body('第三章 封面丙'),
  'utf8',
);
// 探针自检：标记必须真的写进文件了（★ 教训：定义了就以为用上了 —— 断言会永远为假，
// 而「假断言」比没断言更坏：它让人以为验过）
const TXT_SRC = fs.readFileSync(TXT, 'utf8');
if (!TXT_SRC.includes(MARK('第一章 封面甲').slice(0, 6))) {
  throw new Error('探针自身错误：正文标记没写进测试文件');
}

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
async function setFiles(selector, files) {
  const r = await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
  const objectId = r.result?.objectId;
  if (!objectId) throw new Error(`找不到文件输入框：${selector}`);
  await send('DOM.setFileInputFiles', { files, objectId });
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
const toastText = () => evaluate(
  `[...document.querySelectorAll('.toast-host .toast .txt')].map((x) => x.textContent).join(' | ')`,
);
const getJson = async (p) => (await fetch(`${APP}${p}`)).json();
const serverBooks = async () => (await getJson('/api/user/books')) ?? []; // /books 是**裸数组**
async function wipeServer() {
  for (const b of await serverBooks()) {
    await fetch(`${APP}/api/user/books?bookUrl=${encodeURIComponent(b.bookUrl)}`, { method: 'DELETE' });
  }
}
async function waitFor(fn, ms = 20_000, step = 250) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

/** 阅读器当前状态：开着吗 / 书名 / 章标题 / 章序号 / store 里的正文长度
 *  ★ 章序号从 store 取（`chapterIdx`）而不是从 DOM 抠 tab 文字 —— 后者在无 DOM 时是空串，
 *    会让「同一章」这条断言变成永真。
 *  ⚠️ 本地书正文另有既有缺陷（`originName` 落库为空 ⇒ 取正文报「文件名越界」⇒ 挂账 `#217`），
 *    与本轮封面点击无关，**所以本探针不断言正文内容**，只比状态。 */
const readerState = () => evaluate(`(() => {
  const mask = document.querySelector('.se-mask');
  const st = window.__pinia?._s?.get('reader');
  if (!mask) return { open: false };
  return {
    open: true,
    // 书名**不能**从 .se-head strong 取 —— 它只在**详情视图**渲染（v-if="!r.chapter"），
    // 进正文后该节点不存在 ⇒ 取到空串会让「同一本书」断言变弱。改读 store。
    book: (st?.detail?.title || document.querySelector('.se-head strong')?.textContent || '').trim(),
    chapterIdx: st?.chapterIdx ?? null,
    chapterCount: (st?.detail?.chapters || []).length,
    chapterTitles: (st?.detail?.chapters || []).map((c) => c.title),
    // 有 lastChapter 时才谈「续读」：新书 lastChapter 为空 ⇒ 走「开始」的第一个可读章
    hasLast: !!st?.detail?.chapters?.length,
  };
})()`);
const closeReader = async () => {
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.se-head button')].find((x) => /✕|×|关闭/.test(x.textContent || x.title || ''));
    if (b) { b.click(); return 'btn'; }
    return 'none';
  })()`);
  await sleep(700);
};
/** 书架里目标书那张卡的封面元素中心点（真实鼠标事件，不是 el.click()） */
const posterCenter = () => evaluate(`(() => {
  const cards = [...document.querySelectorAll('.book-card')];
  const card = cards.find((c) => (c.textContent || '').includes('点我封面'));
  const p = card?.querySelector('.poster');
  if (!p) return null;
  p.scrollIntoView({ block: 'center' });
  const r = p.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width) };
})()`);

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
  await send('Page.navigate', { url: `${APP}/?t=${boot()}` });
  await sleep(3500);

  await wipeServer();
  check((await serverBooks()).length === 0, '前置：服务端书架为空（须用临时 YUEDU_DATA_DIR 起服务端）');

  /* ===== 导入一本本地书当被点对象 ===== */
  console.log('\n【准备：导入本地书「点我封面.txt」】');
  await nav('#/shelf', 3800);
  await waitFor(async () => evaluate(`!!document.querySelector('.book-grid, .empty-state')`), 20_000);
  // ⚠️ 空书架时入口在 `.empty-btns`，有书后才在 `.bs-tools`（同一 handler，两个渲染位置）
  const openImport = await evaluate(`(() => {
    const scopes = ['.bs-tools button', '.empty-btns button'];
    for (const sc of scopes) {
      const b = [...document.querySelectorAll(sc)].find((x) => (x.textContent || '').includes('导入本地书'));
      if (b) { b.click(); return sc; }
    }
    return 'not-found';
  })()`);
  check(openImport !== 'not-found', `点开导入入口（命中 ${openImport}）`);
  await waitFor(async () => evaluate(`!!document.querySelector('.ats-panel')`));
  await setFiles('.ats-panel input[type=file]', [TXT]);
  await waitFor(async () => evaluate(`document.querySelectorAll('.imp-item').length === 1`));
  check((await clickText('.ats-foot .btn.primary', '导入')) === 'ok', '点「导入」');
  const seeded = await waitFor(async () => {
    const b = await serverBooks();
    return b.length === 1 ? b : null;
  });
  check(!!seeded, `服务端有 1 本书（${(await serverBooks()).map((b) => b.name).join('、')}）`);
  const bk = (seeded ?? [])[0];
  check(bk?.origin === 'loc_book', `是本地书（origin=${bk?.origin}）`);

  /* ===== A. 封面点击 = 「继续」 ===== */
  console.log('\n【A. 点封面 ⇒ 与「▶ 继续」等价（用户 Add 1）】');
  await nav('#/shelf', 4200);
  const hasCard = await waitFor(async () => evaluate(
    `[...document.querySelectorAll('.book-card')].some((c) => (c.textContent || '').includes('点我封面'))`,
  ));
  check(!!hasCard, '书架上出现该书卡片');

  // A0 防空转基线：先用**浮层里的「▶ 开始」按钮**打开，拿到「本该进的章」
  const btnOk = await clickText('.book-card .cover-btn.primary', '开始|继续');
  check(btnOk === 'ok', '点浮层里的「▶ 开始」按钮');
  // ⚠️ 必须等**目录加载完**，不能只看浮层出现 —— 浮层是先渲染的，detail/chapters 后到。
  //   早抓一次会拿到 chapterIdx=-1 / 0 章，后面所有「同一章」断言都会变成永真。
  const viaBtn = await waitFor(async () => {
    const s = await readerState();
    return s.open && (s.chapterCount ?? 0) > 0 ? s : null;
  }, 25_000);
  check(!!viaBtn, `★ 防空转：按钮能打开阅读器且目录已到（书名「${viaBtn?.book}」）`);
  // ★★ 判据设计：「点封面 = 点继续」这句话的正确验法是**比对两条路径的结果**，
  //   而不是「我以为它该进第几章」—— 后者会把「我预设错了」误报成「代码坏了」。
  const sig = (s) => JSON.stringify({
    book: s?.book ?? null, idx: s?.chapterIdx ?? null, count: s?.chapterCount ?? null,
  });
  check((viaBtn?.chapterCount ?? 0) > 0, `按钮路径取到目录（${viaBtn?.chapterCount} 章：${JSON.stringify(viaBtn?.chapterTitles)}）`);
  await closeReader();

  // A1 主体：点封面**本体**（真实鼠标事件）
  const c = await posterCenter();
  check(!!c && c.w > 40, `封面有可点尺寸（宽 ${c?.w}px）`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', {
      type, x: c.x, y: c.y, button: 'left', clickCount: 1, buttons: type === 'mousePressed' ? 1 : 0,
    });
  }
  const viaPoster = await waitFor(async () => {
    const s = await readerState();
    return s.open && (s.chapterCount ?? 0) > 0 ? s : null;
  }, 25_000);
  check(!!viaPoster, `★ 点封面本体打开了阅读器且目录已到（书名「${viaPoster?.book}」）`);
  check(viaPoster?.book === viaBtn?.book, `★ 与「开始」按钮进的是**同一本书**（${viaBtn?.book} vs ${viaPoster?.book}）`);
  check(sig(viaPoster) === sig(viaBtn),
    `★ 与「开始」按钮进的是**同一本书的同一章**（章序号 ${viaBtn?.chapterIdx} vs ${viaPoster?.chapterIdx}，共 ${viaBtn?.chapterCount} 章）`);

  // 独立佐证：封面点击走的是**同一个 handler**（不是碰巧也打开了浮层）——
  // 翻一章后封面点击应当也从同一章出发。
  await clickText('.se-body button', '下一章');
  const idxAfter = await waitFor(async () => {
    const s = await readerState();
    return s.chapterIdx === (viaBtn?.chapterIdx ?? 0) + 1 ? s : null;
  }, 12_000);
  check(!!idxAfter, `封面点开后能正常翻章（章序号 ${viaBtn?.chapterIdx} → ${idxAfter?.chapterIdx}）`);
  await closeReader();

  // A2 语义：title 提示写了「点封面…」
  const ttl = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.book-card')].find((c) => (c.textContent || '').includes('点我封面'));
    return (card?.querySelector('.poster')?.getAttribute('title') || '').trim();
  })()`);
  check(/点封面(继续|开始)阅读?/.test(ttl), `封面 title 说明了行为（实得「${ttl}」）`);

  /* ===== B. 角标不挡点击 ===== */
  console.log('\n【B. 未读角标 / 进度条不吃掉点击】');
  const badge = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.book-card')].find((c) => (c.textContent || '').includes('点我封面'));
    for (const sel of ['.pc-unread', '.pc-prog']) {
      const el = card?.querySelector(sel);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          return { sel, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        }
      }
    }
    return null;
  })()`);
  if (!badge) {
    check(true, `（本次无可见角标/进度条，跳过 —— 未开始阅读时未读数为 0 是预期）`);
  } else {
    const pe = await evaluate(`(() => {
      const card = [...document.querySelectorAll('.book-card')].find((c) => (c.textContent || '').includes('点我封面'));
      const el = card?.querySelector(${JSON.stringify(badge.sel)});
      return el ? getComputedStyle(el).pointerEvents : 'missing';
    })()`);
    check(pe === 'none', `★ ${badge.sel} 的 pointer-events = none（实得 ${pe}）`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: badge.x, y: badge.y, button: 'left', clickCount: 1, buttons: type === 'mousePressed' ? 1 : 0 });
    }
    const s = await waitFor(async () => {
      const st = await readerState();
      return st.open ? st : null;
    }, 15_000);
    check(!!s, `★ 点在 ${badge.sel} 上也能进阅读（书名「${s?.book}」）`);
    await closeReader();
  }

  /* ===== C. 管理模式不回归 ===== */
  console.log('\n【C. 管理模式：点封面 = 选中，不打开阅读器】');
  await clickText('.bm-btn', '管理|完成|退出');
  await sleep(600);
  const inManage = await evaluate(`!!document.querySelector('.book-card .pc-check')`);
  check(inManage, '已进入管理模式（出现复选框）');
  const c2 = await posterCenter();
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: c2.x, y: c2.y, button: 'left', clickCount: 1, buttons: type === 'mousePressed' ? 1 : 0 });
  }
  await sleep(800);
  const selCount = await evaluate(`document.querySelectorAll('.book-card.sel').length`);
  check(selCount === 1, `★ 点封面选中了 1 张卡（实得 ${selCount}）—— 只切一次，没有被冒泡 toggle 两次`);
  check(!(await readerState()).open, '★ 管理模式下点封面**没有**打开阅读器');
  const ttlManage = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.book-card')].find((c) => (c.textContent || '').includes('点我封面'));
    return (card?.querySelector('.poster')?.getAttribute('title') || '').trim();
  })()`);
  check(/选中/.test(ttlManage), `title 切到管理模式语义（实得「${ttlManage}」）`);

  // 退出管理模式
  await clickText('.bm-btn', '管理|完成|退出');
  await sleep(600);
  check(!(await evaluate(`!!document.querySelector('.book-card .pc-check')`)), '已退出管理模式');

  /* ===== D. 封面下方文字不点 ===== */
  console.log('\n【D. 点书名/作者（封面下方）不进阅读】');
  const nm = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.book-card')].find((c) => (c.textContent || '').includes('点我封面'));
    const el = card?.querySelector('.nm');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  if (!nm) {
    check(true, '（该卡片没有 `.nm` 文字行，跳过）');
  } else {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: nm.x, y: nm.y, button: 'left', clickCount: 1, buttons: type === 'mousePressed' ? 1 : 0 });
    }
    await sleep(1200);
    check(!(await readerState()).open, '★ 点书名不打开阅读器（本轮只覆盖封面，避免与拖拽排序/选文本冲突）');
  }

  /* ===== E. #204 本体：换自定义封面 ===== */
  console.log('\n【E. #204：换自定义封面（上传 / URL / 清除）】');
  const openCover = await evaluate(`(() => {
    const card = [...document.querySelectorAll('.book-card')].find((c) => (c.textContent || '').includes('点我封面'));
    const b = card?.querySelector('[data-cover-open]');
    if (!b) return 'not-found';
    b.click();
    return 'ok';
  })()`);
  check(openCover === 'ok', '封面浮层里有「🖼 换封面」入口');
  const dlgOpen = await waitFor(async () => evaluate(`!!document.querySelector('[data-cover-editor]')`));
  check(!!dlgOpen, '「换封面」对话框打开');
  const dlg = await evaluate(`(() => {
    const p = document.querySelector('[data-cover-editor]');
    if (!p) return { err: 'no panel' };
    return {
      title: (p.querySelector('.ce-head strong')?.textContent || '').trim(),
      cur: (p.querySelector('.ce-cur')?.textContent || '').replace(/\\s+/g, ' ').trim(),
      hasPick: !!p.querySelector('[data-cover-pick]'),
      hasFile: !!p.querySelector('[data-cover-file]'),
      hasUrl: !!p.querySelector('[data-cover-url]'),
      hasClear: !!p.querySelector('[data-cover-clear]'),
      clearDisabled: p.querySelector('[data-cover-clear]')?.disabled ?? null,
      accept: p.querySelector('[data-cover-file]')?.getAttribute('accept') || '',
    };
  })()`);
  check(dlg.title === '换封面', `对话框标题 = 换封面（实得「${dlg.title}」）`);
  check(/源封面/.test(dlg.cur ?? ''), `初始状态说明是「源封面」（实得「${dlg.cur}」）`);
  check(dlg.hasPick === true && dlg.hasFile === true, '有「选本地图片」+ 隐藏的 file input');
  check(dlg.hasUrl === true, '有「图片地址」输入框');
  check(/image\/png/.test(dlg.accept), `accept 含 png（实得「${dlg.accept}」）`);
  check(dlg.clearDisabled === true, '★ 没有自定义封面时「清除」是禁用的（不该给一个无效操作）');

  // E1 上传：造一张**真 PNG**（1x1 透明，用 base64 写死，不依赖 canvas —— 无头下 canvas 也可能有差异）
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  const coverPath = path.join(FIX, 'mycover.png');
  fs.writeFileSync(coverPath, PNG);
  await setFiles('[data-cover-file]', [coverPath]);
  const afterUp = await waitFor(async () => {
    const one = (await serverBooks())[0];
    return one?.customCoverUrl ? one : null;
  }, 20_000);
  check(!!afterUp, `★ 上传后服务端有 customCoverUrl（${afterUp?.customCoverUrl}）`);
  check((afterUp?.customCoverUrl ?? '').startsWith('/api/blobs/'), '指向同源 blob 路径');
  const blobUrl = afterUp?.customCoverUrl ?? '';
  if (blobUrl) {
    const blobResp = await fetch(`${APP}${blobUrl}`);
    const blobBuf = Buffer.from(await blobResp.arrayBuffer());
    check(blobResp.status === 200, `blob 可回读（HTTP ${blobResp.status}，content-type=${blobResp.headers.get('content-type')}）`);
    check(blobResp.headers.get('content-type') === 'image/png', 'content-type 是上传时记的类型（不是猜的）');
    check(blobBuf.equals(PNG), `★ 回读的字节与上传的**完全一致**（${blobBuf.length} vs ${PNG.length}）`);
  }
  // 书架上确实换了：封面 img 的 src 指向 blob
  const shownSrc = await waitFor(async () => {
    const v = await evaluate(`(() => {
      const card = [...document.querySelectorAll('.book-card')].find((c) => (c.textContent || '').includes('点我封面'));
      const img = card?.querySelector('.poster img');
      return img ? (img.getAttribute('src') || '') : '';
    })()`);
    return v?.includes('/api/blobs/') ? v : null;
  }, 15_000);
  check(!!shownSrc, `★ 书架封面已换成自定义图（src=${shownSrc}）`);

  // ★ 防空转：自定义封面**优先于**源封面（displayCover 的顺序），不是碰巧 src 变了
  //   （从 localStorage 读：store 的 `shelf` 是内部 ref，没在 store return 里暴露）
  const priority = await evaluate(`(() => {
    const list = JSON.parse(localStorage.getItem('yuedu-bookshelf') || '[]');
    const b = list.find((x) => (x.title || '').includes('点我封面'));
    return { cover: b?.cover ?? null, custom: b?.customCoverUrl ?? null, persisted: b?.persistedCoverUrl ?? null };
  })()`);
  check(!!priority.custom, `前端 ShelfBook 透传了 customCoverUrl（${priority.custom}）`);
  check((priority.cover ?? '').includes('/api/blobs/'), `★ cover 字段走的是 displayCover 结果（${priority.cover}）`);

  // E2 进度没被冲掉（这是「必须走专用端点」的原因）
  const prog = (await serverBooks())[0];
  check(typeof prog?.durChapterIndex === 'number', `换封面后阅读进度字段仍在（durChapterIndex=${prog?.durChapterIndex}）`);

  // E3 清除
  await evaluate(`(() => { const b = document.querySelector('[data-cover-clear]'); if (b) b.click(); })()`);
  const cleared = await waitFor(async () => {
    const one = (await serverBooks())[0];
    return one && !one.customCoverUrl ? one : null;
  }, 15_000);
  check(!!cleared, '★ 清除后 customCoverUrl 变 null（回落源封面）');
  const progAfter = (await serverBooks())[0];
  check(progAfter?.durChapterIndex === prog?.durChapterIndex, `★ 清除也没冲掉阅读进度（${prog?.durChapterIndex} → ${progAfter?.durChapterIndex}）`);
  // ★ 清除后对话框**必须还在** —— 之前 `v-if="coverEditBook"` + hydrateShelf 会让它当场消失，
  //   用户刚点「清除」框就没了、没法接着操作。
  await sleep(1200);
  check(await evaluate(`!!document.querySelector('[data-cover-editor]')`), '★ 清除后对话框仍然打开（可以接着操作）');
  const clearNowDisabled = await evaluate(`document.querySelector('[data-cover-clear]')?.disabled ?? null`);
  check(clearNowDisabled === true, '★ 清除后「清除」按钮变禁用（已无可清除的自定义封面）');
  const curText = await evaluate(`(document.querySelector('.ce-cur')?.textContent || '').replace(/\\s+/g, ' ').trim()`);
  check(/源封面/.test(curText), `★ 状态说明切回「源封面」（实得「${curText}」）`);

  // E4 类型白名单：非图片必须被拒（前端 + 服务端都挡）
  const notImg = path.join(FIX, 'notimage.txt');
  fs.writeFileSync(notImg, 'hello', 'utf8');
  // ⚠️ 不用先点「选本地图片」：`DOM.setFileInputFiles` 直接塞文件并派发 change，
  //   点了反而会开系统文件框（无头下无害，但多一步不确定性）。
  await setFiles('[data-cover-file]', [notImg]);
  const rejected = await waitFor(async () => {
    const v = await evaluate(`(document.querySelector('[data-cover-err]')?.textContent || '').trim()`);
    return v || null;
  }, 10_000);
  check(!!rejected && /不是图片/.test(rejected), `★ 非图片被前端挡下并给出可读原因（实得「${rejected}」）`);
  check(!(await serverBooks())[0]?.customCoverUrl, '★ 服务端没被写脏（customCoverUrl 仍为 null）');

  // E5 非法 URL 协议
  await evaluate(`(() => {
    const i = document.querySelector('[data-cover-url]');
    if (!i) return;
    i.value = 'javascript:alert(1)';
    i.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await evaluate(`(() => { const b = document.querySelector('[data-cover-apply]'); if (b) b.click(); })()`);
  const badUrl = await waitFor(async () => {
    const v = await evaluate(`(document.querySelector('[data-cover-err]')?.textContent || '').trim()`);
    return v || null;
  }, 10_000);
  check(!!badUrl && /只支持/.test(badUrl), `★ javascript: 被拒（实得「${badUrl}」）`);

  // E6 合法的 http URL 应写入
  const okUrl = 'https://example.com/cover.jpg';
  await evaluate(`(() => {
    const i = document.querySelector('[data-cover-url]');
    i.value = ${JSON.stringify(okUrl)};
    i.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await evaluate(`(() => { const b = document.querySelector('[data-cover-apply]'); if (b) b.click(); })()`);
  const setUrl = await waitFor(async () => {
    const one = (await serverBooks())[0];
    return one?.customCoverUrl === okUrl ? one : null;
  }, 15_000);
  check(!!setUrl, `★ 合法 http 地址写入成功（customCoverUrl=${(await serverBooks())[0]?.customCoverUrl}）`);

  await evaluate(`(() => { const b = document.querySelector('[data-cover-cancel]'); if (b) b.click(); })()`);
  await sleep(500);
  check(!(await evaluate(`!!document.querySelector('[data-cover-editor]')`)), '「关闭」能关掉对话框');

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

function boot() { return Date.now(); }
