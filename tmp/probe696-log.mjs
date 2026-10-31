// #696 调试信息流（对齐 Legado 书源调试）验收：真浏览器里逐行出现、时间轴格式、失败有错误行
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const PORT = 9313;
const APP = process.env.APP ?? 'http://127.0.0.1:3415';
const SHELL = path.join(homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox',
  '--disable-gpu', '--window-size=1500,1000', 'about:blank'], { stdio: 'ignore' });

let ws; let msgId = 0; const pending = new Map();
const send = (method, params = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} :: ${r.exceptionDetails.exception?.description}`);
  return r.result?.value;
};
let pass = 0, fail = 0;
const check = (ok, msg, extra) => { ok ? pass++ : fail++; console.log(ok ? '  OK  ' : '  FAIL', msg, extra === undefined ? '' : JSON.stringify(extra)); };

async function pickSource(q) {
  await evaluate(`(() => {
    const inp = document.querySelector('.src-panel .disc-search');
    if (!inp) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(inp, ${JSON.stringify(q)});
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(800);
  return await evaluate(`(() => {
    const el = document.querySelector('.ws-list .ws-item');
    if (!el) return null;
    el.click();
    return el.textContent.trim().slice(0, 40);
  })()`);
}

async function runChain() {
  await sleep(900);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.chain-tab')].find(x => /搜索全链/.test(x.textContent));
    if (b) b.click();
    return !!b;
  })()`);
  await sleep(400);
  await evaluate(`(() => {
    const inp = document.querySelector('.chain-in');
    if (!inp) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(inp, '剑来');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(200);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.chain-body .btn.primary')].find(x => /全链试跑/.test(x.textContent));
    if (b) b.click();
    return !!b;
  })()`);
}

async function main() {
  for (let i = 0; i < 40; i++) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(200); }
  }
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id).res(m.result); pending.delete(m.id); }
  };
  await new Promise((r) => (ws.onopen = r));
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: `${APP}/#/workshop` });
  const waitFor = async (expr, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await evaluate(expr)) return true; await sleep(200); }
    return false;
  };
  check(await waitFor(`!!document.querySelector('.src-panel .disc-search')`), '工坊源列表已渲染');

  // ---------- A. 成功的源（七猫）----------
  const picked = await pickSource('七猫');
  check(!!picked && picked.includes('七猫'), '选中七猫', picked);
  await runChain();
  check(await waitFor(`!!document.querySelector('.chain-sum')`, 90000), '搜索全链跑完');

  const logA = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.chain-log .cl-row')].map(r => ({
      ts: r.querySelector('.cl-ts')?.textContent.trim(),
      msg: r.querySelector('.cl-msg')?.textContent.trim(),
      cls: r.className,
    }));
    return {
      count: rows.length,
      head: document.querySelector('.cl-head')?.textContent.trim() ?? null,
      rows,
      mono: (() => { const el = document.querySelector('.chain-log');
        return el ? getComputedStyle(el).fontFamily : null; })(),
      scroll: (() => { const el = document.querySelector('.chain-log');
        return el ? { top: Math.round(el.scrollTop), h: Math.round(el.scrollHeight), vis: Math.round(el.clientHeight) } : null; })(),
    };
  })()`);
  console.log('  信息流行数 =', logA.count, '| 头 =', logA.head);
  console.log('  前 8 行 =', JSON.stringify(logA.rows.slice(0, 8), null, 1));
  check(logA.count >= 30, '信息流行数 ≥ 30（不是只有 4 段）', logA.count);
  check(logA.rows.every((r) => /^\[\d{2}:\d{2}\.\d{3}\]$/.test(r.ts ?? '')), '每行前缀都是 [mm:ss.mmm]', logA.rows.slice(0, 3).map((r) => r.ts));
  const allMsg = logA.rows.map((r) => r.msg).join('\n');
  for (const mark of ['⇒开始搜索关键字', '︾开始解析搜索页', '≡获取成功:', '┌获取书名', '└', '◇书籍总数:', '︽搜索页解析完成',
    '︾开始解析详情页', '︽详情页解析完成', '︾开始解析目录页', '┌获取目录列表', '◇目录总数:', '︽目录页解析完成',
    '︾开始解析正文页', '┌获取章节名称', '┌获取正文内容', '︽正文页解析完成']) {
    check(allMsg.includes(mark), `信息流含「${mark}」`);
  }
  // 值行必须真的带值（不是空壳）
  check(/└剑来/.test(allMsg), '书名值行有值（└剑来）', /└剑来/.test(allMsg));
  check(/└列表大小:\d+/.test(allMsg), '列表大小有数字');
  check(/◇目录总数:\d+/.test(allMsg), '目录总数有数字');
  check(/mono|Consolas|Menlo|monospace/i.test(logA.mono ?? ''), '信息流是等宽字体', logA.mono);
  // 跑完应自动滚到底（用户不用手动追）
  check(logA.scroll && (logA.scroll.h <= logA.scroll.vis + 4 || logA.scroll.top + logA.scroll.vis >= logA.scroll.h - 8),
    '信息流自动滚到底', logA.scroll);
  // `#696` 布局：右栏不再整栏滚动，信息流占剩余高度（不是一条缝）
  const layout = await evaluate(`(() => {
    const g = (s) => { const e = document.querySelector(s); if (!e) return null;
      const r = e.getBoundingClientRect(); return { h: Math.round(r.height), sh: Math.round(e.scrollHeight), ch: Math.round(e.clientHeight) }; };
    return {
      right: g('.ws-right'),
      log: g('.chain-log'),
      clamped: document.querySelectorAll('.chain-log .cl-msg.clamp').length,
      more: document.querySelectorAll('.chain-log .cl-more').length,
      flowOverflow: (() => { const e = document.querySelector('.ws-right'); return e ? getComputedStyle(e).overflowY : null; })(),
    };
  })()`);
  console.log('  布局 =', JSON.stringify(layout));
  check(layout.log && layout.log.h >= 200, '信息流高度 ≥ 200px（占满剩余空间）', layout.log?.h);
  check(layout.right && layout.right.sh <= layout.right.ch + 4, '右栏本身不再整栏滚动（信息流内部滚）', [layout.right?.sh, layout.right?.ch]);
  check(layout.clamped >= 1 && layout.more >= 1, '长行（简介/正文）默认折叠 + 有「展开」按钮', [layout.clamped, layout.more]);

  // 4 段时间轴仍然在（信息流不取代它）
  const tl = await evaluate(`[...document.querySelectorAll('.tl-row')].length`);
  check(tl === 4, '4 段时间轴仍在', tl);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('tmp/r696-log.png', Buffer.from(shot.data, 'base64'));
  console.log('  截图 => tmp/r696-log.png');

  // ---------- B. 失败的源（话本小说：搜索页改 JS 渲染 ⇒ 0 条）----------
  const pickedB = await pickSource('uu书库');
  check(!!pickedB && pickedB.includes('uu'), '选中 uu书库（站点 WAF，搜索必失败）', pickedB);
  await runChain();
  const doneB = await waitFor(`!!document.querySelector('.chain-sum')`, 90000);
  check(doneB, '失败源全链跑完（失败也要有结论）');
  const logB = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.chain-log .cl-row')].map(r => ({
      msg: r.querySelector('.cl-msg')?.textContent.trim(), cls: r.className }));
    return {
      rows,
      errs: rows.filter(r => /error/.test(r.cls)).map(r => r.msg),
      color: (() => { const el = document.querySelector('.chain-log .cl-row.error .cl-msg');
        return el ? getComputedStyle(el).color : null; })(),
      err: document.querySelector('.chain-fail, .chain-sum.bad')?.textContent.trim() ?? null,
    };
  })()`);
  console.log('  失败源信息流 =', JSON.stringify(logB.rows.slice(-6), null, 1));
  check(logB.rows.length >= 3, '失败也有信息流（不是空白）', logB.rows.length);
  const bAll = logB.rows.map((r) => r.msg).join('\n');
  check(/≡获取成功|︾开始解析搜索页/.test(bAll), '失败源也走到了「访问/解析」并留痕');
  check(/未获取到书籍/.test(bAll), '有「未获取到书籍」结论行', bAll.slice(0, 200));
  check(logB.errs.length >= 1, '至少一条 error 级日志', logB.errs);
  check(!!logB.color && /rgb\(2[0-9]{2}/.test(logB.color), 'error 行标红', logB.color);

  console.log(`\n结果：pass=${pass} fail=${fail}`);
}

main().catch((e) => { console.error('探针异常:', e); fail++; }).finally(() => {
  try { chrome.kill(); } catch {}
  process.exit(fail ? 1 : 0);
});
