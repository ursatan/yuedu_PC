/**
 * `#147` 收尾 · UI 验收 —— **目录阶段的失败必须在界面上可见**（`#161` 的三分空态）。
 *
 * ## 为什么要有这个探针
 * `#161` 交付后，引擎侧已证「目录抛错不再吞掉详情字段」（见 `tmp/r161/ab-*-probe.log`）。
 * 但用户看到的是**界面**：若 UI 把「解析失败」显示成笼统的「没有匹配「」的章节」，
 * 这个修复对用户等于不存在。本探针验的就是 **引擎结果 → DOM** 这一段。
 *
 * ## 三分空态（`ReaderOverlay.vue` 的 `tocEmptyHint`）
 *  ① 有筛选词但没命中 ⇒ `没有匹配「<词>」的章节`
 *  ② 引擎给了 `tocError` ⇒ **`目录解析失败：<原因>`** 且元素带 `err-text`（本轮要验的）
 *  ③ 都没有（源确实没产出目录）⇒ `未取到目录（源没有产出章节）`
 *
 * ## 判据（**双向**，防空转内建）
 *  - **① 目标**：凡该书的 `detail` 响应里 `tocError` 非空 ⇒ 目录空态**必须是** ②，文本以
 *    `目录解析失败：` 开头。（**逐本**校验，不是「有一本对就算过」）
 *  - **② 防空转**：凡 `chapters.length > 0` ⇒ 必须**渲染出章节**（`.rd-ch` 数 == 章数）且**没有**空态。
 *    证明「路径本来是通的」，不是「反正都显示不出来」。
 *  - **③ 对照**：`.rd-chapter` 的「目录（N 章）」里的 N == 响应 `chapters.length`（0 也要一致）。
 *  - **④ 反向锁**：卡片标题必须能在引擎搜索结果里找到（否则「UI 显示的书」与「我对照的书」不是同一本）。
 *  - ★ 若整轮**没有任何一本** `tocError` 非空 ⇒ 探针**明确报「目标分支未被覆盖」并失败**，绝不静默通过。
 *
 * ## ★ 为什么引擎真值用「探针自己调 API」而不是抓 CDP 响应体
 * 试过 `Network.loadingFinished` + `Network.getResponseBody`：Linpx 的系列路径会串行打十几个
 * `java.ajax` ⇒ 响应体在取回时**已被丢弃**，`getResponseBody` 抛错被 catch 吞掉，
 * 结果是「DOM 读到了、响应抓不到」⇒ 全部判成 `没抓到 detail 响应`（踩过）。
 * 改成**探针自己 `POST /api/run`** 拿同一本书的 detail：与 UI 走同一条服务端链路，且完全可控。
 *
 * ## 顺序：先搜索、后发现页
 * **搜索**能通过源分组把范围收窄到 Linpx（界面显示 `本次将搜索 1 源`）⇒ 确定性最高，走它为主路径；
 * 发现页是兜底（其默认分类是「💯 推荐」＝用户收藏，**临时数据目录里是空的** ⇒ 会 0 条，踩过）。
 *
 * ## 用法
 * ```bash
 * # 前置：实例必须用 kv.json 副本做种（Linpx 的 util 是持久源变量）
 * APP=http://127.0.0.1:3407 node scripts/probe-147-ui-toc-error.mjs
 * ```
 * DOM 选择器沿用已验证写法（`tmp/probe-discover-toc.mjs`）：`.pcard` / `.src-row` / `.se-mask .rd-*`。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9251;
const APP = process.env.APP ?? 'http://127.0.0.1:3407';
const KW = process.env.KW ?? '剑';
const SRC_MATCH = process.env.SRC_MATCH ?? 'Linpx';
const N = Number(process.env.N ?? 3);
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

const post = (b, ms = 240000) =>
  fetch(`${APP}/api/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b), signal: AbortSignal.timeout(ms),
  }).then((r) => r.json());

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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
const nav = async (hash, ms = 7000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(expr, ms = 30000, step = 500) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 页面切换中 */ }
    await sleep(step);
  }
  return false;
}
const pressEsc = async () => {
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  }
  await sleep(800);
};

/** 客户端收到的**最后一次** `detail` 响应（经 CDP Fetch 域截获）与其序号 */
let lastDetail = null;
let detailSeq = 0;
const waitForSeq = async (seq0, ms) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (detailSeq > seq0) return true;
    await sleep(300);
  }
  return false;
};

