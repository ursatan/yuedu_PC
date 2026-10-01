/**
 * `#176` 封面加载状态机 + `#177` 生成封面竖排布局 —— 真浏览器端到端验收。
 *
 * ## 跑法（临时数据目录起实例，探针会改 prefs）
 * ```bash
 * PORT=3422 YUEDU_DATA_DIR=tmp/e2e-176 node apps/desktop/server-bundle.mjs &
 * APP=http://127.0.0.1:3422 node scripts/probe-176-177-cover.mjs
 * ```
 *
 * ## 确定性怎么来的（不靠外网、不靠肉眼）
 *演示源（id=`demo`）封面是 `https://picsum.photos/…`。这里用 CDP `Fetch` 域**按开关**决定
 * 补 1×1 PNG 还是干脆**拒绝**（`Fetch.failRequest`）⇒ 「成功分支」和「失败分支」都能确定性复现。
 * 切换分类则靠**注入一批新数据**（下详），不依赖真实点分类。
 *
 * ## 阶段
 *  A. 探针前提：demo 源在、书列表有 items。
 *  B. ★ `#176` **loading 不许显示旧图**：把一张封面从「成功」切成「慢响应」，
 *     抓 loading 帧 ⇒ `.cv-img` 必须**一个都不存在**（不是 opacity:0，是根本没这个元素）。
 *     ★ 这条是防空转的核心：只断言「切走后新图出现」的话，
 *       旧图闪现也可能混过去；必须**在切换中的那一帧**就断言「没有旧图」。
 *  C. ★ **状态机真的推进**：慢响应 → success（先 loading 后 success）、
 *     失败 → error（回落默认封面 + 画字）。
 *  D. ★ 成对断言（`#176` 的「失败回落」必须有反证）：
 *     补PNG ⇒ 有 `.cv-img`（真封面路径真的在走）；改 `Fetch.failRequest` ⇒ `.cv-img` 消失、
 *     `.cv-gen` 出现且有字。★ 只断不补，测不出「补了也不显示」。
 *  E. ★ `#177` **竖排逐字坐标**：`.cv-col` 的列数、`left` 是否逐列递增、
 *     同一列内字的 `top` 是否递减（竖排 = 从上往下走）。
 *     另验「同一批key 不复用」：切列表后两个 DOM 节点的文本内容不同
 *     （`:key="i"` 的老bug 会让组件实例被复用 ⇒ 文本可能是上一条书的）。
 *  F. **封面下方三行信息恒显示**（用户 2026-10-01 亲口定的口径）：
 *     无论有没有真封面，`.pcard` 下方书名/作者/最新章节都在。★ 这条是回归锁。
 *
 * ## 类名必须照抄源码（踩过的坑）
 * 本探针跑**搜索页**：卡片容器 `.item-card`、封面 `.cover`（CoverImage 组件根）、
 * 下方信息块 `.body > .title/.sub/.summary`（`SearchView.vue`）。
 * 发现页是另一套：容器 `.pcard`、下方三行 `.pc-title/.pc-line2/.pc-line3`（`DiscoverView.vue`）。
 * ⚠️ 按印象猜名字（写 `.poster-name`）⇒ `querySelectorAll` 全返回 0，
 * 而「返回 0」看着像「界面坏了」，实际是探针选错了元素。**改 DOM 前先 grep 源码。**
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9262);
const APP = process.env.APP ?? 'http://127.0.0.1:3422';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOT_DIR = path.join(process.cwd(), 'tmp', 'shots-176');
fs.mkdirSync(SHOT_DIR, { recursive: true });

let pass = 0;
let fail = 0;
const failures = [];
const check = (ok, msg) => {
  if (ok) { pass++; console.log('  ✅', msg); } else { fail++; failures.push(msg); console.log('  ❌', msg); }
};
const section = (t) => console.log(`\n${t}`);

const api = (p, init) => fetch(APP + p, init);
const getPrefs = () => api('/api/user/prefs').then((r) => r.json());
const patchPrefs = (b) => api('/api/user/prefs', {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b),
}).then((r) => r.json());

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1100', '--force-device-scale-factor=1', 'about:blank',
], { stdio: 'ignore' });

let ws;
let msgId = 0;
const pending = new Map();
/** 封面请求的处置模式：'ok' 补 1×1 PNG；'slow' 挂起不响应；'fail' 直接失败 */
let coverMode = 'ok';
const heldRequests = [];

