/**
 * `#257` 净化规则的 **`@js:` 替换** —— 真浏览器端到端验收。
 *
 * ## 跑法（**临时实例**，绝不碰用户那台 3000）
 * ```bash
 * cd F:/yuedu_PC
 * PORT=3458 YUEDU_DATA_DIR=tmp/e2e-257 YUEDU_BOOK_DIR=tmp/e2e-257-src \
 *   YUEDU_CMS_DIR=tmp/e2e-257-cms node apps/desktop/server-bundle.mjs &
 * APP=http://127.0.0.1:3458 node scripts/probe-257-js-replace.mjs
 * ```
 * 用**内置 demo 引擎**（`apps/server/src/demo-engine.ts`）：不碰外网、正文完全确定 ——
 * 12 段，每段都含 `演示正文段落` / `夜色沉沉` / `试炼即将开始`。
 *
 * ## 判据（★ = 防空转）
 *  A 段（设置页，走**对话框**）：
 *   A1 ★ 修好 `#260` 之后的新结构：`[data-rr-dlg-*]` 对话框能建规则（老的 `[data-rr-e-*]` 已不存在）；
 *   A2 ★ **服务端真值**：`GET /api/user/replace-rules` 里三条都在，且 `@js:` 两条 `replacement`
 *      以 `@js:` 开头、`isRegex=true`（界面能显示 ≠ 真的存住/存对）。
 *  B 段（三条全**停用** —— 先记原文）：
 *   B1 ★ 正文 = 原文（三种标记都在，且不含 `[JS6]` / `PLAIN_OK`）。
 *  C 段（**同一次页面加载内**把三条都打开 —— 决定性）：
 *   C1 ★ JS 正常那条：正文出现 `[JS6]`。**`[JS6]` 只可能由 JS 算出来**
 *      （脚本是 `'[JS' + result.length + ']'`，`result` 没绑上就会 `.length` 报错）
 *      ⇒ 一条断言同时证明「JS 真的跑了」+「`result` 绑定正确」+「返回值回填正文」。
 *   C2 ★ 纯文本对照那条：正文出现 `PLAIN_OK` ⇒ **净化管线此刻是活的**。
 *      没有这条，C3 的「没变」也可能是「管线压根没跑」造成的假通过。
 *   C3 ★★ JS **报错**那条：正文**仍含**「夜色沉沉」（该条被跳过、正文保持原样，
 *      上游 `catch (e: Exception)` 就是这个语义 —— 不是改成空串、也不是改成原文以外的东西）。
 *   C4 ★★ 留痕：页面 console 里出现**点名该规则**的 `@js:` 求值失败
 *      ⇒ 证明 C3 的「没变」是「**试过并失败**」而不是「压根没试」。
 *   C5 ★ 成对收尾：把 JS 正常那条**停用**后刷新 ⇒ `[JS6]` 消失、回到「演示正文段落」
 *      ⇒ 证明 C1 的变化确实由这条规则的启停状态决定。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT ?? 9277);
const APP = process.env.APP ?? 'http://127.0.0.1:3458';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** demo 正文里**恒定**出现的三个标记（见 `apps/server/src/demo-engine.ts:101`） */
const MARK_A = '演示正文段落'; // 6 个字符 ⇒ `'[JS' + result.length + ']'` = `[JS6]`
const MARK_B = '夜色沉沉';
const MARK_C = '试炼即将开始';
const JS_OUT = '[JS6]';
const PLAIN_OUT = 'PLAIN_OK';

/** 三条规则的脚本/替身（名字里带 `#257`，方便在 console 留痕里点名） */
const R_JS_OK = { name: '#257 探针·JS正常', patch: MARK_A, repl: `@js:'[JS' + result.length + ']'` };
const R_JS_BAD = { name: '#257 探针·JS报错', patch: MARK_B, repl: '@js:zzz.nope()' };
const R_PLAIN = { name: '#257 探针·纯文本对照', patch: MARK_C, repl: PLAIN_OUT };
const ALL = [R_JS_OK, R_JS_BAD, R_PLAIN];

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

