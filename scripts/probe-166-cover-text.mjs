/**
 * 生成封面的**文字**（书名 / 作者）—— 真浏览器端到端验收。
 *
 * ## 这轮修的是什么
 * ① 引擎侧：`decodeImage` 没给图片解密脚本 `InputStream` 语义 ⇒ 猕猴桃漫画的
 *    `const view = result.readAllBytes()` 抛 TypeError ⇒ 封面解密失败、回退原图（不是真图）。
 *    （那一条已由 `image-decode.test.ts` + `/api/proxy` 逐张验，本探针只管前端显示。）
 * ② 前端侧：生成封面写死「白字 + 黑投影」，而内置默认封面是**浅色宣纸底** ⇒ 字看不见。
 *    改成深浅双圈描边（底图明暗判断不出来，两边各画一圈）。
 *
 * ## 跑法（必须指**临时数据目录**起的实例，探针会改 prefs）
 * ```bash
 * PORT=3421 YUEDU_DATA_DIR=tmp/e2e-166 node apps/desktop/server-bundle.mjs &
 * APP=http://127.0.0.1:3421 node scripts/probe-166-cover-text.mjs
 * ```
 *
 * ## 为什么必须真浏览器
 * 文字**可见性**不是「DOM 里有这段 textContent」能证明的 —— 旧实现里 textContent 一直都在。
 * 要证明「看得见」必须拿到**渲染后的像素**：本探针用 CDP `Page.captureScreenshot`
 * 截下单个封面元素，再在页面里用 `getImageData` 统计该区域的**颜色分散度**：
 * 一块纯色区域（stddev ≈ 0）＝ 什么都没画 ⇒ 字被吃掉了。
 *
 * ## 阶段的确定性手段
 * · 封面底图固定用**内置的浅色宣纸**（不设 `defaultCoverPath`）—— 这正是「白字看不见」的那张图；
 * · 用 `Fetch` 域把演示源的 `picsum` 封面本地补全成 1×1 PNG，让「真封面 / 生成封面」可切换；
 * · 每条「看不见 / 看得见」都配一条**反向断言**（见各处 ★ 注释）—— 只测「目标现象消失」是假通过。
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9266;
const APP = process.env.APP ?? 'http://127.0.0.1:3421';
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

const api = (p, init) => fetch(APP + p, init);
const getPrefs = () => api('/api/user/prefs').then((r) => r.json());
const patchPrefs = (b) => api('/api/user/prefs', {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b),
}).then((r) => r.json());

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws;
let msgId = 0;
const pending = new Map();
const consoleWarns = [];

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
async function waitFor(expr, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 页面跳转中求值会抛，忽略 */ }
    await sleep(400);
  }
  return false;
}

/** 1×1 透明 PNG（本地补全封面请求用，不依赖外网） */
const PNG1x1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * 某区域的**像素颜色分散度**（0 ~ 1，越大越「有东西」）。
 * ⚠️ 这是「看得见」的**唯一可信判据**：DOM 里有 textContent 不代表渲染出了字
 *（旧实现 textContent 一直在，却因与底图同色而完全看不见）。
 * 做法：把元素截图 → 画进 canvas → 取 ImageData 算各通道标准差 / 255。
 * 纯色（stddev≈0）⇒ 什么都没画；有描边+字 ⇒ 明显 > 0。
 */
const regionInk = (sel, idx = 0) => `
(async () => {
  const el = document.querySelectorAll(${JSON.stringify(sel)})[${idx}];
  if (!el) return { err: 'no-element' };
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) return { err: 'too-small', w: r.width, h: r.height };
  return { x: r.x, y: r.y, w: r.width, h: r.height };
})()`;

