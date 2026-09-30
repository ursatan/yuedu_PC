/**
 * `#162` 源 CodeMirror 编辑器三项增强 —— 真浏览器端到端验收。
 *
 * 三项：① JSON 源码 tab 单独走 JSON 语法（含折叠）② lint 报「未闭合括号」③ 记住每个字段的光标 / 滚动位置。
 *
 * ## 跑法（**三个目录都要临时**：编辑动作会改 `jsonText`，虽不保存，但源目录仍应是副本）
 * ```bash
 * mkdir -p tmp/e2e-162-src tmp/e2e-162-cms
 * # 源目录放几个源（要有一个**内容较长**的 —— 光标/滚动那条得能滚起来）
 * cp apps/server/sources/cms/*.json tmp/e2e-162-cms/
 * PORT=3426 YUEDU_DATA_DIR=tmp/e2e-162 YUEDU_BOOK_DIR=tmp/e2e-162-src YUEDU_CMS_DIR=tmp/e2e-162-cms \
 *   node apps/desktop/server-bundle.mjs &
 * APP=http://127.0.0.1:3426 node scripts/probe-162-cm-editor.mjs
 * ```
 *
 * ## 判据（★ = 防空转；两条「决定性」断言是整个探针的价值所在）
 *  A. **★ 决定性：JSON tab 用的真的是 JSON 语言** —— 往 JSON 编辑区输入 `{a: 1}`（键没加引号，
 *     **合法 JS / 非法 JSON**）：JSON 侧 `jsonParseLinter` 必须报错（`.cm-lintRange` 出现）。
 *     若这一条换成「只看 `data-cf-lang` 属性」，把 `lang` 传给属性但没接进 Compartment 也会通过
 *     —— 那是假通过。所以这里用**只有 JSON 解析器才会报**的输入。
 *  B. **★ 决定性：JS 字段用的不是 JSON linter** —— 同一个 `{a: 1}` 在 JS 字段里**不该报**
 *     （它本来就是合法 JS）⇒ 两条合起来证明「两种模式真的分开了」。
 *  C. **★ 未闭合括号成对**：JS 字段输入 `@js: if (a) {` ⇒ 报；补成 `@js: if (a) {}` ⇒ 不报。
 *  D. **★ 光标 / 滚动位置跨 tab 保留**：JSON tab 滚下去 + 点一个位置 ⇒ 切到别的 tab 再切回来
 *     ⇒ `.cm-scroller.scrollTop` 与 `.cm-cursor` 的纵向位置都要回到原处。
 *     （只验「没炸」是假通过 —— 不实现记忆时页面照样正常，只是位置回零。）
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9275);
const APP = process.env.APP ?? 'http://127.0.0.1:3426';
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
/** 页面 console 全收下来 —— `@codemirror/lint` 会把求值异常**静默吞掉**，只有这里看得见 */
const consoleLines = [];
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
const nav = async (hash, ms = 6000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(expr, ms = 20000, step = 300) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(expr)) return true; } catch { /* 页面切换中 */ }
    await sleep(step);
  }
  return false;
}

/** 焦点进某个编辑器（`sel` 定位到它的 `.cm-content`），全选后整段替换成 `text` */
/**
 * 焦点进某个编辑器（`sel` 定位到它的 `.cm-content`），全选后整段替换成 `text`。
 *
 * ⚠️ **合成事件前必须先把原生选区放进去**：只调 `focus()` 的话，浏览器不一定给
 * contenteditable 建立选区 ⇒ 随后的 Ctrl+A 打空、`insertText` 落在别处，
 * 而界面看起来「什么都没发生」⇒ 断言红得像功能没做（第一版就撞了）。
 *
 * ⚠️ 下面的求值脚本是**模板字符串**：脚本内部**禁止出现反引号**。
 * 这条规则本文件里已经踩了三次 —— 注释一律写在模板外面。
 */