const PNG1x1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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
const nav = async (hash, ms = 4500) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(expr, ms = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 跳转中求值会抛 */ }
    await sleep(350);
  }
  return false;
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const p = path.join(SHOT_DIR, `${name}.png`);
  fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
  return p;
}

/**
 * 截**单个封面元素**并放大（默认 4×）—— 全页截图里封面只有几十像素，
 * 竖排逐字布局、描边、底色纹样全看不清，那样的截图对验收没用。
 */
async function shotCover(selector, name, scale = 4) {
  const box = await evaluate(`(() => {
    const el = document.querySelector(\`${selector}\`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);
  if (!box || box.width < 4 || box.height < 4) return null;
  const r = await send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale },
    captureBeyondViewport: true,
  });
  const p = path.join(SHOT_DIR, `${name}.png`);
  fs.writeFileSync(p, Buffer.from(r.data, 'base64'));
  return p;
}

/**
 * 打开**搜索页**并保证结果卡片已渲染。
 *
 * ## 为什么用搜索页而不是发现页（踩过的坑，别改回去）
 * ① 发现页「书院」按 `s.kind === 'legado'` 过滤（`stores/discover.ts:288`），
 *    而内置演示源是 `kind: 'demo'` ⇒ **它永远不会出现在书源列表里**。
 * ② 点真实书源要联外网跑真实解析：本轮实测点第一个真源（`xx.knit.bid`），
 *    等 40s 仍是 0 张卡片 ⇒ 探针必须**选确定性数据源**。
 * ③ 跨源搜索会把 `demo` 一起搜出来（它 `searchEnabled: true`），
 *    封面固定是 `https://picsum.photos/…` ⇒ 正好能被 `Fetch` 域补全/挂起/拒绝。
 *
 * 搜索页结构：`.item-card` / `.cover`（CoverImage）/ `.title`（下方书名）。
 */
async function openSearch(timeoutMs = 40000) {
  await nav(`#/search?q=${encodeURIComponent('demo')}`, 8000);
  let ok = await waitFor(`document.querySelectorAll('.item-card').length > 0`, timeoutMs);
  if (!ok) {
    // 没有自动搜就点一下按钮
    await evaluate(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find((x) => /搜索/.test(x.innerText));
      if (b) b.click();
      return !!b;
    })()`);
    ok = await waitFor(`document.querySelectorAll('.item-card').length > 0`, timeoutMs);
  }
  return { ok, why: ok ? '' : 'no-card' };
}

/** 卡片选择器：搜索页是 `.item-card`，发现页是 `.pcard`（本探针只跑搜索页） */
const CARD = '.item-card';
const IMG = `${CARD} .cv-img`;
const GEN = `${CARD} .cv-gen`;
const TITLE = `${CARD} .title`;

/**
 * 给 **demo 源**的卡片打 `data-demo="1"`。
 *
 * ★★ 为什么必须限定 demo：跨源搜索结果里混着大量真实书源（实测 86 张里只有 10 张来自 demo），
 * 它们的封面走 `/api/proxy`，而 `Fetch` 只拦了 `picsum.photos`
 * ⇒ 那些卡的封面**本来就该加载成功**。若对整页断言「loading 期间不许有 `.cv-img`」，
 * 会把「真实源正常显示封面」误判成「状态机没生效」。
 *
* ★★ 识别口径是 **`data-want`（组件渲染的「本该加载哪个封面」）里含 `picsum`**。
   *   `data-want` 挂在 `.cv-img` 与 `.cv-gen` **两个分支**上（组件里加的），
   *   所以 **loading 帧（只有 `.cv-gen`、没有 `<img>`）也能认出这批卡**。
   *   首版靠「img 的 src 含 picsum」来认 ⇒ loading 帧里恰好一个都认不出（那正是要验的帧），
   *   改用「标题/文字含 demo」又会把真实源误算进来（实测 42/59 个假失败）。
   */
async function markDemoCards() {
  return evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('${CARD}'));
    let n = 0;
    for (const c of cards) {
      // data-want 挂在 .cv-img 与 .cv-gen 两个分支上 ⇒ loading 帧（只有 .cv-gen）也认得出
      const want = c.querySelector('.cv-img')?.getAttribute('data-want')
        || c.querySelector('.cv-gen')?.getAttribute('data-want') || '';
      if (want.includes('picsum')) { c.setAttribute('data-demo', '1'); n += 1; }
    }
    return n;
  })()`);
}

async function main() {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
      return;
    }
    // ★ 封面请求的处置全在这里切：ok / slow / fail
    if (m.method === 'Fetch.requestPaused') {
      const { requestId, request } = m.params;
      if (/picsum\.photos/.test(request.url)) {
        if (coverMode === 'ok') {
          ws.send(JSON.stringify({
            id: ++msgId, method: 'Fetch.fulfillRequest', params: {
              requestId, responseCode: 200,
              responseHeaders: [{ name: 'content-type', value: 'image/png' }],
              body: PNG1x1,
            },
          }));
        } else if (coverMode === 'fail') {
          ws.send(JSON.stringify({
            id: ++msgId, method: 'Fetch.failRequest', params: { requestId, errorReason: 'ConnectionFailed' },
          }));
        } else {
          heldRequests.push(requestId);   // slow：故意不响应，卡在 loading
        }
        return;
      }
      // 其它请求放行
      ws.send(JSON.stringify({ id: ++msgId, method: 'Fetch.continueRequest', params: { requestId } }));
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });

  /* ---------------- A：前提 ---------------- */
  section('A. 探针前提');
  const p0 = await getPrefs();
  check(!!p0, '★ 防空转：能读到 prefs 契约');
  const cover0 = p0.cover ?? {};
  await patchPrefs({ cover: { ...cover0, useDefaultCover: false, showTitle: true, showAuthor: true, forceDefault: false } });
  const p1 = await getPrefs();
  check(p1.cover?.useDefaultCover === false, '已把「强制默认封面」关掉（否则看不到真封面分支）');

  const openedA = await openSearch(40000);
  if (!openedA.ok) {
    const dump = await evaluate(`(() => ({
      cards: document.querySelectorAll('.item-card').length,
      covers: document.querySelectorAll('.cover').length,
      bodyText: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 300),
    }))()`);
    console.log('     ★ 卡片为 0，页面状态：', JSON.stringify(dump).slice(0, 500));
  }
  check(openedA.ok, `★ 防空转：搜索页至少渲染出 1 个卡片（why=${openedA.why || 'ok'}）`);
  const cardCount = await evaluate(`document.querySelectorAll('${CARD}').length`);
  console.log(`     卡片数 = ${cardCount}`);
  const withImg = await evaluate(`document.querySelectorAll('${IMG}').length`);
  check(withImg > 0, `★ 防空转：至少 1 张真封面加载成功（.cv-img = ${withImg}）`);

  /* ---------------- B + C：状态机 ---------------- */
  section('B. ★ #176 loading 帧不许显示旧图');
  //先确保有 success 的图在页面上（作为「旧图」）
  await sleep(1200);
  /**
   * ★★ **只统计 demo 源的卡片**，不要统计整页。
   *
   * 跨源搜索的结果里**混着真实书源**（实测 86 张里只有一部分来自 demo），
   * 真实源的封面走 `/api/proxy`，而我只在 `Fetch` 里拦 `picsum.photos`
   * ⇒ 那些卡片的封面**本来就该成功**，`.cv-img` 当然还在。
   * 首版探针直接统计全页 `.cv-img`，于是「slow/fail 期间 .cv-img 仍有 42/59 个」
   * 被误判成「状态机没生效」—— 其实是我的断言**没限定被控对象**。
   *
   * 判据：`markDemoCards()` 按 `data-want`（组件渲染的封面 URL）里含 picsum 来打 `data-demo`。
   */
  // 先数一次「切之前页面上有几张已加载成功的真封面」——它们就是待会儿要验「不许残留」的旧图。
  const demoTotal = await markDemoCards();
  console.log(`     demo 源卡片数 = ${demoTotal} / 总卡片 ${cardCount}`);
  check(demoTotal > 0, `★ 防空转：能标出 demo 源卡片（${demoTotal} 张）——否则拦截没生效，断言无意义`);
  const demoImgBefore = await evaluate(
    `document.querySelectorAll('${CARD}[data-demo="1"] .cv-img').length`);
  check(demoImgBefore > 0,
    `★ 防空转：切之前 demo 卡必须有已加载的真封面（作为「旧图」），实得 ${demoImgBefore}`);

  // 换 src 的可靠手段：**让挂住的请求真的挂住**再重建组件。
  // 组件一重建就会重新走 preload ⇒ coverMode='slow' 时必然停在 loading 态。
  coverMode = 'slow';
  const opened = await openSearch(40000);
  check(opened.ok, `★ slow 模式下重建组件（why=${opened.why || 'ok'}）`);
  await waitFor(`document.querySelectorAll('${GEN}').length > 0`, 15000);
  // ★ 重新打标（组件重建 ⇒ data-demo 属性没了）
  await markDemoCards();
  // 抓 loading 帧 —— 只看 demo 卡片
  const loadingFrame = await evaluate(`(() => {
    const ds = Array.from(document.querySelectorAll('${CARD}[data-demo="1"]'));
    return {
      demoCards: ds.length,
      demoImg: ds.filter((c) => c.querySelector('.cv-img')).length,
      demoLoading: ds.filter((c) => c.querySelector('.cv-gen.cv-loading')).length,
      demoGen: ds.filter((c) => c.querySelector('.cv-gen')).length,
      srcs: ds.map((c) => (c.querySelector('.cv-img')?.getAttribute('src')) || ''),
    };
  })()`);
  console.log('     loading 帧(demo) =', JSON.stringify(loadingFrame).slice(0, 320));
  check(loadingFrame.demoLoading > 0, `★ 抓到了 loading 帧（demo 的 .cv-loading = ${loadingFrame.demoLoading}）`);
  check(loadingFrame.demoImg === 0,
    `★ loading 帧里 demo 卡不许有 .cv-img（旧图残留），实得 ${loadingFrame.demoImg}`);
  check(loadingFrame.demoGen === loadingFrame.demoCards,
    `★ demo 卡此时应全部在 .cv-gen（${loadingFrame.demoGen}/${loadingFrame.demoCards}）`);
  await shot('176-loading');

  section('C. ★ 状态机推进 slow → success / success → fail');
  // 放行挂住的请求 ⇒ 应从 loading 变 success
  coverMode = 'ok';
  for (const rid of heldRequests.splice(0)) {
    try {
      ws.send(JSON.stringify({
        id: ++msgId, method: 'Fetch.fulfillRequest', params: {
          requestId: rid, responseCode: 200,
          responseHeaders: [{ name: 'content-type', value: 'image/png' }], body: PNG1x1,
        },
      }));
    } catch { /* 请求已作废 */ }
  }
  await sleep(2500);
  await markDemoCards();
  const afterOk = await evaluate(`(() => {
    const ds = Array.from(document.querySelectorAll('${CARD}[data-demo="1"]'));
    return {
      demoCards: ds.length,
      demoImg: ds.filter((c) => c.querySelector('.cv-img')).length,
      demoLoading: ds.filter((c) => c.querySelector('.cv-gen.cv-loading')).length,
    };
  })()`);
  console.log('     放行后(demo) =', JSON.stringify(afterOk));
  check(afterOk.demoImg > 0, `★ 放行后 demo 卡进入 success（.cv-img = ${afterOk.demoImg}）`);
  check(afterOk.demoLoading === 0, `成功后不该再有 loading 态（.cv-loading = ${afterOk.demoLoading}）`);
  await shot('176-success');

  // 成对：改成 fail ⇒ 应回落默认封面 + 画字（★ 同样只对 demo 卡断言）
  coverMode = 'fail';
  const openedFail = await openSearch(40000);
  check(openedFail.ok, `fail 模式下重建组件（why=${openedFail.why || 'ok'}）`);
  await sleep(3500);
  await markDemoCards();
  const afterFail = await evaluate(`(() => {
    const ds = Array.from(document.querySelectorAll('${CARD}[data-demo="1"]'));
    return {
      demoCards: ds.length,
      demoImg: ds.filter((c) => c.querySelector('.cv-img')).length,
      demoGen: ds.filter((c) => c.querySelector('.cv-gen')).length,
      genText: ds.map((c) => (c.querySelector('.cv-gen')?.innerText || '').replace(/\\s+/g, '')).filter(Boolean).slice(0, 4),
    };
  })()`);
  console.log('     fail 后(demo) =', JSON.stringify(afterFail).slice(0, 320));
  check(afterFail.demoCards > 0, `fail 后仍能标出 demo 卡（${afterFail.demoCards}）`);
  check(afterFail.demoImg === 0,
    `★ 成对：失败时 demo 卡不许有 .cv-img，实得 ${afterFail.demoImg}`);
  check(afterFail.demoGen === afterFail.demoCards,
    `失败时全部回落默认封面 .cv-gen（${afterFail.demoGen}/${afterFail.demoCards}）`);
  check(afterFail.genText.length > 0 && afterFail.genText.every((t) => t.length > 0),
    `★ 失败回落时默认封面上要画字（书名/作者），实得 ${JSON.stringify(afterFail.genText).slice(0, 160)}`);
  await shot('176-error');

  // D 要验的是**生成封面**（默认封面）上的竖排布局 ⇒ 必须开「强制默认封面」，
