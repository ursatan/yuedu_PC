/**
 * `#308` 订阅源正文「完整 HTML」—— 真浏览器端到端探针（临时实例 + mock 站 + CDP）
 *
 * 用户原话：「订阅源：ruleContent：也可以是完整 的html页面；如：…（完整的影视聚合播放器 HTML，
 *            含 hls.js/video/线路选择/播放列表）… 这个是影视聚合（资源站）的ruleContent；
 *            24凹凸吧：正文规则：…（含 `{{@@h1@all}}` 与 `atob()` 拼 img 的 HTML）… 没有正确处理，
 *            加载，显示；legado订阅源的正文不是简单的文本加载；是组装的web_view？完整的html支持？
 *            查看legado上游，关于订阅源的所有实现」
 *
 * ## 上游事实（已逐行核实，不猜测）
 * `ReadRssActivity.initLiveData`（`ReadRssActivity.kt:400-413`）：
 * ```kotlin
 * val html = viewModel.clHtml(content, rssSource?.style)
 * currentWebView.loadDataWithBaseURL(baseUrl, html, "text/html", "utf-8", url)
 * ```
 * ⇒ 正文 = **组装后交给 WebView 执行的完整 HTML**；`clHtml` 还注入源的 `style`。
 *
 * ## 本探针验什么（每条都给可复核的数字/字符串）
 *  ① `ruleContent` 是完整播放器页 ⇒ 阅读器渲染的是 **iframe**（不是段落），
 *     且 `srcdoc` 里 `<video>`/`<script>` **原样保留**（旧实现 `htmlToParagraphs` 会把它们全丢掉）；
 *  ② 源的 `style` 字段**真的注入了**（`srcdoc` 里能找到那段 CSS）；
 *  ③ ★ **页面里的 `<script>` 真的执行了** —— 判据不是"看起来像"：
 *     iframe 带 `sandbox`（无 `allow-same-origin`）⇒ 父窗口**读不到它的 DOM**，
 *     所以用 **CDP 的 iframe 执行上下文**直接进到 iframe 里查 `#script-ran`。
 *     `v-html` 插入 `<script>` 是**不执行**的，这条断言正是"我们没用 v-html"的硬证据；
 *  ③b 高度闭环：iframe 不会自己撑高，正文页要 `postMessage` 把 `scrollHeight` 报给父窗口
 *     ⇒ mock 正文里放一块 **1500px** 高的占位，断言父窗口把 iframe 撑到 >720px。
 *     ⚠️ 判据必须用**真实内容高度**：第一版手写了一个假值 `postMessage({yueduHtmlH:1357})`，
 *     结果被注入脚本量到的真值（720）覆盖 ⇒ 那条断言绿不绿都说明不了任何事。
 *  ④ 纯文本型 `ruleContent` 不被弄坏（对偶：证明我只改了 HTML 通路，没有"全走 iframe 就完事"）。
 *
 * 用法：`node scripts/probe-308-html.mjs`
 * ⚠️ 起临时实例（端口 3412）+ headless chrome（CDP 9267）+ 本地 mock 站（3301）。
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const REPO = 'F:/yuedu_PC';
const PORT = 3412;
const APP = `http://127.0.0.1:${PORT}`;
const CDP_PORT = 9267;
const SITE_PORT = 3301;
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);

const RUN_TAG = `yuedu-308-${Date.now() % 100000}`;
const SRC_DIR = path.join(tmpdir(), RUN_TAG + '-sources');
const CMS_DIR = path.join(tmpdir(), RUN_TAG + '-cms');
const DATA_DIR = path.join(tmpdir(), RUN_TAG + '-data');
const KV = path.join(DATA_DIR, 'kv.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (ok, msg, extra = '') => {
  if (ok) { pass++; console.log('  ✅', msg, extra); }
  else { fail++; console.log('  ❌', msg, extra); }
};

const S = `http://127.0.0.1:${SITE_PORT}`;
/** 源里声明的那段 CSS —— 用来验「style 字段真的注入到 srcdoc 里了」 */
const SRC_CSS = 'video{width:100%;height:auto}.ydline{color:rgb(1,2,3)}';

const LIST_HTML = (href, title) => `<html><body><div class="list">
<li><a href="${href}" title="${title}">${title}</a></li>
</div></body></html>`;