async function typeInto(sel, text) {
  const focused = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return 'no-el';
    el.focus();
    el.click();
    const sel = document.getSelection();
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    return 'ok';
  })()`);
  if (focused !== 'ok') return focused;
  await sleep(200);
  // Ctrl+A（modifiers 2 = Ctrl）
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', {
      type, modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65,
    });
  }
  await send('Input.insertText', { text });
  return 'ok';
}

/**
 * **真实滚轮**滚动某个元素。
 *
 * ⚠️ 为什么不用 `scroller.scrollTop = 240`（踩过：上一版读到 240，这一版读到 0，**同一份代码结果不同**）：
 * CodeMirror 每一轮 `requestMeasure` 都会把**视口拉回光标**（`scrollIntoView`）⇒ 我们写进去的
 * `scrollTop` 在下一个测量周期被冲掉。上一版碰巧在测量间隙读到值，这一版读晚了 ⇒ 假通过 / 假失败
 * **取决于时序**，这正是「结果不稳定」的定义。⇒ 改用真实滚轮：滚动是浏览器原生的，
 * 且随后**把光标点在视口里**（`clickAt`），光标本来就在视口内 ⇒ CM 没有理由再拉。
 */
async function mouseWheel(sel, deltaY, times = 4) {
  const box = await evaluate(`(() => {
    const e = document.querySelector(${JSON.stringify(sel)});
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  if (!box) return 'no-el';
  for (let i = 0; i < times; i++) {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY });
    await sleep(120);
  }
  return 'ok';
}

/** 真实鼠标点击某个元素的中心（在编辑器上 ⇒ CodeMirror 会把光标建在点击处） */
async function clickAt(sel) {
  const box = await evaluate(`(() => {
    const e = document.querySelector(${JSON.stringify(sel)});
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: Math.round(r.left + Math.min(r.width / 2, 200)), y: Math.round(r.top + r.height / 2) };
  })()`);
  if (!box) return 'no-el';
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  }
  return 'ok';
}

/** 当前 JSON tab 里编辑器的 lint 情况 */
const lintState = (sel) => evaluate(`(() => {
  const root = document.querySelector(${JSON.stringify(sel)});
  if (!root) return null;
  const box = root.closest('.cf-wrap') || root.parentElement;
  return {
    ranges: box.querySelectorAll('.cm-lintRange-error, .cm-lintRange-warning').length,
    markers: box.querySelectorAll('.cm-lint-marker-error, .cm-lint-marker-warning').length,
    tip: (box.querySelector('.cm-tooltip-lint')?.textContent ?? '').trim().slice(0, 80),
  };
})()`);

/**
 * 切到某个 tab。
 * ⚠️ 选择器收窄到 `.we-tabs button`（工坊的 tab 栏就是它，见 `WorkshopEditor.vue:468`）——
 * 宽匹配 `/基本/` 会命中页面别处的按钮，点了没反应还看不出为什么。
 * 匹配失败时**把实际可用的 tab 名带回来**（比 `no-tab` 有用得多）。
 */
const clickTab = (name) => evaluate(`(() => {
  const btns = [...document.querySelectorAll('.we-tabs button')];
  const b = btns.find((x) => x.textContent.trim() === ${JSON.stringify(name)});
  if (!b) return 'no-tab:' + btns.map((x) => x.textContent.trim()).join('/');
  b.click();
  return 'ok';
})()`);

/**
 * 把**前 3 个 JS 编辑器**的 lint 结构整个倒出来。
 *
 * 为什么要这个：只读「第一个编辑器里有没有诊断」时，「linter 没装」「装了但没跑」
 * 「跑了但没渲染」三种情况**读数完全一样**（都是 0）。这里把 `pos`（哪个字段）、
 * 是否有 lint gutter（`.cm-gutter-lint`，说明 `lintGutter()` 装上了）、marker / range 数量
 * 一起打出来，才能区分。
 */
const dumpJs = () => evaluate(`(() => {
  const wraps = [...document.querySelectorAll('.cf-wrap[data-cf-lang="js"]')].slice(0, 3);
  return wraps.map((w) => ({
    pos: w.dataset.cfPos,
    gut: !!w.querySelector('.cm-gutter-lint'),
    mk: w.querySelectorAll('.cm-lint-marker').length,
    rg: w.querySelectorAll('.cm-lintRange').length,
    txt: (w.querySelector('.cm-content')?.textContent ?? '').slice(0, 24),
  }));
})()`);

