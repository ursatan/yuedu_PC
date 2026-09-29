/**
 * 规则工坊：源编辑界面标题栏的**登录**按钮（2026-09-29 用户实测 ②）。
 *
 * 症状：有登录相关规则的源，点标题栏「登录」**没有任何界面打开** ——
 * 旧实现自己写了一套简易流程（GET `/login` → 是 `js` 就 POST，否则**只往底部写一句提示**），
 * 而书院发现页用的是 `SourceLoginDialog`（表单 / 按钮行 / LoginUiV2 / 打开登录窗口 / 清除登录…）。
 * 两套东西 ⇒ 用户看到「请在桌面端打开登录窗口」却什么都没发生。
 * 现在工坊直接用**同一个对话框组件**，本探针就是这条回归锁。
 *
 * ## 断言分三段（每段都能单独失败）
 *  ① **按钮可见性看 `loginKind`，不是只看 `loginUrl`**：
 *     `loginUi` 表单型（kind=`ui`）也要出按钮；`loginKind=none` 的源**不许**出（反向锁）。
 *  ② kind=`ui` 的源：点「登录」→ **对话框真的打开**（`.lg-panel` + 标题含源名 + 有关闭按钮）。
 *  ③ kind=`url` 的源（用户的原始案例）：点「登录」→ 对话框打开 **且** 确实按 url 形态去拉登录窗口。
 *
 * ## 探针不会在你桌面上弹浏览器窗口
 * 启动服务端时把 `YUEDU_CHROMIUM_PATH_FULL` 指到一个**存在但不是浏览器**的文件
 * （用仓库里现成的 js 文件）——`findFullChromium()` 会返回它，`spawnBrowser` 随即失败。
 * 于是 ③ 的「打开登录窗口」在探针里**必然失败**，我们断言的正是「**确实去拉了窗口**」
 * （失败提示写在 `.lg-win .lg-hint`）——这比让它成功更可控：不会留下一个真窗口。
 *
 * 用法：
 *   PORT=3407 YUEDU_DATA_DIR=tmp/e2e-x YUEDU_BOOK_DIR=data/sources/book-482 \
 *   YUEDU_CHROMIUM_PATH_FULL=apps/desktop/xhr-sync-worker.js … node server-bundle.mjs
 *   APP=http://127.0.0.1:3407 node scripts/probe-workshop-login.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9244;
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
const nav = async (hash, ms = 5000) => {
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}${hash}` });
  await sleep(ms);
};
async function waitFor(fn, ms = 20_000, step = 300) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

/* ---------------- 页面内的小工具 ---------------- */

