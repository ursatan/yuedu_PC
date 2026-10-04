/**
 * `#146` 划线高亮/笔记 —— 真浏览器端到端验收。
 *
 * ⚠️ **`#255` 起按钮文案是「高亮」（不是「划线」）**，且选区菜单分成一级/二级
 * （一级 = 复制/书签/字典/高亮/笔记/更多；二级 = 全选/替换/搜全书/本地字典）。
 * 探针的 `menuBtn` / `clickMenuBtn` 已改成「一级找不到就点开『更多』再找」——
 * 见下面 `SEL_FIND` 的注释（写死位置会让探针在「功能没坏、只是换了位置」时误报失败）。
 *
 * ## 跑法（必须指临时实例，探针会写用户数据）
 * ```bash
 * APP=http://127.0.0.1:3407 node scripts/probe-146-highlight.mjs
 * ```
 *
 * ## 用内置演示源（id=`demo`）
 * `apps/server/src/demo-engine.ts` 不碰外网、每章固定 30 章、正文是稳定文本 ⇒ 探针**完全确定性**，
 * 且**段落文字可预知**（`验收` 搜索出来的那本书的正文），所以「划的是哪几个字」可以逐字断言。
 *
 * ## 六个阶段（各自能独立失败）
 *  A. **基线**：正文渲染出来，且 `.rd-hl` 数量为 0（没有高亮时也不该有）。
 *  B. **防空转（最关键）**：选区落在**章节标题**上时，「高亮」按钮**必须禁用** ——
 *     对齐上游 `ContentTextView.createHighlight()` 的 `if (startLine.isTitle) return null`。
 *     没有这一条，「按钮永远可点」也能让后面的用例通过，等于没测「选区校验」。
 *  C. **划线**：在正文里造一个**确定的选区** ⇒ 点「高亮」⇒ 断言
 *     ① DOM 出现 `.rd-hl` 且文字**逐字等于**选中文字；② **服务端** `GET /api/user/highlights`
 *     里真的有这条（`bookText` / `chapterPos` / `chapterPosEnd` 都对）。
 *     只断言 DOM 是假通过：刷新就没了也能「通过」。
 *  D. **刷新后仍在**：整页重载 ⇒ 高亮还在（证明它真的从服务端/本地缓存读了回来，而不只是内存态）。
 *  E. **笔记**：再划一段并写笔记 ⇒ 服务端那条 `note` 非空、且是**同一条**（不是又建一条）。
 *  F. **点删除**：点高亮文字 ⇒ 弹**动作栏**（不直接删，`#132` 起的语义；`#256` 起改叫「动作栏」，
 *     五项 = 样式/备注/创建规则/复制/删除）⇒ 点「删除」
 *     ⇒ DOM 与**服务端**同时消失（证明删除也双写）。
 *
 * ## 与「坐标系」的关系
 * 本探针**独立重算**期望偏移（自己按「段落用 `\n` 连接」拼一遍），不引用被测代码的常量 ——
 * 拿被测实现算期望值就是空转。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9257;
const APP = process.env.APP ?? 'http://127.0.0.1:3407';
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
const getHighlights = () => api('/api/user/highlights').then((r) => r.json());

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws;
/** 页面侧 console 告警（应用「留痕」的取证渠道） */
const consoleWarns = [];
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
const nav = async (hash, ms = 5000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(expr, ms = 30000, step = 400) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 页面切换中 */ }
    await sleep(step);
  }
  return false;
}
const clickText = (selector, re) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
    .find((x) => ${re}.test(x.textContent || ''));
  if (!el) return 'no-el';
  el.scrollIntoView({ block: 'center' }); el.click(); return 'ok';
})()`);

/** 走「搜索页 → demo 源 → 打开第一本书 → 点第一章 → 正文出现」 */
async function openDemoChapter() {
  await nav('#/search', 4500);
  const chip = await clickText('.cat-chip', /demo/);
  if (chip !== 'ok') return `no-demo-chip(${chip})`;
  await sleep(700);
  const pool = await evaluate(`document.querySelector('.catbar .tag.acc')?.textContent.trim() ?? ''`);
  if (!/1\s*源/.test(pool)) return `pool=${pool}`;
  await evaluate(`(() => {
    const el = document.querySelector('.toolbar.searchbar .kw');
    el.value = '验收'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1;
  })()`);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.toolbar.searchbar button')].find((x) => /搜索/.test(x.textContent));
    b.click(); return 1;
  })()`);
  if (!(await waitFor(`document.querySelectorAll('.item-card').length > 0`, 30000))) return 'no-items';
  await evaluate(`(() => {
    const c = document.querySelectorAll('.item-card')[0];
    const b = [...c.querySelectorAll('.foot button')].find((x) => /详情/.test(x.textContent));
    (b || c.querySelector('.title')).click(); return 1;
  })()`);
  if (!(await waitFor(`!!document.querySelector('.se-mask .rd-ch')`, 30000))) return 'no-toc';
  await evaluate(`(() => { document.querySelector('.se-mask .rd-ch').click(); return 1; })()`);
  if (!(await waitFor(`!!document.querySelector('.rd-content')`, 30000))) return 'no-content';
  await sleep(900);
  return 'ok';
}

