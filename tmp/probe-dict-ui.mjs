/**
 * 4-5 字典**界面**冒烟（CDP）：字典管理页能开、规则能列、试查能出结果。
 * 用法：APP=http://127.0.0.1:3403 node tmp/probe-dict-ui.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9255;
const APP = process.env.APP ?? 'http://127.0.0.1:3403';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0; let fail = 0;
const check = (ok, msg) => { ok ? pass++ : fail++; console.log(ok ? '  ✅' : '  ❌', msg); };

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1280,900', 'about:blank',
], { stdio: 'ignore' });
let ws; let msgId = 0;
const pending = new Map();
const send = (method, params = {}) => {
  const id = ++msgId; ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} :: ${r.exceptionDetails.exception?.description}`);
  return r.result?.value;
}
try {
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
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');

  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/dict` });
  await sleep(2500);
  const nav = await evaluate(`(() => ({
    title: document.querySelector('h3')?.textContent ?? '',
    // 导航项是 el-menu-item（渲染成 li），不是 a/button
    navHasDict: [...document.querySelectorAll('.menu-item, li, a, button')].some((e) => /字典/.test(e.textContent || '')),
    rows: [...document.querySelectorAll('.dict-row .dict-name')].map((e) => e.textContent.trim()),
    hasBuiltinFoot: /海词英文/.test(document.querySelector('.foot')?.textContent ?? ''),
  }))()`);
  console.log('  字典页:', JSON.stringify(nav));
  check(nav.rows.length >= 3, `内置 3 条字典规则已列出：${nav.rows.join(' / ')}`);
  check(nav.navHasDict, '左侧「工具」组里有「字典」入口');

  // 试查（走服务端 /api/dict/query）
  await evaluate(`(() => {
    const i = document.querySelector('.kw');
    i.value = 'hello';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    return 1;
  })()`);
  await sleep(200);
  await evaluate(`[...document.querySelectorAll('button')].find((b) => /查词/.test(b.textContent))?.click()`);
  for (let i = 0; i < 400; i += 1) {
    const done = await evaluate(`!document.querySelector('.dict-sec') ? false : !/查询中/.test(document.body.textContent)`).catch(() => false);
    if (done) break;
    await sleep(150);
  }
  const res = await evaluate(`(() => {
    const secs = [...document.querySelectorAll('.dict-sec')];
    return secs.map((s) => ({
      name: s.querySelector('.dict-sec-name')?.textContent.replace(/\\s+/g, ' ').trim(),
      len: (s.querySelector('.dict-html')?.textContent ?? '').length,
      err: s.querySelector('.err-text')?.textContent?.slice(0, 60) ?? '',
    }));
  })()`);
  console.log('  试查结果:', JSON.stringify(res, null, 1));
  check(res.length >= 3, `三条字典都被查询（${res.length} 条结果）`);
  check(res.some((r) => r.len > 50), `至少一条返回了正文（最长 ${Math.max(0, ...res.map((r) => r.len))} 字）`);
  console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
process.exit(fail ? 1 : 0);