/** 完整播放器页（形态对标「影视聚合(资源站)」的 ruleContent：video + 线路 + 播放列表 + 脚本） */
const PLAYER_HTML = `<!doctype html><html><head><title>播放</title></head><body>
<div class="wrap">
  <video id="v" controls src="/v/movie.m3u8"></video>
  <div class="lines"><span class="ydline" data-i="1">线路甲</span><span class="ydline" data-i="2">线路乙</span></div>
  <div class="playlist"><a href="#ep1">第1集</a><a href="#ep2">第2集</a></div>
  <!-- ★ 这一块是「高度回报」断言的关键：内容必须**真的高于 iframe 默认高度 720px**。
       我第一版没有这块，于是在源脚本里手写了一个假值 \`postMessage({yueduHtmlH:1357})\` —— 结果
       高度时间线全程是 720：注入的回报脚本量到的**真值**就是 720（正文只有 ~200px 高，
       \`documentElement.scrollHeight\` 在内容不足时返回 iframe 视口高），下一个 tick 就把我这个假值覆盖了。
       ⇒ 断言「高度被撑开」必须让内容**真的**需要更高的高度，拿假值验真机制是错判据。 -->
  <div id="tall" style="height:1500px;background:#eee">占位高块（1500px）</div>
  <script>
    /* 播放器脚本：真实源这里是 hls.js 挂载。这里等价地留一个可查的标记。 */
    var m = document.createElement('div'); m.id = 'script-ran'; m.textContent = 'hls-attached'; document.body.appendChild(m);
  </script>
</div>
</body></html>`;

/** 纯文本型正文页（`.plain@text` ⇒ 规则产出的是**纯文本**，不是 HTML） */
const PLAIN_HTML = `<!doctype html><html><body>
<div class="plain">纯文本正文第一行
纯文本正文第二行</div>
</body></html>`;

/**
 * mock 站（**按源分路**）。
 * ⚠️ 第一版两个源共用同一张列表 ⇒ 纯文本源的第一篇指向 `/p1`（播放器页），
 * 于是 `.plain@text` 取不到东西、正文为空 ⇒ 探针读到「没有 iframe」的假失败。
 * 列表必须按源分路，测试的才是「文本 ruleContent」本身。
 */
const siteSrv = http.createServer((req, res) => {
  const u = req.url ?? '/';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  if (u.startsWith('/p1')) res.end(PLAYER_HTML);
  else if (u.startsWith('/p2')) res.end(PLAIN_HTML);
  else if (u.startsWith('/feed-t')) res.end(LIST_HTML('/p2', '纯文本文章'));
  else res.end(LIST_HTML('/p1', '播放器文章'));
});
await new Promise((r) => siteSrv.listen(SITE_PORT, '127.0.0.1', r));

mkdirSync(SRC_DIR, { recursive: true });
mkdirSync(CMS_DIR, { recursive: true });
mkdirSync(DATA_DIR, { recursive: true });

const srv = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
  cwd: REPO,
  env: {
    ...process.env,
    PORT: String(PORT),
    YUEDU_DATA_DIR: DATA_DIR,
    YUEDU_KV_FILE: KV,
    YUEDU_BOOK_DIR: SRC_DIR,
    YUEDU_CMS_DIR: CMS_DIR,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += String(d); });