/** 标题栏里文案完全等于 `text` 的按钮（避开「登录信息」这类包含关系） */
const headBtn = (text) => `(() => {
  const b = [...document.querySelectorAll('.we-head .btn')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(text)});
  return b ? 'y' : 'n';
})()`;
const clickHeadBtn = (text) => `(() => {
  const b = [...document.querySelectorAll('.we-head .btn')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(text)});
  if (!b) return 'no-btn';
  b.click();
  return 'ok';
})()`;
/** 登录对话框是否打开 + 标题 + 有没有关闭按钮 */
const dialogState = `(() => {
  const p = document.querySelector('.lg-panel');
  if (!p) return null;
  return {
    title: (p.querySelector('.lg-head h4')?.textContent || '').trim(),
    hasClose: !![...p.querySelectorAll('.lg-head .btn')].find((b) => (b.textContent || '').trim() === '关闭'),
    /** 登录窗口那一段的提示（证明按 url 形态确实去拉了窗口） */
    winHint: (p.querySelector('.lg-win .lg-hint')?.textContent || '').trim(),
    /** 「保存并登录 / 保存登录信息」主按钮（说明这是真登录界面，不是一句提示）。
     *  用 :scope > 限定**面板直属**的 .lg-foot —— 登录窗口那一段里也有一个 .lg-foot.primary */
    primary: (p.querySelector(':scope > .lg-foot .btn.primary')?.textContent || '').trim(),
  };
})()`;
const closeDialog = `(() => {
  const p = document.querySelector('.lg-panel');
  const b = p && [...p.querySelectorAll('.lg-head .btn')].find((x) => (x.textContent || '').trim() === '关闭');
  if (!b) return 'no-btn';
  b.click();
  return 'ok';
})()`;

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

  /* ---------- 预言机：按 loginKind 从接口挑样本（不拿界面自己比自己） ---------- */
  const all = ((await (await fetch(`${APP}/api/sources`)).json()).sources ?? []);
  const by = (k) => all.filter((s) => s.loginKind === k);
  const byName = (name) => all.find((s) => String(s.name ?? '').includes(name));
  const urlSrc = byName('腾讯漫画') ?? by('url')[0];
  const uiSrc = by('ui')[0];
  const noneSrc = by('none')[0];
  console.log(`     预言机：url ${by('url').length} · ui ${by('ui').length} · js ${by('js').length} · none ${by('none').length}`);
  console.log(`     样本：url=「${urlSrc?.name}」· ui=「${uiSrc?.name}」· none=「${noneSrc?.name}」`);
  check(!!urlSrc && !!uiSrc && !!noneSrc, '三种样本都能从接口里挑到');
  // ★ 按钮可见性现在读 `loginKind`（服务端由 loginUrl + loginUi 一起算），不再只看 loginUrl。
  //   前提是**每个源都带这个字段** —— 少了它就会静默退回旧判据，所以这条必须锁住。
  check(
    all.every((s) => typeof s.loginKind === 'string' && s.loginKind),
    '每个源都带 loginKind（按钮可见性依赖它，不是只看 loginUrl）',
  );
  console.log(
    `     注：本语料**没有**「只有 loginUi、没有 loginUrl」的源（ui 型的 loginUrl 是 JS 脚本，非空）\n` +
    `     ⇒ 旧判据 !!loginUrl 在当前语料上恰好等价；改判据是为语义正确，将来这类源不会再漏按钮。`,
  );

  /* ---------- ① 反向锁：loginKind=none 的源不该有登录按钮 ---------- */
  console.log('\n【① loginKind=none 的源：标题栏不该有「登录」按钮】');
  await nav(`#/workshop?id=${encodeURIComponent(noneSrc.id)}`);
  await waitFor(async () => (await evaluate(`!!document.querySelector('.we-head')`)) ? 'y' : null);
  check((await evaluate(headBtn('登录'))) === 'n', `「${noneSrc.name}」无「登录」按钮`);
  check((await evaluate(headBtn('登录信息'))) === 'n', `「${noneSrc.name}」也无「登录信息」按钮`);

  /* ---------- ② kind=ui：点「登录」必须真的打开登录界面 ---------- */
  console.log('\n【② kind=ui 的源：点「登录」要打开登录界面】');
  await nav(`#/workshop?id=${encodeURIComponent(uiSrc.id)}`);
  await waitFor(async () => (await evaluate(`!!document.querySelector('.we-head')`)) ? 'y' : null);
  check((await evaluate(headBtn('登录'))) === 'y', `「${uiSrc.name}」（loginKind=ui）有「登录」按钮`);
  check((await evaluate(dialogState)) === null, '点之前没有对话框（否则下面「打开了」是空转断言）');
  check((await evaluate(clickHeadBtn('登录'))) === 'ok', '点「登录」');
  const dlg = await waitFor(async () => (await evaluate(dialogState)) ?? null, 12_000, 250);
  check(!!dlg, '★ 登录对话框已打开（这就是用户报的「点击没有打开登录界面」）');
  check(!!dlg && dlg.title.includes(uiSrc.name), `对话框标题含源名（实得「${dlg?.title}」）`);
  check(!!dlg && dlg.hasClose, '对话框有关闭按钮');
  check(!!dlg && dlg.primary.length > 0, `对话框底部有提交按钮「${dlg?.primary}」（说明是真登录界面）`);
  check((await evaluate(closeDialog)) === 'ok', '点「关闭」');
  check((await evaluate(dialogState)) === null, '关闭后对话框消失（不会卡住页面）');

  /* ---------- ③ kind=url（用户原始案例）：打开界面 + 确实去拉了登录窗口 ---------- */
  console.log('\n【③ kind=url 的源（腾讯漫画同形态）：打开界面 + 去拉登录窗口】');
  await nav(`#/workshop?id=${encodeURIComponent(urlSrc.id)}`);
  await waitFor(async () => (await evaluate(`!!document.querySelector('.we-head')`)) ? 'y' : null);
  check((await evaluate(headBtn('登录'))) === 'y', `「${urlSrc.name}」（loginKind=url）有「登录」按钮`);
  check((await evaluate(clickHeadBtn('登录'))) === 'ok', '点「登录」');
  const dlg2 = await waitFor(async () => (await evaluate(dialogState)) ?? null, 12_000, 250);
  check(!!dlg2, '★ 登录对话框已打开');
  // autoWindow：`url`/`config-url` 形态开对话框就会去拉登录窗口。探针把
  // `YUEDU_CHROMIUM_PATH_FULL` 指到了非浏览器文件 ⇒ 这一步必然失败，我们断言的是「确实做了这一步」。
  const hint = await waitFor(async () => {
    const s = await evaluate(dialogState);
    return s && s.winHint ? s.winHint : null;
  }, 20_000, 400);
  check(!!hint, `★ 确实按 url 形态去拉登录窗口（提示：「${String(hint).slice(0, 60)}」）`);
  check(
    !!hint && /打开失败|已打开|已复用/.test(hint),
    '该提示是「打开失败 / 已打开 / 已复用」三者之一（不是旧版那句「请在桌面端打开登录窗口」）',
  );
  await evaluate(closeDialog);
} catch (e) {
  fail++;
  console.log('  ❌ 探针异常：', e.message);
} finally {
  console.log(`\n===== ${pass} 通过 / ${fail} 失败 =====`);
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
  process.exit(fail ? 1 : 0);
}