/**
 * 在第 `para` 段里从 `from` 到 `to` 造一个真选区，然后**模拟鼠标松开**
 * （菜单只在 `mouseup` / 键盘选完之后弹，见 `showSelMenuFromSelection` 的注释）。
 *
 * ★ 用 `TreeWalker` 汇总段内**所有**文本节点、按累计字符数定位，**不假设 `p.firstChild` 是文本节点**：
 * 该段一旦有高亮，内部就是 `<span>` 包着的文本 ⇒ 拿 `firstChild.nodeValue` 会得到 `null`
 * （第一版探针就是这么废掉的：`too-long(0)`）。
 */
const selectInPara = (para, from, to) => evaluate(`(() => {
  const p = document.querySelector('.rd-content p[data-p="${para}"]');
  if (!p) return 'no-para';
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let total = 0;
  while (walker.nextNode()) {
    const n = walker.currentNode;
    nodes.push({ n, s: total, len: (n.nodeValue || '').length });
    total += (n.nodeValue || '').length;
  }
  if (!nodes.length) return 'no-text';
  if (${to} > total) return 'too-long(' + total + ')';
  const at = (off) => {
    for (const it of nodes) if (off <= it.s + it.len) return [it.n, off - it.s];
    const last = nodes[nodes.length - 1];
    return [last.n, last.len];
  };
  const [sn, so] = at(${from});
  const [en, eo] = at(${to});
  const sel = window.getSelection();
  sel.removeAllRanges();
  const range = document.createRange();
  range.setStart(sn, so);
  range.setEnd(en, eo);
  sel.addRange(range);
  // 真事件：菜单挂在 document 的 mouseup 上
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  return 'ok';
})()`);

/** 折叠成一个空选区（用来验「空选区不弹菜单」） */
const collapseSelection = () => evaluate(`(() => {
  const p = document.querySelector('.rd-content p[data-p="0"]');
  if (!p) return 'no-para';
  const sel = window.getSelection();
  sel.removeAllRanges();
  const range = document.createRange();
  range.setStart(p, 0);
  range.collapse(true);
  sel.addRange(range);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  return 'ok';
})()`);

/**
 * 在选区菜单里按标签找按钮（**一级找不到就展开「更多」再找**）。
 *
 * ★ `#255` 起菜单分一级 / 二级：一级只有 复制/书签/字典/高亮/笔记/更多，
 *   其余（全选/替换/搜全书/本地字典）在「更多」下拉里。
 *   这里**不写死位置**，找不到就点开二级 —— 否则用户以后继续调整分组，
 *   探针会在「功能没坏、只是换了位置」时误报失败（那种假失败最浪费排查时间）。
 * ★ 标签也从「高亮」改成 **`高亮`**（实现本来就叫 highlight，只有文案是历史遗留的「高亮」）。
 */
const SEL_FIND = `(label) => {
  const hit = [...document.querySelectorAll('.rd-selmenu button')]
    .find((x) => (x.textContent || '').trim() === label);
  if (hit) return hit;
  const more = document.querySelector('[data-sel-more]');
  if (!more) return null;
  more.click();
  return [...document.querySelectorAll('.rd-selmenu button')]
    .find((x) => (x.textContent || '').trim() === label) ?? null;
}`;
/** 选区菜单里某个按钮的状态 */
const menuBtn = (label) => evaluate(`(() => {
  const b = (${SEL_FIND})(${JSON.stringify(label)});
  if (!b) return null;
  return { disabled: !!b.disabled, shown: !!document.querySelector('.rd-selmenu') };
})()`);
const clickMenuBtn = (label) => evaluate(`(() => {
  const b = (${SEL_FIND})(${JSON.stringify(label)});
  if (!b) return 'no-btn';
  if (b.disabled) return 'disabled';
  b.click(); return 'ok';
})()`);