const JSON_SEL = '.cf-wrap[data-cf-lang="json"] .cm-content';

async function main() {
  console.log('\n===== 打开规则工坊并**显式选一个源** =====');
  await nav('#/workshop', 7000);
  /**
   * ⚠️ 必须**点左栏选源**（踩过）：工坊进页面时**不会自动加载任何源** ——
   * 编辑区是空的（`jsonText = '{}'`，一行），于是「内容够长能滚动」那条前置断言直接红，
   * 看起来像「光标记忆没做」。选择器是 `.ws-list .ws-item`（不是通用的 `.src-row`）。
   * 优先挑**内容最长**的那个源（本探针的临时目录里放了 26KB 的禁漫天堂源），否则滚不动。
   */
  const wsReady = await waitFor(`document.querySelectorAll('.ws-list .ws-item').length > 0`, 25000, 400);
  const picked = await evaluate(`(() => {
    const items = [...document.querySelectorAll('.ws-list .ws-item')];
    if (!items.length) return 'no-rows';
    const t = items.find((x) => /禁漫/.test(x.textContent)) ?? items[0];
    t.click();
    return (t.querySelector('.ws-name')?.textContent ?? '').trim();
  })()`);
  check(wsReady && picked !== 'no-rows', `左栏选源：${JSON.stringify(picked)}`);
  // 等编辑区**真的有内容**（只等 cf-wrap 存在会拿到空文档）
  const ready = await waitFor(`(document.querySelector('.cf-wrap[data-cf-lang="json"] .cm-content')?.textContent?.length ?? 0) > 200`, 25000, 400);
  check(ready, 'JSON 源码 tab 渲染出了有内容的 json 模式编辑器');
  if (!ready) { finish(); return; }

  /* ---------- D. ★ 光标 / 滚动位置跨 tab 保留（**必须最先做**） ----------
   * ⚠️ 顺序不能换：`switchTab()` 里有 `if (jsonError.value) return;`（JSON 有语法错时**不允许切走**，
   * 这是产品有意加的守卫）。而 A 段会故意把 JSON 改成非法内容 ⇒ 那之后**再也切不了 tab**。
   * 第一版把 A 放在最前面 ⇒ 「基本」tab 里 0 个编辑器，看起来像功能坏了，其实是探针自己把状态弄坏了。
   */
  console.log('\n===== D. 光标 / 滚动位置跨 tab 保留 =====');
  const usable = await evaluate(`(() => {
    const s = document.querySelector('.cf-wrap[data-cf-lang="json"] .cm-scroller');
    if (!s) return null;
    return { scrollH: s.scrollHeight, clientH: s.clientHeight };
  })()`);
  check(
    !!usable && usable.scrollH > usable.clientH + 40,
    `JSON 编辑器内容够长、能滚动（scrollH=${usable?.scrollH} clientH=${usable?.clientH}）`,
  );
  if (!usable || usable.scrollH <= usable.clientH + 40) {
    console.log('  ⚠️ 内容不够长 ⇒ D 段无法验证，中止（换一个更大的源）');
    finish();
    return;
  }

  /**
   * ⚠️ 下面那个求值脚本是**模板字符串** ⇒ 脚本内部**一律不要写含反引号的注释**
   * （一个反引号就把模板串截断，报 `missing ) after argument list`）。注释写在外面。
   *
   * 光标的放置**用真实滚轮 + 真实点击**（见 `mouseWheel` 的注释：直接赋 `scrollTop` 会被
   * CM 的测量周期冲掉，读数随时序漂移）。滚轮先滚下去，再把光标点在**视口中心** —— 这样
   * 「滚动位置」与「光标位置」自洽，CM 不会再把视口拽回光标处。
   */
  await evaluate(`(() => {
    const wrap = document.querySelector('.cf-wrap[data-cf-lang="json"]');
    const content = wrap?.querySelector('.cm-content');
    if (content) content.focus();
    return !!content;
  })()`);
  await mouseWheel('.cf-wrap[data-cf-lang="json"] .cm-scroller', 300);
  await sleep(400);
  await clickAt('.cf-wrap[data-cf-lang="json"] .cm-scroller');
  await sleep(400);
  /**
   * 读「位置」。
   *
   * ⚠️ **不要用 `.cm-cursor`**（第一版就栽在这）：本仓的 `makeExtensions()` 里**没有
   * `drawSelection()`** ⇒ CodeMirror **根本不渲染** `.cm-cursor`（它是那个扩展才画的），
   * 于是 `cursorThere` 恒 false、两条断言红得像功能没做。
   *
   * 改用**不变量**：光标的「**相对滚动视口的 Y**」。
   * scrollTop 被恢复 + 光标在视口里的相对 Y 被恢复 ⇒ 光标落回**同一处文档位置**。
   * 这个量不依赖 CodeMirror 的渲染细节，只依赖浏览器原生选区。
   */
  const readPos = () => evaluate(`(() => {
    const wrap = document.querySelector('.cf-wrap[data-cf-lang="json"]');
    const s = wrap.querySelector('.cm-scroller');
    const sel = document.getSelection();
    let caretY = null;
    if (sel && sel.rangeCount > 0) {
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (rect && (rect.top || rect.height)) caretY = Math.round(rect.top - s.getBoundingClientRect().top);
    }
    return { scrollTop: Math.round(s.scrollTop), caretY, inEditor: !!(sel && sel.anchorNode && wrap.contains(sel.anchorNode)) };
  })()`);
  const recorded = await readPos();
  console.log(`  切走前：${JSON.stringify(recorded)}`);
  check(
    recorded.scrollTop > 100 && recorded.inEditor && recorded.caretY !== null,
    `★ 前置：真的滚下去了 + 光标在编辑器里（scrollTop=${recorded.scrollTop} caretY=${recorded.caretY} inEditor=${recorded.inEditor}）`,
  );

  const leave = await clickTab('基本');
  await sleep(1200);
  const leftJson = await evaluate(`!document.querySelector('.cf-wrap[data-cf-lang="json"]')`);
  check(leave === 'ok' && leftJson, `★ tab 真的切走了（clickTab=${leave}，JSON 编辑器已卸载=${leftJson}）`);
  // 位置表本体（`window.__cfPos`）由组件**长期保留**：下面顺带断言「表里真的有这一条、且存的是滚下去的位置」
  const posRow = await evaluate(`window.__cfPos?.get?.('__json_src__') ?? null`);
  check(
    !!posRow && posRow.top > 100,
    `位置表里存着这一条（key=__json_src__ top=${posRow?.top}）⇒ 记忆不是靠碰巧`,
  );
  await clickTab('JSON 源码');
  /**
   * ★ 采样（不是猜）：`scrollTop` 是「**一开始就是 0**」（没恢复 / 没找到保存的位置）
   * 还是「**先到 240 又被冲成 0**」（恢复生效了，但随后 CM 重排把视口拽回选区）——
   * 两者的修法完全不同，靠一次终值读数分不出来。
   */
  {
    let waited = 0;
    for (const t of [0, 250, 700, 1500]) {
      await sleep(t - waited);
      waited = t;
      const s = await evaluate(`(() => {
        const sc = document.querySelector('.cf-wrap[data-cf-lang="json"] .cm-scroller');
        return {
          st: sc ? Math.round(sc.scrollTop) : null,
          sh: sc?.scrollHeight ?? null,
          ch: sc?.clientHeight ?? null,
          /* 注意：这个对象是**模板字符串** ⇒ 里面**不能出现反引号**（注释也不行）。
             组件里的临时诊断（__cfSaved / __cfRestore / __cfScrollTry）验收通过后已移除；
             __cfPos（位置表本体）**保留**，探针仍能直接复核「表里有什么」。 */
          posSize: window.__cfPos?.size ?? null,
          posKeys: [...(window.__cfPos?.keys?.() ?? [])].slice(0, 6),
          posTop: window.__cfPos?.get?.('__json_src__')?.top ?? null,
        };
      })()`);
      console.log(`    · [重挂载后 ${t}ms] ${JSON.stringify(s)}`);
    }
  }
  /**
   * ⚠️ 重挂载后编辑器**没有焦点** ⇒ 浏览器原生选区还在 tab 按钮上 ⇒ 读不到光标。
   * 先聚焦：CodeMirror 会把 DOM 选区同步成 `state.selection`（= 我们恢复的那个位置）。
   * 这也符合真实场景 —— 用户切回来第一件事就是点回编辑器继续打字。
   */
  await evaluate(`(() => {
    const c = document.querySelector('.cf-wrap[data-cf-lang="json"] .cm-content');
    if (c) c.focus();
    return !!c;
  })()`);
  await sleep(500);
  const restored = await readPos();
  console.log(`  切回来：${JSON.stringify(restored)}`);
  check(
    Math.abs(restored.scrollTop - recorded.scrollTop) <= 8,
    `★ 滚动位置保住了（${recorded.scrollTop} → ${restored.scrollTop}）`,
  );
  check(
    restored.inEditor && restored.caretY !== null && recorded.caretY !== null &&
      Math.abs(restored.caretY - recorded.caretY) <= 14,
    `★ 光标位置保住了（视口相对 Y ${recorded.caretY} → ${restored.caretY}）—— 不实现记忆时它会回到视口顶部`,
  );

  /* ---------- B/C. JS 字段：同一个输入不报；未闭合括号要报 ---------- */
  console.log('\n===== B/C. JS 字段的 lint（决定性 + 成对）=====');
  const tabOk = await clickTab('基本');
  check(tabOk === 'ok', `切到「基本」tab（${tabOk}）`);
  await sleep(1200);
  const jsFieldCount = await evaluate(`document.querySelectorAll('.cf-wrap[data-cf-lang="js"] .cm-content').length`);
  check(jsFieldCount > 0, `「基本」tab 里出现了 ${jsFieldCount} 个 JS 编辑器`);
  if (jsFieldCount === 0) { finish(); return; }

  const jsSel1 = '.cf-wrap[data-cf-lang="js"] .cm-content';
  const t2 = await typeInto(jsSel1, '{a: 1}');
  // ★ 每步都**读回编辑器里的文字**：否则「输入没进去」和「linter 没跑」在结果上一模一样
  const jsText1 = await evaluate(`(document.querySelector(${JSON.stringify(jsSel1)})?.textContent ?? '').slice(0, 40)`);
  check(t2 === 'ok' && jsText1 === '{a: 1}', `① 往第一个 JS 字段输入同一个 \`{a: 1}\`（${t2}，读到 ${JSON.stringify(jsText1)}）`);
  await sleep(1200);
  const jsLintLegal = await lintState(jsSel1);
  console.log(`  JS 侧（合法）lint = ${JSON.stringify(jsLintLegal)}`);
  console.log(`  结构读数 = ${JSON.stringify(await dumpJs())}`);
  check(
    !!jsLintLegal && jsLintLegal.ranges + jsLintLegal.markers === 0,
    '★ 同一个 `{a: 1}` 在 JS 字段里**不报** ⇒ 两种模式确实分开了（不是同一个 linter 在跑）',
  );

  const t3 = await typeInto(jsSel1, '@js: if (a) {');
  const jsText2 = await evaluate(`(document.querySelector(${JSON.stringify(jsSel1)})?.textContent ?? '').slice(0, 40)`);
  check(t3 === 'ok' && jsText2 === '@js: if (a) {', `② 换成未闭合的 \`@js: if (a) {\`（${t3}，读到 ${JSON.stringify(jsText2)}）`);
  await sleep(1400);
  const jsLintBad = await lintState(jsSel1);
  console.log(`  JS 侧（未闭合）lint = ${JSON.stringify(jsLintBad)}`);
  console.log(`  结构读数 = ${JSON.stringify(await dumpJs())}`);
  check(
    !!jsLintBad && jsLintBad.ranges + jsLintBad.markers > 0,
    '★ 未闭合括号被报出来（括号平衡 linter 生效）',
  );

  const t4 = await typeInto(jsSel1, '@js: if (a) {}');
  check(t4 === 'ok', `③ 补成闭合的 \`@js: if (a) {}\`（${t4}）`);
  await sleep(1500);
  const jsLintFixed = await lintState(jsSel1);
  console.log(`  JS 侧（已闭合）lint = ${JSON.stringify(jsLintFixed)}`);
  check(
    !!jsLintFixed && jsLintFixed.ranges + jsLintFixed.markers === 0,
    '★ 成对：补上 `}` 之后诊断**消失**（只测「会报」会漏掉「报了永远不消」）',
  );

  /* ---------- A. ★ 决定性：JSON tab 用的真的是 JSON 语言（**放最后** —— 它会故意把 JSON 改坏，
       而 `switchTab()` 在 JSON 有语法错时**不允许切走** ⇒ 先做这个，后面全做不了） ---------- */
  console.log('\n===== A. JSON tab 的语言模式（决定性）=====');
  const backToJson = await clickTab('JSON 源码');
  check(backToJson === 'ok', `切回 JSON tab（${backToJson}）`);
  await sleep(1200);
  const t1 = await typeInto(JSON_SEL, '{a: 1}');
  check(t1 === 'ok', `往 JSON 编辑器输入 \`{a: 1}\`（${t1}）`);
  await sleep(1400);
  const jsonLint = await lintState(JSON_SEL);
  console.log(`  JSON 侧 lint = ${JSON.stringify(jsonLint)}`);
  check(
    !!jsonLint && jsonLint.ranges + jsonLint.markers > 0,
    '★ 键没加引号在 **JSON** 里非法 ⇒ 必须报出来（这条同时证明「JSON tab 走的真是 JSON 解析器」）',
  );

  finish();
}