/* ---------------- 服务端真值（不看界面） ---------------- */
async function serverRules() {
  const j = await (await fetch(`${APP}/api/user/replace-rules`)).json();
  return j.rules ?? [];
}
async function delRule(id) {
  await fetch(`${APP}/api/user/replace-rules?id=${encodeURIComponent(String(id))}`, { method: 'DELETE' });
}

/* ---------------- 设置页：净化分区 ---------------- */
async function gotoPurify() {
  await nav('#/settings', 4500);
  const r = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => x.textContent.trim() === '净化');
    if (!b) return 'no-nav:' + [...document.querySelectorAll('.settings-nav-item')].map((x) => x.textContent.trim()).join('/');
    b.click();
    return 'ok';
  })()`);
  await sleep(700);
  return r;
}

/** 新建一条规则（走 `#260` 之后的**对话框**；`isRegex` 默认就是 true） */
async function addRule({ name, patch, repl }) {
  const at = await gotoPurify();
  if (at !== 'ok') return at;
  await evaluate(`(() => { document.querySelector('[data-rr-new]').click(); return 1; })()`);
  if (!(await waitFor(`!!document.querySelector('[data-rr-dlg]')`, 6000))) return 'no-dlg';
  const fill = (sel, val) => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return 'no-el:' + ${JSON.stringify(sel)};
    el.value = ${JSON.stringify(val)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`);
  const f = [await fill('[data-rr-dlg-name]', name),
    await fill('[data-rr-dlg-pattern]', patch),
    await fill('[data-rr-dlg-replacement]', repl)];
  if (f.some((x) => x !== 'ok')) return `fill:${f.join(',')}`;
  // `@js:` 只在 `isRegex=true` 时求值 ⇒ 必须确认那个勾是上的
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

/** 按名字找到那一行，按需点启停开关（返回 'ok' / 'already' / 诊断串） */
const setEnabled = (name, want) => evaluate(`(() => {
  const row = [...document.querySelectorAll('[data-rr-row]')].find(
    (r) => (r.querySelector('[data-rr-name]')?.textContent ?? '').trim() === ${JSON.stringify(name)});
  if (!row) return 'no-row:' + [...document.querySelectorAll('[data-rr-name]')].map((x) => x.textContent.trim()).join('/');
  const on = row.dataset.rrOn === '1';
  if (on === ${want}) return 'already';
  const t = row.querySelector('[data-rr-toggle]');
  if (!t) return 'no-toggle';
  t.click();
  return 'ok';
})()`);

async function setAllEnabled(want) {
  const bad = [];
  for (const r of ALL) {
    const at = await gotoPurify();
    if (at !== 'ok') return at;
    const res = await setEnabled(r.name, want);
    if (res !== 'ok' && res !== 'already') bad.push(`${r.name}=${res}`);
    await sleep(700);
  }
  return bad.length ? bad.join(';') : 'ok';
}

/** 全局开关：只在「净化」分区渲染的那一个（另一个 `data-rr-global` 在「阅读记录」行，不共屏） */
const GLOBAL_SEL = `(() => {
  const row = [...document.querySelectorAll('.setting-row')].find((r) => /正文默认启用净化/.test(r.textContent));
  return row ? row.querySelector('[data-rr-global] input') : null;
})()`;

async function ensureGlobalOn() {
  const at = await gotoPurify();
  if (at !== 'ok') return at;
  const st = await evaluate(`(() => { const el = ${GLOBAL_SEL}; return el ? el.checked : 'no-el'; })()`);
  if (st === 'no-el') return 'no-el';
  if (st) return 'already';
  await evaluate(`(() => { const el = ${GLOBAL_SEL}; if (el) el.click(); return 1; })()`);
  await sleep(800);
  return 'ok';
}

/* ---------------- 阅读：打开 demo 书的第一章 ---------------- */
async function openChapter() {
  await nav('#/search', 4000);
  const chip = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.cat-chip')].find((x) => x.textContent.includes('demo'));
    if (!b) return 'no-demo-chip:' + [...document.querySelectorAll('.cat-chip')].map((x) => x.textContent.trim()).slice(0, 8).join('/');
    b.click();
    return 'ok';
  })()`);
  if (chip !== 'ok') return chip;
  await sleep(600);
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

const bodyText = () => evaluate(`(() => {
  const c = document.querySelector('.rd-content');
  return c ? c.textContent || '' : null;
})()`);

const count = (hay, needle) => {
  if (!hay) return 0;
  let n = 0;
  let i = hay.indexOf(needle);
  while (i !== -1) { n++; i = hay.indexOf(needle, i + needle.length); }
  return n;
};

async function main() {
  console.log('\n===== A. 设置页：对话框建三条规则（含服务端真值）=====');
  for (const r of await serverRules()) await delRule(r.id); // 清干净，避免上一轮残留
  const g = await ensureGlobalOn();
  check(g === 'ok' || g === 'already', `「正文默认启用净化」已打开（${g}）`);
  if (g !== 'ok' && g !== 'already') { finish(); return; }

  for (const r of ALL) {
    const res = await addRule(r);
    check(res === 'ok', `A1 对话框建规则「${r.name}」（${res}）`);
    if (res !== 'ok') { finish(); return; }
  }

  const s0 = await serverRules();
  check(s0.length === 3, `A2 ★ 服务端有 3 条规则（实际 ${s0.length}）`);
  for (const r of ALL) {
    const hit = s0.find((x) => x.name === r.name);
    check(!!hit, `A2 ★ 服务端存住了「${r.name}」`);
    if (!hit) continue;
    const js = r.repl.startsWith('@js:');
    check(
      hit.replacement === r.repl && hit.isRegex === true,
      `A2 ★「${r.name}」replacement 一字不差 + isRegex=true（${
        JSON.stringify({ repl: hit.replacement === r.repl, isRegex: hit.isRegex })})`,
    );
    if (js) {
      check(
        hit.replacement.startsWith('@js:') && hit.scopeContent === true,
        `A2 ★「${r.name}」@js: 前缀在 + 作用于正文（scopeContent=${hit.scopeContent}）`,
      );
    }
  }

  /* ---------------- B. 全停用 = 原文 ---------------- */
  console.log('\n===== B. 三条全停用 ⇒ 必须是原文（先记基线）=====');
  const off = await setAllEnabled(false);
  check(off === 'ok', `三条都停用（${off}）`);
  const s1 = await serverRules();
  check(s1.every((r) => r.isEnabled === false), `B0 服务端确认 isEnabled=false（${s1.map((r) => r.isEnabled).join('/')}）`);

  const op1 = await openChapter();
  check(op1 === 'ok', `打开 demo 书的第一章（${op1}）`);
  if (op1 !== 'ok') { finish(); return; }
  const base = await bodyText();
  check(
    !!base && base.includes(MARK_A) && base.includes(MARK_B) && base.includes(MARK_C)
      && !base.includes(JS_OUT) && !base.includes(PLAIN_OUT),
    `B1 ★ 正文是原文（三种标记都在=${!!base?.includes(MARK_A)}/${!!base?.includes(MARK_B)}/${!!base?.includes(MARK_C)}`
      + `，不含 ${JS_OUT}=${!base?.includes(JS_OUT)}，不含 ${PLAIN_OUT}=${!base?.includes(PLAIN_OUT)}）`,
  );
  console.log(`     原文里「${MARK_A}」出现 ${count(base, MARK_A)} 次`);

  /* ---------------- C. 三条全启用 = 决定性 ---------------- */
  console.log('\n===== C. 三条全启用：一个成功 / 一个报错 / 一个纯文本（同一次加载）=====');
  consoleLines.length = 0; // 只看这一段之后的留痕
  const on = await setAllEnabled(true);
  check(on === 'ok', `三条都启用（${on}）`);
  const s2 = await serverRules();
  check(s2.every((r) => r.isEnabled === true), `C0 服务端确认 isEnabled=true（${s2.map((r) => r.isEnabled).join('/')}）`);

  const op2 = await openChapter();
  check(op2 === 'ok', `重新打开同一章（${op2}）`);
  const after = await bodyText();

  check(
    !!after && after.includes(JS_OUT),
    `C1 ★ JS 正常那条生效：正文出现 ${JS_OUT}（${MARK_A} 6 字 ⇒ JS 算出来的，纯文本替换不可能产生）`
      + `，出现 ${count(after, JS_OUT)} 次`,
  );
  check(
    !!after && !after.includes(MARK_A),
    `C1 ★ 且不再含「${MARK_A}」（${!after?.includes(MARK_A)}）—— 逐匹配替换，不是只换第一处`,
  );
  check(
    !!after && after.includes(PLAIN_OUT),
    `C2 ★ 纯文本对照那条也生效（含 ${PLAIN_OUT}=${!!after?.includes(PLAIN_OUT)}）⇒ 净化管线此刻是活的`,
  );
  check(
    !!after && after.includes(MARK_B),
    `C3 ★★ JS 报错那条被跳过、正文保持原样（仍含「${MARK_B}」=${!!after?.includes(MARK_B)}）`,
  );

  const warnLine = consoleLines.find((l) => l.includes(R_JS_BAD.name) && l.includes('@js:'));
  check(
    !!warnLine,
    `C4 ★★ 留痕点名了那条坏脚本（${warnLine ? warnLine.slice(0, 110) : `未找到；console 现有 ${consoleLines.length} 条`}）`,
  );

  /* ---------------- C5. 成对收尾 ---------------- */
  console.log('\n===== C5. 成对收尾：停用 JS 正常那条 ⇒ 必须回到原文 =====');
  const dump = (s) => `服务端=[${s.map((r) => `${r.name.replace('#257 探针·', '')}:${r.isEnabled ? 'on' : 'off'}`).join(' ')}]`;
  console.log(`  [dbg] 切换前 ${dump(await serverRules())}`);
  const at = await gotoPurify();
  const domRows = await evaluate(`(() => [...document.querySelectorAll('[data-rr-row]')].map(
    (r) => (r.querySelector('[data-rr-name]')?.textContent ?? '').trim().replace('#257 探针·', '') + ':' + r.dataset.rrOn))()`);
  console.log(`  [dbg] DOM 行 = ${JSON.stringify(domRows)}`);
  const one = at === 'ok' ? await setEnabled(R_JS_OK.name, false) : at;
  check(one === 'ok' || one === 'already', `停用「${R_JS_OK.name}」（${one}）`);
  // ★ 差分同步是 fire-and-forget ⇒ 落盘要等；同时必须钉死「切一条不能弄丢别的」
  let s3 = [];
  for (let i = 0; i < 20; i++) {
    s3 = await serverRules();
    if (s3.length === 3 && s3.find((r) => r.name === R_JS_OK.name)?.isEnabled === false) break;
    await sleep(500);
  }
  console.log(`  [dbg] 切换后 ${dump(s3)}`);
  check(
    s3.length === 3,
    `C5 ★ 切换一条规则后服务端**仍是 3 条**（实际 ${s3.length}：${dump(s3)}）—— 差分同步不得弄丢别的规则`,
  );
  check(
    s3.find((r) => r.name === R_JS_OK.name)?.isEnabled === false,
    'C5 服务端确认它已停用',
  );
  check(
    s3.find((r) => r.name === R_PLAIN.name)?.isEnabled === true,
    'C5 ★ 纯文本那条在服务端**仍是启用**（切一条不影响另一条）',
  );
  const op3 = await openChapter();
  check(op3 === 'ok', `再打开同一章（${op3}）`);
  const back = await bodyText();
  check(
    !!back && back.includes(MARK_A) && !back.includes(JS_OUT),
    `C5 ★ 停用后回到原文（含「${MARK_A}」=${!!back?.includes(MARK_A)}，不含 ${JS_OUT}=${!back?.includes(JS_OUT)}）`,
  );
  check(
    !!back && back.includes(PLAIN_OUT),
    `C5 ★ 纯文本那条**仍在生效**（含 ${PLAIN_OUT}）⇒ 上面「回到原文」是该条被停用的结果，不是管线挂了`,
  );

  // 收尾：清掉探针规则（别把状态留在服务端）
  for (const r of await serverRules()) await delRule(r.id);
  console.log(`\n  收尾：规则已清空（剩 ${(await serverRules()).length} 条）`);

  finish();
}

function finish() {
  if (consoleLines.length) {
    console.log('\n----- 页面 console（截前 12 条）-----');
    for (const l of consoleLines.slice(0, 12)) console.log('   ', l);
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
      if (txt) consoleLines.push(`[${m.params.type}] ${txt.slice(0, 220)}`);
      return;
    }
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