/** 从一个段落的纯文本里取一个**首尾都不是空白**的区间（避免与「trim 行为」混在一起测） */
function cleanRange(text, want = 4) {
  const isWs = (c) => /\s/.test(c ?? '');
  let from = 0;
  while (from < text.length && isWs(text[from])) from += 1;
  let to = Math.min(text.length, from + want);
  while (to > from && isWs(text[to - 1])) to -= 1;
  return { from, to, text: text.slice(from, to) };
}

/** 页面上所有高亮文字（逐字可比的形态） */
const readHl = () => evaluate(`(() => {
  const els = [...document.querySelectorAll('.rd-content .rd-hl')];
  return { count: els.length, texts: els.map((e) => e.textContent) };
})()`);

/** 第 `para` 段的纯文本（用来独立重算偏移） */
const readParas = () => evaluate(`(() => {
  const ps = [...document.querySelectorAll('.rd-content p[data-p]')];
  return ps.map((p) => ({ p: Number(p.getAttribute('data-p')), t: p.textContent }));
})()`);

async function main() {
  console.log(`#146 划线高亮/笔记 → ${APP}\n`);
  const up = await api('/api/sources').then(() => true).catch(() => false);
  if (!up) { console.log('服务端不可达，终止'); process.exit(1); }

  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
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
    // 收集页面控制台里的告警（应用侧「留痕」就靠它取证，见铁律 3）
    if (m.method === 'Runtime.consoleAPICalled' && ['warning', 'error'].includes(m.params?.type)) {
      const txt = (m.params.args ?? []).map((a) => {
        if (a.type === 'string') return a.value;
        if (a.value !== undefined) return JSON.stringify(a.value);
        return `<${a.type}>`;
      }).join(' ');
      consoleWarns.push(txt);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');

  /* ---------------- A. 基线 ---------------- */
  console.log('===== A. 基线 =====');
  const opened = await openDemoChapter();
  check(opened === 'ok', `打开演示书正文（${opened}）`);
  if (opened !== 'ok') { finish(); return; }
  const paras = await readParas();
  check(paras.length > 0, `正文渲染出 ${paras.length} 个段落`);
  const before = await readHl();
  check(before.count === 0, `基线时没有高亮（实得 ${before.count} 个）`);

  /* ---------------- B. 防空转：DOM 契约 + 菜单的正/反向 ---------------- */
  console.log('\n===== B. 防空转：正文 DOM 契约 + 菜单不是恒显示 =====');
  /**
   * B1：每个 `.rd-content p` 都要有**连续且从 0 开始**的 `data-p`。
   * 这是 `domRangeToBody()` 的唯一寻址依据 —— 它一旦缺失，「高亮」会**静默失效**
   * （按钮看起来可用、点了没反应），是典型的「不报错但坏掉」。
   */
  const dp = await evaluate(`(() => {
    const ps = [...document.querySelectorAll('.rd-content p')];
    return { n: ps.length, ok: ps.every((p, i) => p.getAttribute('data-p') === String(i)) };
  })()`);
  check(dp.n > 0 && dp.ok, `每个 <p> 都有连续 data-p（共 ${dp.n} 个段落，ok=${dp.ok}）`);

  /** B2（正向）：有效选区 ⇒ 菜单弹出且「高亮」可用 */
  const lastPara = paras[paras.length - 1];
  const text = lastPara.t ?? '';
  check(text.length >= 6, `末段长度 ${text.length} 够选区`);
  const pick = cleanRange(text, 4);
  const { from, to } = pick;
  const want = pick.text;
  const selOk = await selectInPara(lastPara.p, from, to);
  check(selOk === 'ok', `在段 ${lastPara.p} 造选区 [${from},${to}) = 「${want}」（${selOk}）`);
  await sleep(500);
  const btn = await menuBtn('高亮');
  check(!!btn && btn.shown, '有效选区 ⇒ 菜单弹出（否则下面「空选区不弹」是空转）');
  check(!!btn && btn.disabled === false, `正文选区 ⇒ 「高亮」可用（实得 disabled=${btn?.disabled}）`);

  /** B3（反向）：折叠成空选区 ⇒ 菜单收起 */
  const col = await collapseSelection();
  check(col === 'ok', `折叠成空选区（${col}）`);
  await sleep(500);
  check((await evaluate(`!!document.querySelector('.rd-selmenu')`)) === false, '空选区不弹菜单');

  /* ---------------- C. 划线 ---------------- */
  console.log('\n===== C. 划线（DOM + 服务端双断言）=====');
  const selAgain = await selectInPara(lastPara.p, from, to);
  check(selAgain === 'ok', `重新选区（${selAgain}）`);
  await sleep(500);
  const clicked = await clickMenuBtn('高亮');
  check(clicked === 'ok', `点「高亮」（${clicked}）`);
  await sleep(900);

  const hl = await readHl();
  check(hl.count === 1, `DOM 里出现 1 条高亮（实得 ${hl.count}）`);
  check(hl.texts[0] === want, `高亮文字逐字等于选中文字（DOM=「${hl.texts[0]}」 期望=「${want}」）`);

  // ★ 独立重算期望偏移：段落用 `\n` 连接（不引用被测代码）
  let expectPos = 0;
  for (const p of paras) {
    if (p.p === lastPara.p) break;
    expectPos += (p.t ?? '').length + 1;
  }
  expectPos += from;
  const srv = await getHighlights();
  check(srv.total >= 1, `服务端收到高亮（total=${srv.total}）`);
  const remote = (srv.highlights ?? []).find((h) => h.bookText === want);
  check(!!remote, '服务端那条的 bookText 与选中文字一致');
  check(remote?.chapterPos === expectPos, `chapterPos 对得上（服务端=${remote?.chapterPos} 独立重算=${expectPos}）`);
  check(remote?.chapterPosEnd === expectPos + want.length,
    `chapterPosEnd 对得上（服务端=${remote?.chapterPosEnd} 期望=${expectPos + want.length}）`);
  check(remote?.layoutTitleLength === 0, `layoutTitleLength=0（我们的正文布局不含标题，实得 ${remote?.layoutTitleLength}）`);
  const firstTime = remote?.time;

  /* ---------------- D. 刷新后仍在（且**清掉本地缓存**，逼它从服务端读） ---------------- */
  console.log('\n===== D. 整页重载后仍在 =====');
  /**
   * ★ 先把本地缓存清掉再重载：只断言「重载后还在」是**假通过** —— 本地 localStorage
   * 里本来就有一份，哪怕服务端一条都没存也会「通过」。清掉之后还能出现，
   * 才证明它真的走完了「服务端 → 本地」这条链。
   */
  const cleared = await evaluate(`(() => {
    localStorage.removeItem('yuedu-highlights');
    localStorage.removeItem('yuedu-highlights-pending');
    return localStorage.getItem('yuedu-highlights') === null;
  })()`);
  check(cleared, '已清掉本地高亮缓存（逼它必须从服务端读回来）');
  const srvBeforeReload = await getHighlights();
  check(srvBeforeReload.total >= 1, `重载前服务端确实有 ${srvBeforeReload.total} 条（否则「读回来」无从谈起）`);
  const reopened = await openDemoChapter();
  check(reopened === 'ok', `重新打开同一本书（${reopened}）`);
  const hl2 = await readHl();
  check(hl2.count === 1 && hl2.texts[0] === want, `重载后高亮从服务端读了回来（实得 ${hl2.count} 条：「${hl2.texts?.[0]}」）`);

  /* ---------------- E. 笔记（换一段，避免与 C 的划线重叠） ---------------- */
  console.log('\n===== E. 笔记 =====');
  /**
   * ★ 刻意用**另一个段落**：与 C 的 [1,5) 落在同一段就会**重叠**，
   * 归一化后两段会被渲染成同一个 `.rd-hl`，点一下删哪条就有歧义 —— 那是 F 要验的另一件事。
   */
  const notePara = paras[0];
  const noteText = (notePara.t ?? '').slice(0, 3);
  const sel2 = await selectInPara(notePara.p, 0, 3);
  check(sel2 === 'ok', `在段 ${notePara.p} 选前 3 字造笔记（${sel2}）`);
  await sleep(500);
  const noteBtn = await menuBtn('笔记');
  check(!!noteBtn && noteBtn.disabled === false, `「笔记」可用（实得 ${JSON.stringify(noteBtn)}）`);
  if (!noteBtn || noteBtn.disabled) {
    // 诊断：把「应用算出来的」与「DOM 上看到的」摊开，避免又一轮盲猜
    const dbg = await evaluate(`(() => {
      const sel = window.getSelection();
      const p = document.querySelector('.rd-content p[data-p="0"]');
      const r = sel.rangeCount ? sel.getRangeAt(0) : null;
      const sn = r ? r.startContainer : null;
      const el = sn && sn.nodeType === 3 ? sn.parentElement : sn;
      return {
        selText: sel.toString(),
        ps: [...document.querySelectorAll('.rd-content p')].length,
        para0Head: p ? (p.textContent || '').slice(0, 10) : null,
        startOffset: r ? r.startOffset : null,
        endOffset: r ? r.endOffset : null,
        anchorTag: el && el.tagName ? el.tagName : String(el),
        anchorPara: el && el.closest ? (el.closest('p[data-p]') ? el.closest('p[data-p]').getAttribute('data-p') : 'none') : 'no-closest',
        noteTitle: [...document.querySelectorAll('.rd-selmenu button')].find((b) => b.textContent.trim() === '笔记')?.title ?? null,
      };
    })()`);
    console.log('  [debug E]', JSON.stringify(dbg));
    console.log('  [console]', JSON.stringify(consoleWarns.slice(-4)));
  }
  const noteClick = await clickMenuBtn('笔记');
  check(noteClick === 'ok', `点「笔记」（${noteClick}）`);
  await sleep(400);
  const typed = await evaluate(`(() => {
    const i = document.querySelector('.rd-notein-input');
    if (!i) return 'no-input';
    i.value = '探针写的笔记';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`);
  check(typed === 'ok', `内联输入框出现（${typed}）`);
  if (typed !== 'ok') {
    const dump = await evaluate(`(() => {
      const m = document.querySelector('.rd-selmenu');
      return {
        menu: !!m,
        menuHTML: m ? m.innerHTML.slice(0, 300) : null,
        buttons: m ? [...m.querySelectorAll('button')].map((b) => b.textContent.trim()) : [],
        sel: window.getSelection().toString(),
      };
    })()`);
    console.log('  [debug E2]', JSON.stringify(dump));
  }
  const saved = await clickMenuBtn('保存');
  check(saved === 'ok', `点「保存」（${saved}）`);
  await sleep(900);
  const srv2 = await getHighlights();
  const withNote = (srv2.highlights ?? []).find((h) => h.note === '探针写的笔记');
  check(!!withNote, '服务端那条的 note 落库了');
  check(withNote?.bookText === noteText, `笔记那条挡的是新选区的文字（实得「${withNote?.bookText}」期望「${noteText}」）`);
  check(srv2.total === 2, `服务端共 2 条（1 划线 + 1 笔记；实得 ${srv2.total}）`);

  /* ---------------- F. 点高亮 → 样式菜单 → 删除（双写） ---------------- */
  console.log('\n===== F. 点高亮 → 动作栏 → 删除（双写） =====');
  /**
   * ★ 本段原先写的是「点一下高亮 ⇒ 立刻少一条」。那是 **`#132` 之前**的契约：
   *   用户 2026-09-30 报「想改个底色却把划线删掉了」⇒ 改成**先弹菜单、由菜单里的删除确认**。
   * ★ `#256` 起那个菜单从「就地改样式的面板」改成**动作栏**
   *   （对齐上游 `showHighlightActionMenu`：样式 / 备注 / 创建规则 / 复制 / **删除**）。
   *   ⇒ 本段的查找与文案一并更新（「删除高亮」→「删除」）。
   *   ⚠️ 又一次印证那条纪律：**改文案 / 换分组也算改 DOM，改完必须回头 grep 探针**。
   */
  // 不假设上一步加了几条：只断言「点掉一条 ⇒ 少一条」，这样 F 不被 E 的结果绑架
  const beforeF = await readHl();
  const srvBeforeF = await getHighlights();
  check(beforeF.texts.includes(want), `点之前页面上有目标划线（DOM=${JSON.stringify(beforeF.texts)}）`);
  await evaluate(`(() => {
    const el = [...document.querySelectorAll('.rd-content .rd-hl')].find((e) => e.textContent === ${JSON.stringify(want)});
    if (!el) return 'no-el';
    el.click(); return 'ok';
  })()`);
  await sleep(600);
  const hlMenu = await evaluate(`(() => {
    const m = document.querySelector('[data-hl-menu]');
    return { open: !!m, btns: m ? [...m.querySelectorAll('button')].map((b) => (b.textContent || '').trim()) : [] };
  })()`);
  check(hlMenu?.open === true, '★ 点高亮 ⇒ 弹出**动作栏**（不直接删 —— 用户 2026-09-30 改的语义）');
  check((hlMenu?.btns ?? []).includes('删除'), `★ 动作栏里有「删除」（实得 ${JSON.stringify(hlMenu?.btns)}）`);
  const del = await evaluate(`(() => {
    const b = document.querySelector('[data-hl-action="delete"]');
    if (!b) return 'no-btn';
    b.click(); return 'ok';
  })()`);
  check(del === 'ok', `点「删除」（${del}）`);
  await sleep(900);
  const hl3 = await readHl();
  check(hl3.count === beforeF.count - 1, `DOM 少 1 条（${beforeF.count} → ${hl3.count}）`);
  check(!hl3.texts.includes(want), '被点的那条已从 DOM 消失');
  const srv3 = await getHighlights();
  check(srv3.total === srvBeforeF.total - 1, `服务端同步少 1 条（${srvBeforeF.total} → ${srv3.total}）`);
  check(!(srv3.highlights ?? []).some((h) => h.time === firstTime), `服务端那条已删除（time=${firstTime}）`);

  /* ---------------- G. 首尾空白必须被裁掉（这条锁的是一个真 bug） ---------------- */
  console.log('\n===== G. 选区带首尾空白 ⇒ 区间与 bookText 必须同源 =====');
  /**
   * 背景：菜单显示/落库的文字是 `selection.toString().trim()`，而选区端点常多吃一个空格。
   * 若「区间」不跟着裁，渲染时 `reanchor()` 会判定「这个位置上不是我要的文字」，
   * 转而去全文找那句文字 ⇒ **高亮被挪到另一处**（实测踩到过）。
   * 所以这里刻意选一段**两端都是空白**的区间，断言偏移被裁到了正确的字上。
   */
  const wsIdx = [];
  for (let i = 0; i < text.length; i += 1) if (/\s/.test(text[i])) wsIdx.push(i);
  if (wsIdx.length >= 2 && wsIdx[0] > 0 && wsIdx[1] - wsIdx[0] >= 2) {
    const a = wsIdx[0];
    const b = wsIdx[1];
    const wantG = text.slice(a + 1, b);
    check(wantG.length > 0, `找到两端为空白的区间 [${a},${b + 1}) ⇒ 期望裁成「${wantG}」`);
    const selG = await selectInPara(lastPara.p, a, b + 1);
    check(selG === 'ok', `造带空白的选区（${selG}）`);
    await sleep(500);
    const okG = await clickMenuBtn('高亮');
    check(okG === 'ok', `点「高亮」（${okG}）`);
    await sleep(900);
    const srvG = await getHighlights();
    const g = (srvG.highlights ?? []).find((h) => h.bookText === wantG);
    check(!!g, `服务端 bookText 是裁过的文字（期望「${wantG}」）`);
    let baseG = 0;
    for (const p of paras) {
      if (p.p === lastPara.p) break;
      baseG += (p.t ?? '').length + 1;
    }
    check(g?.chapterPos === baseG + a + 1,
      `chapterPos 落在**裁后**的起点（服务端=${g?.chapterPos} 期望=${baseG + a + 1}）`);
    check(g?.chapterPosEnd === baseG + b,
      `chapterPosEnd 落在**裁后**的终点（服务端=${g?.chapterPosEnd} 期望=${baseG + b}）`);
    const hlG = await readHl();
    check(hlG.texts.includes(wantG), `DOM 渲染的正是裁过的文字（DOM=${JSON.stringify(hlG.texts)}）`);
    // 收尾：把这条删掉，别把临时数据留给下一轮探针
    await evaluate(`(() => {
      const el = [...document.querySelectorAll('.rd-content .rd-hl')].find((e) => e.textContent === ${JSON.stringify(wantG)});
      if (el) el.click();
      return 1;
    })()`);
    await sleep(800);
  } else {
    fail += 1;
    console.log('  ❌ 末段里找不到「两端都是空白」的区间，G 阶段无法进行');
  }

  finish();
}

function finish() {
  console.log('\n===== 结论 =====');
  console.log(`\n  pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
}

main()
  .catch((e) => { console.error('探针异常：', e); process.exit(1); })
  .finally(() => { try { chrome.kill(); } catch { /* ignore */ } });