function finish() {
  if (consoleLines.length) {
    console.log('\n----- 页面 console（截前 20 条）-----');
    for (const l of consoleLines.slice(0, 20)) console.log('   ', l);
  } else {
    console.log('\n----- 页面 console：空 -----');
  }
  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
  process.exitCode = fail ? 1 : 0;
}

(async () => {
  const busy = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true).catch(() => false);
  if (busy) { console.error(`CDP 端口 ${PORT} 已被占用（孤儿 chrome）。换端口或 taskkill。`); process.exit(1); }
  let target;
  for (let i = 0; i < 60; i++) {
    try {
      target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
      if (target?.webSocketDebuggerUrl) break;
    } catch { /* 还没起来 */ }
    await sleep(500);
  }
  if (!target?.webSocketDebuggerUrl) { console.error('连不上 CDP'); process.exit(1); }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
    if (m.method === 'Runtime.consoleAPICalled') {
      const txt = (m.params?.args ?? []).map((a) => String(a.value ?? a.description ?? '')).join(' ');
      if (txt) consoleLines.push(`[${m.params.type}] ${txt.slice(0, 200)}`);
      return;
    }
    /**
     * ⚠️ **未捕获异常走的是 `exceptionThrown`，不是 `consoleAPICalled`** —— 只收 console 时，
     * linter 内部抛错（`@codemirror/lint` 在定时器里调 source，抛了没人兜）在报告里**完全看不见**,
     * 与「linter 没装」长得一模一样。这条补上（踩过：JS 侧静默不报，只收 console 时无从判断）。
     */
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params?.exceptionDetails ?? {};
      const desc = String(d.exception?.description ?? d.text ?? '').split('\n').slice(0, 3).join(' | ');
      consoleLines.push(`[exception] ${desc.slice(0, 240)}`);
      return;
    }
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error)));
      else res(m.result);
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  try {
    await main();
  } catch (e) {
    console.error('\n探针异常：', e);
    process.exitCode = 1;
  } finally {
    try { chrome.kill(); } catch { /* ignore */ }
  }
})();
