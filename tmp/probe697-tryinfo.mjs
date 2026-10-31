// #697 四条验收：①胶囊≤3且只 url 类 ②「试跑信息」合并成一块 ③换源清空+取消 ④订阅源全链可跑
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const PORT = 9314;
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
  await sleep(700);
  return await evaluate(`(() => {
    const el = document.querySelector('.ws-list .ws-item');
    if (!el) return null;
    el.click();
    return el.textContent.trim().slice(0, 40);
  })()`);
}
const tab = (re) => evaluate(`(() => { const b=[...document.querySelectorAll('.chain-tab')].find(x=>/${re}/.test(x.textContent)); if(b) b.click(); return !!b; })()`);
const clickRun = () => evaluate(`(() => { const b=[...document.querySelectorAll('.chain-body .btn.primary')].find(x=>/全链试跑/.test(x.textContent)); if(b) b.click(); return !!b; })()`);
const waitFor = async (expr, ms = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await evaluate(expr)) return true; await sleep(200); }
  return false;
};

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
  check(await waitFor(`!!document.querySelector('.src-panel .disc-search')`), '工坊已渲染');

  // ---------- ① 胶囊：≤3 且只认 url 类 ----------
  const jp = await pickSource('荔枝');
  check(!!jp && jp.includes('荔枝'), '选中荔枝短剧（它有 6+ 个分类）', jp);
  await tab('发现全链');
  await waitFor(`document.querySelectorAll('.chain-caps .cap').length > 0 || !!document.querySelector('.chain-caps .chain-hint')`, 20000);
  const caps = await evaluate(`[...document.querySelectorAll('.chain-caps .cap')].map(x=>x.textContent.trim())`);
  check(caps.length > 0 && caps.length <= 3, '分类胶囊 ≤ 3 个', caps);

  // ---------- ② 合并成一块「试跑信息」 ----------
  await clickRun();
  await waitFor(`!!document.querySelector('.chain-sum')`, 90000);
  const merged = await evaluate(`(() => {
    const box = document.querySelector('.try-box');
    return {
      hasBox: !!box,
      title: box?.querySelector('.try-title')?.textContent.trim() ?? null,
      meta: box?.querySelector('.try-meta')?.textContent.trim() ?? null,
      sumInside: !!box?.querySelector('.chain-sum'),
      stagesInside: box?.querySelectorAll('.chain-timeline .tl-row').length ?? 0,
      logInside: !!box?.querySelector('.chain-log'),
      logRows: box?.querySelectorAll('.chain-log .cl-row').length ?? 0,
      // 旧的两块：独立标题「调试信息流」必须消失
      oldHead: document.querySelectorAll('.cl-head').length,
      oldWrap: document.querySelectorAll('.chain-log-wrap').length,
    };
  })()`);
  console.log('  合并块 =', JSON.stringify(merged));
  check(merged.hasBox && merged.title === '试跑信息', '有一块标题为「试跑信息」', merged.title);
  check(merged.sumInside && merged.stagesInside === 4 && merged.logInside, '结论 + 4 段时间轴 + 逐行回执在同一块内', merged);
  check(merged.oldHead === 0 && merged.oldWrap === 0, '旧的独立「调试信息流」标题/容器已移除', [merged.oldHead, merged.oldWrap]);
  check(merged.logRows >= 20, '块内回执行数 ≥ 20', merged.logRows);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('tmp/r697-merged.png', Buffer.from(shot.data, 'base64'));
  console.log('  截图 => tmp/r697-merged.png');

  // ---------- ③ 换源 ⇒ 清空 + 取消 ----------
  // 先起一条慢链（荔枝发现链 10s+），跑到一半换源
  await clickRun();
  await sleep(2500);
  const mid = await evaluate(`({
    running: !!document.querySelector('.chain-flow .chain-hint') ||
             !!document.querySelector('.chain-running'),
    rows: document.querySelectorAll('.chain-log .cl-row').length,
  })`);
  console.log('  换源前 =', JSON.stringify(mid));
  const other = await pickSource('七猫');
  check(!!other && other.includes('七猫'), '跑到一半切换源（七猫）', other);
  await sleep(1200);
  const after = await evaluate(`({
    rows: document.querySelectorAll('.chain-log .cl-row').length,
    box: !!document.querySelector('.try-box'),
    running: [...document.querySelectorAll('.chain-hint')].some(x => /正在跑/.test(x.textContent)),
  })`);
  console.log('  换源后 =', JSON.stringify(after));
  check(after.rows === 0, '★ 换源后信息流被清空（旧 bug：保留上个源的日志）', after.rows);
  check(!after.running, '换源后不再显示「正在跑」（试跑已取消）', after.running);
  // 再等 5s 看会不会又冒出新行（没取消干净的话，被 abort 前的帧还会继续进来）
  await sleep(5000);
  const after2 = await evaluate(`document.querySelectorAll('.chain-log .cl-row').length`);
  check(after2 === 0, '取消后 5s 内没有新日志再进来', after2);

  // ---------- ④ 订阅源：发现全链 4 段都要执行 ----------
  const rss = await pickSource('AI24');
  check(!!rss && /AI24/i.test(rss), '选中订阅源 AI24', rss);
  await tab('发现全链');
  await sleep(1200);
  await clickRun();
  const okRss = await waitFor(`!!document.querySelector('.chain-sum')`, 90000);
  const rssOut = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.chain-timeline .tl-row')].map(r => ({
      name: r.querySelector('.tl-head b')?.textContent.trim(),
      ms: r.querySelector('.tl-ms')?.textContent.trim(),
      detail: r.querySelector('.tl-detail')?.textContent.trim() ?? null,
      cls: r.className.replace('tl-row','').trim(),
    }));
    return { sum: document.querySelector('.chain-sum')?.textContent.trim() ?? null, rows };
  })()`);
  console.log('  订阅源发现链 =', JSON.stringify(rssOut, null, 1));
  check(okRss && !!rssOut.sum, '订阅源发现全链跑完', rssOut.sum);
  check(rssOut.rows.length === 4 && rssOut.rows.every((r) => r.cls === 'pass'), '★ 4 段全部执行且通过（旧：全「未执行」）', rssOut.rows.map((r) => r.cls));
  check(rssOut.rows.some((r) => /HTML 正文/.test(r.detail ?? '')), '正文段认出「HTML 正文」形态', rssOut.rows.map((r) => r.detail));

  console.log(`\n结果：pass=${pass} fail=${fail}`);
}

main().catch((e) => { console.error('探针异常:', e); fail++; }).finally(() => {
  try { chrome.kill(); } catch {}
  process.exit(fail ? 1 : 0);
});