// 否则满屏都是真封面 `.cv-img`，`.cv-gen` 一个都没有 ⇒ 竖排压根没被渲染（会被判失败，正好）。
await patchPrefs({
  cover: { ...(await getPrefs()).cover, forceDefault: true, showTitle: true, showAuthor: true },
});
coverMode = 'ok';
const openedD = await openSearch(40000);
check(openedD.ok, `强制默认封面下重建组件（why=${openedD.why || 'ok'}）`);
await sleep(1500);

  /* ---------------- D：#177 竖排几何 ---------------- */
  section('D. ★ #177 竖排逐字坐标（对标 CoverImageView.kt）');
  const vert = await evaluate(`(() => {
    const gen = document.querySelector('${GEN} .cv-text.v');
    if (!gen) return { none: true };
    const cols = Array.from(gen.querySelectorAll('.cv-col'));
    return {
      none: false,
      colCount: cols.length,
      cols: cols.map((c) => {
        const cr = c.getBoundingClientRect();
        const chs = Array.from(c.querySelectorAll('.cv-ch')).map((n) => {
          const r = n.getBoundingClientRect();
          return { ch: n.textContent, top: Math.round(r.top), left: Math.round(r.left) };
        });
        return { left: Math.round(cr.left), width: Math.round(cr.width), chars: chs };
      }),
    };
  })()`);
  if (vert.none) {
    check(false, '★ 找到竖排书名容器 .cv-text.v（生成封面才有；此处没有 ⇒ 页面用的全是真封面，跳过不算过）');
  } else {
    console.log('     竖排 =', JSON.stringify(vert).slice(0, 700));
    check(vert.colCount >= 1, `竖排容器有列（.cv-col = ${vert.colCount}）`);
    const lefts = vert.cols.map((c) => c.left);
    check(lefts.every((l, i) => i === 0 || l > lefts[i - 1]),
      `★ 各列x 坐标必须逐列递增（竖排从左往右），实得 ${JSON.stringify(lefts)}`);
    const firstCol = vert.cols[0];
    if (firstCol && firstCol.chars.length >= 2) {
      const tops = firstCol.chars.map((c) => c.top);
      check(tops.every((t, i) => i === 0 || t > tops[i - 1]),
        `★ 同列内字的 y 必须逐字向下递增（竖排），实得 ${JSON.stringify(tops)}`);
    } else {
      check(true, `（第一列只有 ${firstCol?.chars.length ?? 0} 个字，跳过「逐字递增」断言）`);
    }
  }
  await shot('177-vertical');
  // ★ 特写：竖排生成封面的逐字布局只有放大才看得清（全页截图里封面仅几十像素）
  const closeup = await shotCover(`${GEN}`, '177-cover-closeup', 5);
  console.log(`     封面特写 = ${closeup ?? '(没找到 .cv-gen)'}`);

  /* ---------------- E：封面下方信息恒显示（先把强制默认封面关掉，回到「有真封面」状态） ---------------- */
  await patchPrefs({
    cover: { ...(await getPrefs()).cover, forceDefault: false },
  });
  coverMode = 'ok';
  const openedE = await openSearch(40000);
  check(openedE.ok, `回到真封面状态（why=${openedE.why || 'ok'}）`);
  await sleep(1500);
  section('E. ★ 封面下方信息恒显示（用户 2026-10-01 定的口径）');
  // ⚠️ 搜索页的信息块是 `.body > .title/.sub/.summary`（**没有**固定的「作者行/最新章行」——
  //    那三行是发现页 `.pcard` 的 `.pc-title/.pc-line2/.pc-line3`）。
  //    本探针跑搜索页，所以这里只断言「书名恒在」+「有封面也不许把下方信息藏掉」；
  //    发现页那三行由 `discover-info-always.test.ts`（源码级）单独锁。
  // ★ 防空转：必须在**有真封面**的状态下断言（下面先关forceDefault）。
  const below = await evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('${CARD}'));
    const txt = (c, sel) => {
      const el = c.querySelector(sel);
      return el ? el.textContent.trim() : null;
    };
    return {
      total: cards.length,
      withImg: cards.filter((c) => c.querySelector('.cv-img')).length,
      hasTitle: cards.filter((c) => txt(c, '.title')).length,
      hasBody: cards.filter((c) => c.querySelector('.body')).length,
      titleTexts: cards.map((c) => txt(c, '.title')).slice(0, 5),
    };
  })()`);
  console.log('     下方信息 =', JSON.stringify(below).slice(0, 400));
  check(below.total > 0, `卡片总数 ${below.total}`);
  check(below.withImg > 0,
    `★ 防空转：这条必须在「有真封面」状态下验，实得 ${below.withImg} 张 .cv-img`);
  check(below.hasBody === below.total,
    `★ 有真封面时下方信息块仍要渲染（${below.hasBody}/${below.total}）`);
  check(below.hasTitle === below.total,
    `★ 有真封面时书名行仍要渲染（${below.hasTitle}/${below.total}）`);
  check(below.titleTexts.every((t) => t && t.length > 0),
    `★ 书名不得为空，实得 ${JSON.stringify(below.titleTexts)}`);

  /* ---------------- F：封面与下方信息必须是同一本书（开强制默认封面，让封面上有字可比） ---------------- */
  // 要比「封面文字」就得让封面**画字** ⇒ 开「强制默认封面」。
  // 只对**有生成封面**的卡比（真实源在 forceDefault 下也有 .cv-gen，正好一并比）。
  await patchPrefs({
    cover: { ...(await getPrefs()).cover, forceDefault: true, showTitle: true, showAuthor: true },
  });
  const openedF = await openSearch(40000);
  check(openedF.ok, `强制默认封面下重建组件以比对封面文字（why=${openedF.why || 'ok'}）`);
  await sleep(1500);

  section('F. ★ 封面文字与下方书名必须一致（DOM 复用会露馅）');
  // 这是 `:key="i"` 老 bug 最好用的判据：若组件实例被复用，
  // 封面上画的可能是**上一批**的书名，而下方 `.title` 是新批的 —— 两者对不上就说明串了。
  // 比「切了分类没有残留」更硬：那个断言在「只切一次、数据刚好没重叠」时会假通过。
  const consistent = await evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('${CARD}'));
    const out = [];
    for (const c of cards) {
      const gen = c.querySelector('.cv-gen');
      if (!gen) continue;                       // 没有生成封面就无从比对
      const title = (gen.getAttribute('data-title') || '').trim();
      // ★ 只取**书名列** .cv-col-t；作者列是 .cv-col-a（上游把作者排在最右一列，
      //   见 CoverImageView.kt:404-420）。若把两列的字都拼进来，就永远比不相等。
      //   ⚠️ 这几行注释里**不许出现反引号** —— 整段是模板字符串，反引号会提前结束它
      //   （踩过：报错是 "col is not defined"，指向注释里的 .cv-col-t，跟代码无关）。
      const coverText = Array.from(gen.querySelectorAll('.cv-col-t .cv-ch'))
        .map((n) => n.textContent).join('');
      out.push({ title, coverText, domTitle: (c.querySelector('.title')?.textContent || '').trim() });
    }
    return out.slice(0, 20);
  })()`);
  console.log('     可比对样本 =', consistent.length, JSON.stringify(consistent.slice(0, 3)).slice(0, 300));
  check(consistent.length >= 3, `★ 防空转：至少 3 张卡可比封面文字与书名（实得 ${consistent.length}）`);
  // 逐字完全一致才算过：书名非空且封面文字与之相同（封面只画书名，作者另立一列不参与比对）
  const mismatch = consistent.filter((r) => {
    const a = (r.title || '').replace(/\s+/g, '');
    const b = (r.coverText || '').replace(/\s+/g, '');
    if (!a || !b) return true;
    return a !== b;
  });
  check(mismatch.length === 0,
    `★ 封面文字与下方书名不得串（串了 = DOM 被复用），不一致 ${mismatch.length} 个：${JSON.stringify(mismatch.slice(0, 2)).slice(0, 240)}`);
  await shot('177-consistency');

  /* ---------------- 汇总 ---------------- */
  console.log(`\n=========== 结果：${pass} 通过 / ${fail} 失败 ===========`);
  if (failures.length) {
    console.log('失败项：');
    for (const f of failures) console.log('  - ' + f);
  }
  console.log(`截图目录：${SHOT_DIR}`);
}

main()
  .catch((e) => { console.error('探针异常：', e); process.exitCode = 1; })
  .finally(async () => {
    try { ws?.close(); } catch { /* ignore */ }
    try { process.kill(chrome.pid, 'SIGKILL'); } catch { /* ignore */ }
    await sleep(300);
  });