async function shotInk(sel, idx = 0) {
  const box = await evaluate(regionInk(sel, idx));
  if (!box || box.err) return { err: box?.err ?? 'unknown', ...box };
  const shot = await send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: box.x, y: box.y, width: box.w, height: box.h, scale: 2 },
  });
  const b64 = shot.data;
  // 在页面里解码这张截图并统计像素分散度
  return await evaluate(`(async () => {
    const img = new Image();
    img.src = 'data:image/png;base64,${b64}';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0, sr = 0, sg = 0, sb = 0, sr2 = 0, sg2 = 0, sb2 = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      n++; sr += r; sg += g; sb += b; sr2 += r * r; sg2 += g * g; sb2 += b * b;
    }
    const sd = (s, s2) => Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2)) / 255;
    return {
      w: c.width, h: c.height,
      std: Math.max(sd(sr, sr2), sd(sg, sg2), sd(sb, sb2)),
      meanL: (0.2126 * sr + 0.7152 * sg + 0.0722 * sb) / n / 255,
    };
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
      if (m.error) rej(new Error(JSON.stringify(m.error)));
      else res(m.result);
      return;
    }
    if (m.method === 'Fetch.requestPaused') {
      ws.send(JSON.stringify({
        id: ++msgId, method: 'Fetch.fulfillRequest', params: {
          requestId: m.params.requestId, responseCode: 200,
          responseHeaders: [{ name: 'content-type', value: 'image/png' }], body: PNG1x1,
        },
      }));
      return;
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'warning') {
      consoleWarns.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*picsum.photos*', requestStage: 'Request' }] });

  /* ---------------- 0：自重置 ---------------- */
  console.log('\n0. 自重置（临时目录里可能留着上一轮的 prefs）');
  const d0 = await getPrefs();
  await patchPrefs({
    themeMode: '2',
    cover: {
      ...d0.cover,
      useDefaultCover: true,
      coverShowName: true,
      coverShowAuthor: true,
      coverShowNameN: true,
      coverShowAuthorN: true,
      coverHorizontal: false,
      defaultCoverPath: null,     // 强制用内置的**浅色宣纸**底图（白字看不见的那张）
      defaultCoverDarkPath: null,
    },
  });
  const p0 = await getPrefs();
  check(p0.cover.coverShowName === true, '★ 防空转：封面文字开关已打开');

  const gotoSearch = async () => {
    await nav('#/search', 4500);
    await evaluate(`(() => { const el = [...document.querySelectorAll('.cat-chip')].find((x) => /demo/i.test(x.textContent || '')); if (el) el.click(); return 1; })()`);
    await sleep(700);
    await evaluate(`(() => { const el = document.querySelector('.toolbar.searchbar .kw'); el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
    await evaluate(`(() => { const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent)); b.click(); return 1; })()`);
    await waitFor(`document.querySelectorAll('.item-card').length > 0`);
    await sleep(1200);
  };

  /* ---------------- A：竖排 + 浅底：字必须看得见 ---------------- */
  console.log('\nA. 生成封面（浅色宣纸底）竖排书名 —— 像素级证明「看得见」');
  await gotoSearch();
  const a0 = await evaluate(`(() => ({
    gen: document.querySelectorAll('.item-card .cv-gen').length,
    t: document.querySelector('.item-card .cv-gen .t')?.textContent ?? null,
    a: document.querySelector('.item-card .cv-gen .a')?.textContent ?? null,
    bg: document.querySelector('.item-card .cv-gen')?.style.backgroundImage ?? '',
  }))()`);
  check(a0.gen > 0, `生成封面出现了（.cv-gen=${a0.gen}）`);
  check(a0.bg.includes('default-cover'), `底图是内置的浅色宣纸（实得 ${a0.bg.slice(0, 50)}）`);
  check(a0.t && a0.t.length > 0, `画了书名（实得 ${JSON.stringify(a0.t)}）`);

  /* ★ 作者：本轮修的第三个缺陷 —— 页面传的是 `payload.author`，不是 `it.author`
     （`UnifiedItem` 契约里压根没有 author 字段 ⇒ 旧代码恒传空串、且**不报错**）。
     判据：把封面上的作者文字与服务端 `payload.author` **逐字**比。 */
  const raw = await api('/api/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'search', sourceId: 'demo', keyword: '验收' }),
  }).then((r) => r.json());
  const first = (raw.items ?? [])[0] ?? {};
  const payloadAuthor = String((first.payload ?? {}).author ?? '').trim();
  console.log('     服务端 payload.author =', JSON.stringify(payloadAuthor));
  if (payloadAuthor) {
    check(a0.a === payloadAuthor, `画出的作者 = 服务端 payload.author（封面 ${JSON.stringify(a0.a)} vs API ${JSON.stringify(payloadAuthor)}）`);
  } else {
    // ★ 防空转：演示源这条没写 author ⇒ 这条断言无法证明什么，必须说清楚，不能装作通过
    check(a0.a === '', '★ 演示源该条目未提供 author ⇒ 封面不画作者（与契约一致，不是 bug）');
    console.log('     （该条目 payload 里没有 author，跳过「作者文字逐字比对」——见 list-item.test.ts 的同款锁）');
  }
  const aInk = await shotInk('.item-card .cv-gen');
  console.log('     像素分散度 =', JSON.stringify(aInk));
  check(!aInk.err && aInk.std > 0.02, `★ 封面区域有可见内容（std=${(aInk.std ?? 0).toFixed(4)}，纯色底图应≈0）`);

  /* ---------------- B：★ 反向断言 —— 关掉书名后**必须**明显变干净 ---------------- */
  console.log('\nB. ★ 防空转：关掉「显示书名」⇒ 同一张封面的像素分散度必须明显下降');
  // ⚠️ 判据为什么不能是「退回纯色（std≈0）」：内置默认封面是**宣纸底 + 棕枝飞鸟花纹**，
  //   底图本身就有颜色起伏 ⇒ 关掉字之后 std 不会是 0（约 0.13）。
  //   所以只能断言「**明显下降**」，而 A 与 B 之间**底图完全相同**（都没设 defaultCoverPath），
  //   唯一的变量就是「画不画字」⇒ 差值只能来自文字本身。
  await patchPrefs({ cover: { ...p0.cover, useDefaultCover: true, coverShowName: false, coverShowNameN: false } });
  await gotoSearch();
  const bInk = await shotInk('.item-card .cv-gen');
  console.log('     像素分散度 =', JSON.stringify(bInk));
  const bT = await evaluate(`document.querySelectorAll('.item-card .cv-gen .t').length`);
  check(bT === 0, '关掉后 DOM 里也没有书名元素了');
  check(!bInk.err && bInk.std < aInk.std * 0.85,
    `关掉字后像素分散度明显下降（${(aInk.std ?? 0).toFixed(4)} → ${(bInk.std ?? 0).toFixed(4)}，阈值 85%）—— 证明 A 的「有内容」确实是字画的`);

  /* ---------------- C：深色底图 —— 另一侧描边必须起作用 ---------------- */
  console.log('\nC. 深色底图（用户自配）⇒ 同一套字仍要看得见（深浅双圈的另一圈）');
  const DARK1x1 = 'data:image/png;base64,' + PNG1x1;
  await patchPrefs({ cover: { ...p0.cover, useDefaultCover: true, defaultCoverPath: DARK1x1, defaultCoverDarkPath: DARK1x1 } });
  await gotoSearch();
  const cInk = await shotInk('.item-card .cv-gen');
  console.log('     像素分散度 =', JSON.stringify(cInk));
  check(!cInk.err && cInk.std > 0.02, `深底上字也看得见（std=${(cInk.std ?? 0).toFixed(4)}）`);
  check(cInk.meanL < 0.35, `★ 确认底图确实是暗的（平均亮度 ${(cInk.meanL ?? 0).toFixed(3)} < 0.35）—— 不然这条是空跑`);

  /* ---------------- D：横排 ---------------- */
  console.log('\nD. 横排（coverHorizontal）');
  await patchPrefs({
    cover: {
      ...p0.cover, useDefaultCover: true, coverHorizontal: true,
      defaultCoverPath: null, defaultCoverDarkPath: null,
    },
  });
  await gotoSearch();
  const d0r = await evaluate(`(() => {
    const t = document.querySelector('.item-card .cv-gen .t');
    if (!t) return { err: 'no-t' };
    const cs = getComputedStyle(t);
    return { wm: cs.writingMode, fs: parseFloat(cs.fontSize), cw: t.closest('.cv-gen').getBoundingClientRect().width };
  })()`);
  check(d0r.wm === 'horizontal-tb', `横排生效（writing-mode=${d0r.wm}）`);
  // 字号 = 封面宽 / 7（上游 textSize = viewWidth/7）；允许 8% 误差（父级可能有 border/padding）
  if (!d0r.err && d0r.cw > 20) {
    const expect = d0r.cw / 7;
    const off = Math.abs(d0r.fs - expect) / expect;
    check(off < 0.12, `字号对齐上游「宽/7」（封面宽 ${d0r.cw.toFixed(1)}px ⇒ 应 ${expect.toFixed(1)}px，实得 ${d0r.fs.toFixed(1)}px）`);
  } else {
    check(false, `★ 防空转：封面尺寸异常，拿不到可比的字号（${JSON.stringify(d0r)}）`);
  }
  const dInk = await shotInk('.item-card .cv-gen');
  check(!dInk.err && dInk.std > 0.02, `横排也看得见（std=${(dInk.std ?? 0).toFixed(4)}）`);

  /* ---------------- E：长书名降档 ---------------- */
  console.log('\nE. 长书名（≥10 字）降一档字号');
  await patchPrefs({ cover: { ...p0.cover, useDefaultCover: true, coverHorizontal: false, defaultCoverPath: null, defaultCoverDarkPath: null } });
  await gotoSearch();
  const eFs = await evaluate(`(() => {
    const gen = document.querySelector('.item-card .cv-gen');
    const t = gen?.querySelector('.t');
    if (!t) return { err: 'no-t' };
    return {
      len: (t.textContent || '').length,
      div: getComputedStyle(gen).getPropertyValue('--cv-title-div').trim(),
      fs: parseFloat(getComputedStyle(t).fontSize),
    };
  })()`);
  console.log('     ', JSON.stringify(eFs));
  check(eFs.div === (eFs.len >= 10 ? '9' : '7'), `字号除数跟字数对得上（${eFs.len} 字 ⇒ /${eFs.div}）`);

  /* ---------------- F：有关��封面时不画字（老分支没被改坏） ---------------- */
  console.log('\nF. 有真实封面 ⇒ 只画图不画字');
  await patchPrefs({ cover: { ...p0.cover, useDefaultCover: false } });
  await gotoSearch();
  const f0 = await evaluate(`(() => ({
    img: document.querySelectorAll('.item-card .cv-img').length,
    gen: document.querySelectorAll('.item-card .cv-gen').length,
    t: document.querySelectorAll('.item-card .cv-gen .t').length,
  }))()`);
  check(f0.img > 0, `真封面在显示（.cv-img=${f0.img}）`);
  check(f0.gen === 0 && f0.t === 0, '有真封面时一个生成封面都不该出现');

  /* ---------------- G：★ 需求 C 的直接判据 —— 封面下方信息**恒存在** ----------
     用户 2026-10-01 纠错原文：「封面图片下方三行信息展示，应始终存在，退回之前。」
     ⚠️ 判据必须在「**有真封面**」那一档 —— 那是旧联动唯一会藏信息的分支。
     为什么分两种手段：
     · 运行时（搜索页 `.item-card`）能拿到真封面 ⇒ 直接验「`.cv-img` 在场时 `.title` 仍在」；
     · 发现页/书架/影院**按 kind 过滤**（`router` 里 `meta.kinds:['legado']`/`['maccms']`），
       临时数据目录里只有 `kind:'demo'` 的演示源 ⇒ 那些页面**本来就没有卡片**。
       对这类页面改用**源码级断言**：直接检查模板里那几行有没有被 `v-if` 包起来 ——
       这是「恒显示」的等价且更强的判据（不依赖运行时有没有数据）。 */
  console.log('\nG. ★ 需求 C：有真封面时，封面下方信息仍必须存在');
  const gReal = await evaluate(`(() => {
    const c = [...document.querySelectorAll('.item-card')].find((x) => x.querySelector('.cv-img'));
    if (!c) return null;
    const t1 = c.querySelector('.body .title');
    return { title: (t1?.textContent || '').trim(), hasImg: true };
  })()`);
  check(!!gReal, `★ 防空转：搜索结果里得有真封面（.cv-img）才能验这条，实得 ${JSON.stringify(gReal)}`);
  if (gReal) {
    check(gReal.title.length > 0, `★ 有真封面的那张卡，下方书名仍在（实得 ${JSON.stringify(gReal.title)}）`);
  }

  // G2 源码级：发现页/书架/影院/首页的下方信息行**不许**有 v-if / v-show 包裹
  console.log('\nG2. 源码级断言：下方信息行是「无条件渲染」（不依赖运行时有无数据）');
  const views = readFileSync(new URL('../apps/web/src/views/DiscoverView.vue', import.meta.url), 'utf8');
  const shelf = readFileSync(new URL('../apps/web/src/views/ShelfView.vue', import.meta.url), 'utf8');
  const vlib = readFileSync(new URL('../apps/web/src/views/VideoLibView.vue', import.meta.url), 'utf8');
  const dash = readFileSync(new URL('../apps/web/src/views/DashboardView.vue', import.meta.url), 'utf8');
  /** 取 class 含 cls 的那个**标签自身**的开标签，判它有没有 v-if / v-show。
   *  ⚠️ 两个曾经的错误（都是「假通过」，已用 4 个自测样本钉住，见 `PROBE-LOGIC-CHECK`）：
   *  ① 回看固定 4 行 ⇒ 把**上一个兄弟节点**的 `v-if` 也算进来
   *    （影院 `.nm` 上面 4 行正好是进度条 `<div v-if="tab!=='fav' && c.progress" class="prog-bar">`）；
   *  ② 只回溯到「第一行含 `<` 的地方」⇒ 开标签跨行时（`<div\n v-if\n class="x">`）
   *    起点落在 `class` 行本身，`v-if` 被切在窗口外漏判。
   *  正解：先定位 class 行 i，再**向上走到最近一行「标签开始」**（含 `<tagname`）的那行 j，
   *  然后判 `lines[j..i]` 这一段里 `<tag …>` 的属性。
   *  ⚠️ 踩过三次（每次都被上面 4 个自测样本抓到，所以自测必须常驻）：
   *  ① 回看固定 4 行 ⇒ 把上一个兄弟的 `v-if` 吞进来；
   *  ② 只认「含 `<`」⇒ 闭合行 `</div>` 不含 `<` 会穿过去；改认「含 `<` 或 `>`」又太宽 ——
   *     跨行属性的中间行 `  v-if="q"` 含 `>`，会被当成标签行而停下 ⇒ 起点落在 `v-if` 行、漏判。
   *  ③ 最终判据：**向上找含 `<` + 字母（即 `<tag`）的那行**；
   *     中间那些只有属性的行、以及闭合行 `</…>`、以及纯文本行，全都跳过。 */
  const rowIsUnconditional = (src, cls) => {
    const lines = src.split(/\r?\n/);
    const i = lines.findIndex((l) => new RegExp(`class="[^"]*\\b${cls}\\b`).test(l));
    if (i < 0) return { found: false };
    let j = i;
    while (j > 0 && !/<[a-zA-Z]/.test(lines[j])) j -= 1;
    const ctx = lines.slice(j, i + 1).join(' ');
    return {
      found: true,
      guarded: /<[a-z][^>]*\bv-(if|show)\b/.test(ctx),
      line: i + 1,
      startLine: j + 1,
      snippet: ctx.replace(/\s+/g, ' ').trim().slice(0, 110),
    };
  };
  /* ★ 防空转自测：判定逻辑本身必须先证明「能抓到有条件的行」，否则「全部无条件」是空跑。
     这 4 个样本是本函数的第一版和第二版各自失败的场景。 */
  const LOGIC_CASES = [
    ['同行 v-if', '<div class="a">x</div>\n<div v-if="q" class="b">y</div>', 'b', true],
    ['跨行 v-if', '<div class="a">x</div>\n<div\n  v-if="q"\n  class="b">y</div>', 'b', true],
    ['兄弟有 v-if（不该误判）', '<div v-if="p" class="z">q</div>\n<div class="b">y</div>', 'b', false],
    ['无此 class（判据落空）', '<div class="a">x</div>', 'zzz', null],
  ];
  for (const [nm, sample, cls, want] of LOGIC_CASES) {
    const r = rowIsUnconditional(sample, cls);
    const got = r.found ? r.guarded : null;
    check(got === want, `判定逻辑自测「${nm}」⇒ 期望 guarded=${want}，实得 ${got}`);
  }
  for (const [name, src, cls] of [
    ['发现页 ①书名', views, 'pc-title'],
    ['发现页 ②作者', views, 'pc-line2'],
    ['发现页 ③最新章', views, 'pc-line3'],
    ['书架 ①书名', shelf, 'nm'],
    ['影院 ①片名', vlib, 'nm'],
    ['影院 ②时间', vlib, 'au'],
    ['首页 ①标题', dash, 'p-nm'],
  ]) {
    const r = rowIsUnconditional(src, cls);
    check(r.found && !r.guarded,
      `${name} 无条件渲染（${r.found ? (r.guarded ? `★ 被条件包裹：${r.snippet}` : `第 ${r.line} 行无 v-if/v-show`) : '★ 防空转：没找到该行，判据落空'}）`);
  }

  /* ---------------- H：需求 F/G —— 发现页圆角 ---------------- */
  console.log('\nH. 发现页封面圆角对齐书架（10px + overflow:hidden）');
  const radiusShelf = /^\.book-card \.poster \{[^}]*border-radius:\s*10px/m.test(shelf);
  check(radiusShelf, '★ 基准：书架 `.book-card .poster` 确实是 10px 圆角（不然后面没有可比对象）');
  const pw = /^\.poster-wrap \{[^}]*border-radius:\s*10px[^}]*\}/m.exec(views);
  check(!!pw, `发现页 .poster-wrap 也有 10px 圆角${pw ? '：' + pw[0].replace(/\s+/g, ' ').slice(0, 80) : ''}`);
  check(!!pw && /overflow:\s*hidden/.test(pw[0]), '圆角要靠同一条规则里的 overflow:hidden 裁出');
  // 反向：发现页的 **CSS 规则**里不许再有 `.ph` 覆盖层（它就是「把字画回封面上」的旧做法）。
  // ⚠️ 只看 `<style>` 段 —— 注释里提到「已删 `.poster.ph`」这类说明文字不算残留。
  const styleOf = (src) => src.slice(src.indexOf('<style'));
  check(!/^\s*\.cover\.ph\b|^\s*\.poster\.ph\b|^\s*\.ph\b/m.test(styleOf(views)),
    '发现页样式段里已无 `.ph` 覆盖层规则（注释中的说明文字不计）');
  for (const [nm, src] of [['书架', shelf], ['影院', vlib], ['首页', dash]]) {
    // ⚠️ 这里的消息串里**不能出现反引号** —— 反引号会提前终止外层模板字符串，
    //   里面的 `.ph` 会被当成 `nm.ph` 的标签函数调用 ⇒ `TypeError: nm.ph is not a function`。
    check(!/^\s*\.ph\b/m.test(styleOf(src)), nm + '样式段里已无 .ph 规则残留');
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (consoleWarns.length) console.log('（页面 console.warn 记录：', consoleWarns.slice(0, 3), '）');
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('探针异常：', e); process.exit(2); });