/** 读阅读浮层里「目录」那一块的真实 DOM */
const readTocDom = () => evaluate(`(() => {
  const m = document.querySelector('.se-mask');
  if (!m) return null;
  return {
    bookTitle: m.querySelector('.rd-title')?.textContent.trim() ?? '',
    chapterHeads: [...m.querySelectorAll('.rd-chapter')].map(x => x.textContent.trim()),
    chapterRows: m.querySelectorAll('.rd-toc .rd-ch').length,
    empties: [...m.querySelectorAll('.rd-toc .empty')].map(x => ({ text: x.textContent.trim(), err: x.classList.contains('err-text') })),
  };
})()`);

/**
 * 点某张卡片并等**新书的 detail 响应真正到达客户端**后再读 DOM。
 *
 * ★★ 为什么不能用「等 `.rd-title` 变成目标书」或「等 `.rd-chapter` 出现」：
 *    `openDetail()` 会**乐观填充** `detail.value = { title: it.title, cover: it.cover }`
 *    （`stores/reader.ts:1180`）⇒ 标题**立刻**就是目标书、`.rd-chapter` 立刻出现（「目录（0 章）」），
 *    而此时 detail 请求还在飞 ⇒ 读到的是**中间态**（空态显示「未取到目录」），
 *    会把本该显示「目录解析失败」的书判成错。踩过两轮（B-2/B-3 时对时错，全看响应快慢）。
 *    这里改用 CDP `Fetch` 域在**响应阶段**截获 `/api/run` 的 body（`getResponseBody` 在响应阶段可靠，
 *    `Network.loadingFinished` 那条路对长请求会丢 body）⇒ 以「客户端那次 detail 响应到了」为锚点。
 */
async function openCardThenRead(clickExpr, expectTitle) {
  await pressEsc();                       // 确保没有残留浮层（否则读到上一本的 DOM）
  const seq0 = detailSeq;
  await evaluate(clickExpr);
  const arrived = await waitForSeq(seq0, 150000);
  await sleep(1200);                      // 让 Vue 把这次的 detail 渲染落定
  const dom = await readTocDom();
  return { dom, resp: lastDetail, arrived, seq: detailSeq };
}

/** 一本的完整判定（`resp` = 探针自己调 API 拿到的引擎真值） */
function judgeOne(dom, resp, tag) {
  console.log(`\n  ── ${tag}`);
  if (!dom) { check(false, `${tag}: 阅读浮层没打开`); return { target: false, normal: false }; }
  if (!resp) { check(false, `${tag}: 引擎里找不到这本书（无法对照）`); return { target: false, normal: false }; }
  const chN = Array.isArray(resp.chapters) ? resp.chapters.length : 0;
  const tocErr = String(resp.tocError ?? '');
  const emptyText = dom.empties.map((e) => e.text).join(' | ');
  const hasErrClass = dom.empties.some((e) => e.err);
  console.log(`     引擎: title=${JSON.stringify(String(resp.title ?? '').slice(0, 18))} chapters=${chN} tocError=${tocErr ? '有' : '无'}`);
  console.log(`     DOM : 头部=${JSON.stringify(dom.chapterHeads)} 行数=${dom.chapterRows} 空态=${JSON.stringify(emptyText.slice(0, 70))} err-text=${hasErrClass}`);

  // ③ 对照：头部里的章数必须与响应一致
  const headN = (dom.chapterHeads[0] ?? '').match(/（(\d+)\s*章）/)?.[1];
  check(String(headN) === String(chN), `${tag}: 目录头部章数 == 引擎 chapters（${headN} vs ${chN}）`);

  if (tocErr) {
    const looksRight = emptyText.includes('目录解析失败：') && hasErrClass;
    check(looksRight, `${tag}: tocError 非空 ⇒ 空态显示「目录解析失败：…」且带 err-text`);
    return { target: looksRight, normal: false };
  }
  if (chN > 0) {
    const looksRight = dom.chapterRows === chN && dom.empties.length === 0;
    check(looksRight, `${tag}: chapters>0 ⇒ 渲染出 ${chN} 行章节且无空态`);
    return { target: false, normal: looksRight };
  }
  const looksRight = emptyText.includes('未取到目录（源没有产出章节）');
  check(looksRight, `${tag}: 无 tocError 且 0 章 ⇒ 空态是「未取到目录（源没有产出章节）」`);
  return { target: false, normal: false };
}