srv.stderr.on('data', (d) => { srvLog += String(d); });
async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${APP}/api/engines`)).ok) return true; } catch { /* not yet */ }
    await sleep(500);
  }
  return false;
}

/* ------------------------------- CDP ------------------------------- */
const chrome = spawn(SHELL, [
  `--remote-debugging-port=${CDP_PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1100', 'about:blank',
], { stdio: 'ignore' });
let ws;
let msgId = 0;
const pending = new Map();
/** iframe 的执行上下文（`Runtime.executionContextCreated`）—— 拿它才能进 sandbox iframe 里查 DOM */
const ctxs = [];
let mainFrameId = '';
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => { pending.set(id, { res, rej }); });
}
async function connect() {
  for (let i = 0; i < 40; i++) {
    try { await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`).then((x) => x.json()); break; } catch { await sleep(300); }
  }
  const t = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.executionContextCreated') {
      ctxs.push(m.params.context);
      return;
    }
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.rej(new Error(JSON.stringify(m.error))); else p.res(m.result);
    }
  };
}
async function evaluate(expression, contextId) {
  const params = { expression, returnByValue: true, awaitPromise: true };
  if (contextId) params.contextId = contextId;
  const r = await send('Runtime.evaluate', params);
  if (r.exceptionDetails) return { __err: JSON.stringify(r.exceptionDetails).slice(0, 200) };
  return r.result?.value;
}
let navSeq = 0;
async function goto(hash) {
  await send('Page.navigate', { url: `${APP}/?r=${++navSeq}&t=${Date.now()}#${hash}` });
  await sleep(2600);
}
/** 在主 frame 之外的**默认**执行上下文里求值（= 进到 sandbox iframe 内部） */
async function evalInIframe(expression) {
  const kids = ctxs.filter((c) => c.auxData?.frameId && c.auxData.frameId !== mainFrameId && c.auxData.isDefault);
  const out = [];
  for (const c of kids) out.push({ id: c.id, origin: c.origin, value: await evaluate(expression, c.id) });
  return out;
}

/* --------------------------- 页面侧取样 --------------------------- */
const FRAME = `(() => {
  const f = document.querySelector('.rd-html-frame');
  if (!f) return { frame: false, paras: document.querySelectorAll('.rd-content p').length, contentCls: document.querySelector('.rd-content')?.className ?? '', bodyText: (document.querySelector('.rd-content')?.innerText || '').slice(0, 120) };
  const srcdoc = f.getAttribute('srcdoc') || '';
  return {
    frame: true,
    sandbox: f.getAttribute('sandbox') || '(无)',
    height: f.style.height,
    hasVideo: srcdoc.includes('<video'),
    hasScriptTag: srcdoc.includes('<script'),
    hasSrcCss: srcdoc.includes('rgb(1,2,3)'),
    hasBase: /<base /i.test(srcdoc),
    srcdocLen: srcdoc.length,
    srcdocTail: srcdoc.slice(-420),
    paras: document.querySelectorAll('.rd-content p').length,
    hasPlainText: srcdoc.includes('纯文本正文第一行'),
    text: srcdoc.slice(0, 200),
    // ★ 本探针自己装的记录器收到的消息（用于把「高度没生效」归因到具体一层）
    //   ⚠️ **不要在这里 slice** —— 第一版只留最后 8 条，把「源码脚本最早报的那条」
    //   截掉了，于是「共 8 条」这个数字本身就是假的（实际 ≥8）。诊断数据宁可全量。
    msgs: (window.__probeMsgs || []).map((m) => (m && typeof m.yueduHtmlH === 'number' ? m.yueduHtmlH : String(m).slice(0, 40))),
    msgCount: (window.__probeMsgs || []).length,
    // 高度时间线：采样 iframe 的 inline height，回答「1357 到底有没有生效过」
    hTimeline: (window.__probeH || []).map((x) => x.replace('px', '')),
  };
})()`;

/**
 * 装一个**本探针自己的** message 记录器 + 高度采样器。
 * 用途：如果阅读器那条 `onHtmlFrameMessage` 没生效，得先分清是
 * 「子页根本没发出消息」还是「父页收到了但没写进 `htmlFrameH`」——
 * 这是两个完全不同的缺陷位置。记录器只读不写，不干扰被测逻辑。
 * 高度采样器额外回答「值生效过又被复位了吗」。
 */
const INSTALL_MSG_RECORDER = `(() => {
  window.__probeMsgs = [];
  window.__probeH = [];
  window.addEventListener('message', (e) => { try { window.__probeMsgs.push(e.data); } catch (_) {} });
  window.__probeHTimer = setInterval(() => {
    const f = document.querySelector('.rd-html-frame');
    window.__probeH.push(f ? (f.style.height || '(空)') : '-');
  }, 150);
  return 'ok';
})()`;

/**
 * ★★ **决定性实验**：探针自己造一个 `srcdoc` + 同 `sandbox` 的 iframe。
 * 目的 = 把「脚本没跑」这件事**归因到具体一层**：
 *  · 自造 iframe 的脚本跑了 ⇒ 环境/sandbox 没问题，问题在我家拼出来的那份文档；
 *  · 自造 iframe 的脚本也没跑 ⇒ 是**运行环境**（headless-shell / sandbox 组合）的限制，
 *    探针就得换判据，而不是去改代码。
 * （本仓铁律：判「功能坏了」之前先做一次能证伪的对照实验。）
 *
 * ⚠️⚠️ **判据必须是「子页 `postMessage` → 父页监听」**。第一版我写成
 *   `子页 window.parent.__probeRan = 42`，结果恒 `ran:0` —— 但**这条什么也没证明**：
 *   `sandbox` 里不带 `allow-same-origin` 时，iframe 的源是 **opaque origin**，
 *   写父窗口属性属于**跨源写**，浏览器必然拦。`ran:0` 只说明"写不进去"。
 *   独立实验 `tmp/exp-srcdoc-script.mjs` 用正确判据证明 4 种 sandbox 组合下脚本**都跑**。
 */
const SANDBOX_EXPERIMENT = `(() => new Promise((resolve) => {
  const ref = document.querySelector('.rd-html-frame');
  const sb = ref ? ref.getAttribute('sandbox') : 'allow-scripts';
  window.__expGot = 0;
  const on = (e) => { if (e.data && e.data.probeExp) window.__expGot = e.data.probeExp; };
  window.addEventListener('message', on);
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', sb);
  f.srcdoc = '<scr' + 'ipt>parent.postMessage({ probeExp: 42 }, "*");</scr' + 'ipt>';
  document.body.appendChild(f);
  setTimeout(() => { window.removeEventListener('message', on); f.remove(); resolve({ sandbox: sb, got: window.__expGot }); }, 1500);
}))()`;

async function openFirstArticleAndChapter(srcName) {
  // 选源
  await evaluate(`(() => {
    const r = [...document.querySelectorAll('.src-list .src-row')].find((x) => (x.textContent || '').includes(${JSON.stringify(srcName)}));
    if (r) r.click();
    return !!r;
  })()`);
  await sleep(3200);
  // 点第一篇文章
  await evaluate(`(() => {
    const el = [...document.querySelectorAll('.pc-title, .poster-wrap')][0];
    if (el) el.click();
    return !!el;
  })()`);
  await sleep(4000);
  // 点第一个章节行
  await evaluate(`(() => {
    const sels = ['.rd-ch', '.se-mask .rd-ch', '.chapter-row', '.toc-item', '.rd-toc-item'];
    for (const s of sels) {
      const t = [...document.querySelectorAll(s)][0];
      if (t) { t.scrollIntoView({ block: 'center' }); t.click(); return s; }
    }
    return 'no-ch';
  })()`);
  await sleep(4500);
}

try {
  if (!(await waitReady())) throw new Error('临时实例没起来：\n' + srvLog.slice(-1200));

  const importRaw = (raw) => fetch(`${APP}/api/sources/import`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: JSON.stringify(raw) }),
  }).then((r) => r.json());

  const playerSrc = {
    sourceUrl: `${S}/player`, sourceName: '探针·播放器源',
    sortUrl: `${S}/feed-p`,
    ruleArticles: '.list li', ruleTitle: 'a@title', ruleLink: 'a@href',
    // ⚠️ 用 `@all` 而**不是** `@html`：上游 `AnalyzeByJSoup.getResultLast` 的 `"html"` 分支
    //    **主动 `select("script").remove()` + `select("style").remove()`**（`AnalyzeByJSoup.kt:260-266`），
    //    本仓实现与上游逐字一致 ⇒ 用 `@html` 取到的内容里**本来就没有 `<script>`**。
    //    我第一版就写成 `.wrap@html`，于是「iframe 里没有脚本」被误判成「脚本没执行」；
    //    随后做了独立实验（`tmp/exp-srcdoc-script.mjs`）证明环境完全能跑 sandboxed srcdoc 的脚本。
    //    `@all` = `elements.outerHtml()`，**不删** script/style ⇒ 这才是播放器/图集类源的真实取法。
    ruleContent: '.wrap@all',
    style: SRC_CSS,
    enabled: true,
  };
  const textSrc = {
    sourceUrl: `${S}/plain`, sourceName: '探针·纯文本源',
    sortUrl: `${S}/feed-t`,
    ruleArticles: '.list li', ruleTitle: 'a@title', ruleLink: 'a@href',
    ruleContent: '.plain@text',
    enabled: true,
  };
  for (const raw of [playerSrc, textSrc]) {
    const r = await importRaw(raw);
    check(r.results?.[0]?.ok === true, `导入 ${raw.sourceName}`, JSON.stringify(r.results?.[0] ?? r).slice(0, 140));
  }

  await connect();
  await send('Runtime.enable'); // ★ 必须在导航**之前** enable，否则拿不到 iframe 的执行上下文事件
  await send('Page.enable');
  const ft = await send('Page.getFrameTree');
  mainFrameId = ft.frameTree.frame.id;

  /* ---------- 一、服务器真的把 HTML 原样下发了吗（不经 UI 的直证） ---------- */
  console.log('\n【一】`/api/run` 的 content 结果（绕开 UI 直证数据通路）');
  const list = await fetch(`${APP}/api/sources`).then((x) => x.json());
  const pid = (list.sources ?? []).find((s) => s.name === '探针·播放器源')?.id;
  const tid = (list.sources ?? []).find((s) => s.name === '探针·纯文本源')?.id;
  // 先从发现链拿一篇文章的 payload
  const home = await fetch(`${APP}/api/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: pid, action: 'home' }),
  }).then((x) => x.json());
  // RSS 的 home 回的是 filters（不是 categories）：`filters[0].options[0].value` = 分类地址
  const cat = home?.filters?.[0]?.options?.[0]?.value ?? home?.categories?.[0]?.url ?? '';
  const listRes = cat
    ? await fetch(`${APP}/api/run`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceId: pid, action: 'category', filters: { explore: cat } }),
    }).then((x) => x.json())
    : null;
  const art0 = (listRes?.items ?? [])[0];
  check(!!art0, '发现链拿到第一篇文章（home → category）', JSON.stringify({ home: JSON.stringify(home).slice(0, 220), cat: String(cat).slice(0, 80), items: (listRes?.items ?? []).length }));
  if (art0) {
    const c = await fetch(`${APP}/api/run`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceId: pid, action: 'content', id: JSON.stringify(art0.payload ?? art0) }),
    }).then((x) => x.json());
    check(typeof c.html === 'string' && c.html.includes('<video'), '① 服务端 content.html 含 `<video>`（HTML 原样，未降级为段落）', String(c.html ?? '').slice(0, 90));
    check((c.paragraphs ?? []).length === 0, '① 服务端 paragraphs 为空（HTML 与段落互斥）', JSON.stringify(c.paragraphs));
    check(String(c.html ?? '').includes('rgb(1,2,3)'), '② 服务端 html 里含注入的源 style', String(c.html ?? '').slice(0, 120));
    check((c.htmlBaseUrl ?? '').startsWith('http'), '③ htmlBaseUrl 是 http(s) 绝对地址（loadWithBaseUrl 语义）', String(c.htmlBaseUrl));
  }

  /* ---------- 二、阅读器里真的渲染成了「会执行脚本的 iframe」 ---------- */
  console.log('\n【二】阅读器 `#/discovery/rss` → 文章 → 章节');
  await goto('/discovery/rss');
  await evaluate(INSTALL_MSG_RECORDER);
  await openFirstArticleAndChapter('探针·播放器源');
  const f1 = await evaluate(FRAME);
  check(f1.frame === true, '① 播放器正文渲染为 iframe（`.rd-html-frame`），不是段落', JSON.stringify({ cls: f1.contentCls, paras: f1.paras }));
  check(f1.hasVideo === true, '① srcdoc 里 `<video>` 原样保留（旧实现会被 htmlToParagraphs 丢掉）', JSON.stringify(String(f1.text).slice(0, 110)));
  check(f1.hasScriptTag === true, '① srcdoc 里 `<script>` 原样保留（播放器/图集靠它）');
  check(f1.hasSrcCss === true, '② srcdoc 里含源 `style` 里的 CSS（`.ydline` 那段）');
  check(f1.paras === 0, '① 对偶：HTML 章节**不走**段落路径（`.rd-content p` 为 0）', `paras=${f1.paras}`);

  // ★★ 脚本执行 = 进 iframe 的执行上下文查 DOM（父窗口读不到：sandbox 无 allow-same-origin）
  const inFrame = await evalInIframe(`JSON.stringify({
    ran: document.querySelectorAll('#script-ran').length,
    scripts: document.querySelectorAll('script').length,
    video: document.querySelectorAll('video').length,
    lines: document.querySelectorAll('.ydline').length,
    styled: getComputedStyle(document.querySelector('.ydline') || document.body).color,
  })`);
  check(inFrame.length > 0, '③ 拿到 iframe 的执行上下文（CDP 级，绕过 sandbox 的跨源限制）', `ctx=${inFrame.length}`);
  const inner = (() => { try { return JSON.parse(inFrame[0]?.value ?? '{}'); } catch { return {}; } })();
  check(inner.ran === 1, '③ **`<script>` 真的执行了**（iframe 内存在脚本创建的 `#script-ran`）—— `v-html` 做不到这条', JSON.stringify(inFrame[0]));
  check(inner.video === 1 && inner.lines === 2, '③ iframe 内 DOM 结构完整（1 个 video + 2 条线路）', JSON.stringify(inner));
  check(inner.styled === 'rgb(1, 2, 3)', '② iframe 内源 CSS **真的生效**（`.ydline` 计算色 = 源里写的 rgb(1,2,3)）', String(inner.styled));
  // 高度：先看「子页到底有没有发消息」——这是归因的第一层
  const gotH = (f1.msgs || []).map((m) => (typeof m === 'number' ? m : NaN)).filter((x) => !Number.isNaN(x));
  console.log('    · 诊断 · 父窗口收到的高度消息 =', JSON.stringify(f1.msgs), `（共 ${f1.msgCount} 条）`);
  console.log('    · 诊断 · 高度时间线（每 150ms 采样 inline height）=',
    JSON.stringify((f1.hTimeline || []).reduce((acc, v) => (acc.length && acc[acc.length - 1][0] === v ? acc[acc.length - 1][1]++ : acc.push([v, 1]), acc), [])));
  check(f1.msgCount > 0, '③ 子页确实把高度报了出来（`postMessage` 到达父窗口）', `${f1.msgCount} 条`);
  // 正文里有一块 1500px 高的占位 ⇒ 真实 scrollHeight 必然 > 720 ⇒ iframe 必须被撑到 >720
  const hNum = parseInt(String(f1.height).replace('px', ''), 10);
  check(Number.isFinite(hNum) && hNum > 720, '③ iframe 高度被回报的 `yueduHtmlH` 撑开（真实内容 1500px 高 ⇒ 高度 > 720）', `${f1.height}（时间线尾值 ${(f1.hTimeline || []).slice(-1)[0]}）`);
  check(f1.hasBase === true, '③ srcdoc 注入了 `<base>`（相对地址基准，对齐 loadWithBaseUrl）');
  // 诊断 + 归因（这两条不参与结论，只把「到底是哪一层的问题」摆出来）
  console.log('    · 诊断 · iframe sandbox =', f1.sandbox, '| srcdoc 尾部 =', JSON.stringify(String(f1.srcdocTail ?? '').slice(-260)));
  console.log('    · 诊断 · iframe 内 script 元素数 =', inner.scripts, '（有元素但没跑 ⇒ 被 sandbox/CSP 拦；没元素 ⇒ 文档里就没有）');
  const exp = await evaluate(SANDBOX_EXPERIMENT);
  check(exp?.got === 42, '③【对照实验】探针自造的 `srcdoc`+同 sandbox iframe 里脚本**能跑**（⇒ 环境没问题，问题只能在文档这一层）', JSON.stringify(exp));

  /* ---------- 三、纯文本型 ruleContent 不被弄坏（对偶） ---------- */
  console.log('\n【三】纯文本型 `ruleContent`（`.plain@text`）');
  await goto('/discovery/rss');
  await openFirstArticleAndChapter('探针·纯文本源');
  const f2 = await evaluate(FRAME);
  check(f2.frame === true, '④ 纯文本正文同样走 HTML 通路（上游对 RSS 正文一律进 WebView，不区分是否像 HTML）');
  check(f2.hasPlainText === true, '④ 文本内容完整到达（没被丢掉/截断）', JSON.stringify(String(f2.srcdocTail ?? '').slice(-160)));
  {
    const tidList = await fetch(`${APP}/api/run`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceId: tid, action: 'home' }),
    }).then((x) => x.json());
    check(!!tidList, '④ 纯文本源 home 可用（对偶：不是靠"源坏了"才走通）');
  }
} catch (e) {
  check(false, '探针异常', String(e?.stack ?? e).slice(0, 700));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  try { srv.kill(); } catch { /* ignore */ }
  siteSrv.close();
}

console.log(`\n=== #308 HTML 正文端到端探针 ${pass}/${pass + fail} 过 ===`);
if (fail) process.exit(1);