async function main() {
  console.log(`#147 UI 验收（目录失败可见性）→ ${APP}\n`);

  /* ---- 引擎真值：先确认 Linpx 可用 + 搜索能出结果（否则整轮结论作废）---- */
  const all = (await (await fetch(`${APP}/api/sources?kind=legado`)).json()).sources ?? [];
  const src = all.find((s) => String(s.name ?? '').includes(SRC_MATCH));
  if (!src) { console.log('引擎里没找到 Linpx 源，终止'); process.exit(1); }
  console.log(`源：${src.name}（id=${src.id}）`);
  const s = await post({ sourceId: src.id, action: 'search', keyword: KW });
  const items = s.items ?? [];
  console.log(`引擎搜索「${KW}」：${items.length} 条  err=${JSON.stringify(s.error ?? null)}`);
  if (!items.length) {
    console.log('⚠️ 引擎搜索为空 ⇒ 先确认 YUEDU_KV_FILE 带没带 source-var:util（否则结论作废）');
    process.exit(1);
  }
  const byTitle = new Map();
  for (const it of items) byTitle.set(String(it.payload?.name ?? '').trim(), it);

  let info;
  for (let i = 0; i < 40; i += 1) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
      return;
    }
    // ★ 响应阶段截获 `/api/run` 的 body —— 「客户端那次 detail 到了」的唯一可靠锚点
    if (m.method === 'Fetch.requestPaused') {
      const { requestId, request } = m.params;
      void (async () => {
        try {
          const r = await send('Fetch.getResponseBody', { requestId });
          const text = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body;
          let b = null;
          try { b = JSON.parse(request.postData ?? '{}'); } catch { /* ignore */ }
          if (b?.action === 'detail') { lastDetail = JSON.parse(text); detailSeq += 1; }
        } catch { /* 取不到就跳过（不阻塞请求继续） */ }
        try { await send('Fetch.continueResponse', { requestId }); }
        catch { try { await send('Fetch.continueRequest', { requestId }); } catch { /* ignore */ } }
      })();
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/run*', requestStage: 'Response' }] });

  let targetSeen = false;
  let normalSeen = false;

  /** 驱动一批卡片：`pickExpr(i)` 返回点击脚本，`titles` 是期望的书名 */
  let diverged = 0;
  const runCards = async (pickExpr, titles, phase) => {
    for (let i = 0; i < titles.length; i += 1) {
      const title = titles[i];
      const { dom, resp, arrived } = await openCardThenRead(pickExpr(i), title);
      const it = byTitle.get(title);
      check(!!it, `${phase}-${i + 1}: 卡片标题能在引擎结果里对上（${title.slice(0, 14)}）`);
      if (!it) continue;
      const domTitle = String(dom?.bookTitle ?? '');
      check(domTitle.includes(title.slice(0, 6)), `${phase}-${i + 1}: 浮层里显示的就是这本（DOM=${domTitle.slice(0, 14)}）`);
      check(arrived, `${phase}-${i + 1}: 客户端确实收到了这次 detail 响应（收不到 ⇒ 读到的是乐观中间态）`);
      // 引擎真值（探针自己再拉一次）：**只作对照记录**，判定一律以「客户端那次响应」为准
      //（DOM 渲染的就是客户端那次）；两者不一致 ⇒ 站点抖动，计数并打印，不当探针失败。
      const truth = await post({ sourceId: src.id, action: 'detail', id: JSON.stringify(it.payload) });
      if (!!resp?.tocError !== !!truth.tocError) {
        diverged += 1;
        console.log(`     ⚠️ 站点抖动：客户端 tocError=${!!resp?.tocError}，本次重拉=${!!truth.tocError}`);
      }
      const j = judgeOne(dom, resp ?? truth, `${phase}-${i + 1} ${title.slice(0, 12)}`);
      targetSeen = targetSeen || j.target;
      normalSeen = normalSeen || j.normal;
    }
  };

  /* ================= 主路径：跨源搜索（范围收窄到 Linpx 分组）================= */
  console.log('\n===== 主路径：跨源搜索 =====');
  await nav('#/search', 6000);
  // ★ `.grp-sel` 在 `.catbar` 里，**不在** `.toolbar.searchbar` 里（踩过：加前缀会 no-sel）
  const pool = await evaluate(`(() => {
    const sel = document.querySelector('.grp-sel');
    if (!sel) return 'no-sel';
    const opt = [...sel.options].find(o => /LINPX/i.test(o.textContent));
    if (!opt) return 'no-opt:' + [...sel.options].slice(0, 6).map(o => o.textContent).join('/');
    sel.value = opt.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return opt.value;
  })()`);
  await sleep(900);
  const poolTag = await evaluate(`document.querySelector('.catbar .tag.acc')?.textContent.trim() ?? ''`);
  console.log(`  分组筛选=${JSON.stringify(pool)}  搜索池=${JSON.stringify(poolTag)}`);
  check(/1\s*源/.test(poolTag), `搜索范围已收窄到 Linpx（${poolTag}）`);

  await evaluate(`(() => {
    const el = document.querySelector('.toolbar.searchbar .kw');
    if (!el) return 'no-kw';
    el.value = ${JSON.stringify(KW)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.toolbar.searchbar button')].find(x => /搜索/.test(x.textContent));
    if (b) b.click(); return 1;
  })()`);
  const got = await waitFor(`document.querySelectorAll('.item-card').length > 0`, 180000, 1500);
  check(got, '搜索出结果');
  if (got) {
    await sleep(1500);
    const cards = await evaluate(
      `[...document.querySelectorAll('.item-card')].map((c, i) => ({ i, t: (c.querySelector('.title')?.textContent || '').trim() }))`,
    );
    console.log(`  界面结果 ${cards.length} 条（引擎 ${items.length} 条）：`, JSON.stringify(cards.slice(0, 3).map((x) => x.t)));
    const take = cards.slice(0, N);
    // 卡片顺序可能与引擎一致；这里按「卡片标题」回查引擎条目（顺序无关，更稳）
    await runCards(
      (i) => `(() => {
        const card = document.querySelectorAll('.item-card')[${i}];
        (card.querySelector('.title') || card.querySelector('.cover') || card).scrollIntoView({ block: 'center' });
        const b = [...card.querySelectorAll('.foot button')].find(x => /详情/.test(x.textContent));
        (b || card.querySelector('.title')).click(); return 1;
      })()`,
      take.map((x) => x.t),
      'B',
    );
  }

  /* ================= 兜底：书源发现页 ================= */
  if (!targetSeen) {
    console.log('\n===== 兜底：发现页（书院）=====');
    // 引擎侧先取发现数据（判断这条路是否可能有卡片）
    const home = await post({ sourceId: src.id, action: 'home' });
    console.log(`  引擎 home items=${(home.items ?? []).length} 分类=${(home.filters?.[0]?.options ?? []).length}`);
    await nav('#/discovery/books', 9000);
    const picked = await evaluate(`(() => {
      const rows = [...document.querySelectorAll('.src-row')];
      const hit = (x) => /Linpx|furrynovel/i.test((x.getAttribute('title') || '') + ' ' + (x.textContent || ''));
      const r = rows.find(hit);
      if (!r) return 'no-row(' + rows.length + ')';
      r.scrollIntoView({ block: 'center' }); r.click(); return 'ok';
    })()`);
    console.log('  选源:', picked);
    if (picked === 'ok') {
      let hasCards = await waitFor(`document.querySelectorAll('.pcard').length > 0`, 30000);
      if (!hasCards) {
        const cats = await evaluate(`[...document.querySelectorAll('.cat-chip')].map(x => x.textContent.trim())`);
        console.log('  分类候选:', JSON.stringify((cats ?? []).slice(0, 10)));
        const hit = await evaluate(`(() => {
          const c = [...document.querySelectorAll('.cat-chip')].find(x => /最新|更新|随便/.test(x.textContent));
          if (!c) return 'no-cat';
          c.click(); return c.textContent.trim();
        })()`);
        console.log('  换分类:', hit);
        if (hit !== 'no-cat') hasCards = await waitFor(`document.querySelectorAll('.pcard').length > 0`, 40000);
      }
      console.log(`  发现页卡片：${hasCards ? '有' : '无'}（无 ⇒ 该源在临时数据目录下没有可用发现数据）`);
      if (hasCards) {
        await sleep(1200);
        const cards = await evaluate(
          `[...document.querySelectorAll('.pcard')].map((c, i) => ({ i, t: (c.querySelector('.pc-title')?.textContent || '').trim() }))`,
        );
        await runCards(
          (i) => `(() => { const c = document.querySelectorAll('.pcard')[${i}]; (c.querySelector('.cover-actions button') || c).click(); return 1; })()`,
          cards.slice(0, N).map((x) => x.t),
          'A',
        );
      }
    }
  }

  /* ================= 结论 ================= */
  console.log('\n===== 结论 =====');
  check(normalSeen, '防空转：观察到「chapters>0 ⇒ 渲染出章节」的样本（证明路径本来是通的）');
  check(targetSeen, '目标：观察到「tocError 非空 ⇒ 空态显示『目录解析失败：…』」的样本');
  if (diverged) console.log(`  ⚠️ 站点抖动 ${diverged} 次（客户端响应 vs 事后重拉 的 tocError 不一致）`);
  console.log(`\n  pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
}

main()
  .catch((e) => { console.error('探针异常：', e); process.exit(1); })
  .finally(() => { try { chrome.kill(); } catch { /* ignore */ } });
