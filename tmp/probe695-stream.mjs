// #695 全链试跑流式化验收：点「全链试跑」后，时间轴必须**边跑边长**
// 判据（确定性）：跑的过程中存在某个采样点 —— 汇总条未出现、已有段 ✓、后面还有段标「…」
// 老实现（一次性接口）在整个 10~20s 里只有一行「正在跑…」，时间轴要等 done 才出现 ⇒ 采样点永远不满足。
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const PORT = 9312;
const APP = process.env.APP ?? 'http://127.0.0.1:3415';
const SRC_QUERY = process.env.SRC_QUERY ?? '荔枝';
const SHELL = path.join(homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox',
  '--disable-gpu', '--window-size=1500,960', 'about:blank'], { stdio: 'ignore' });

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

const SNAP = `(() => {
  const rows = [...document.querySelectorAll('.tl-row')].map(r => ({
    name: r.querySelector('.tl-head b')?.textContent.trim(),
    ms: r.querySelector('.tl-ms')?.textContent.trim(),
    cls: r.className.replace('tl-row', '').trim(),
  }));
  return {
    sum: document.querySelector('.chain-sum')?.textContent.trim() ?? null,
    hint: document.querySelector('.chain-flow .chain-hint')?.textContent.trim() ?? null,
    rows,
  };
})()`;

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
  await sleep(2500);

  const waitFor = async (expr, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await evaluate(expr)) return true; await sleep(200); }
    return false;
  };

  check(await waitFor(`!!document.querySelector('.workshop')`), '工坊已渲染');
  check(await waitFor(`!!document.querySelector('.src-panel .disc-search')`, 15000), '源过滤框已渲染');
  // 选源（荔枝短剧：发现链 10~20s，足够采样）
  await evaluate(`(() => {
    const inp = document.querySelector('.src-panel .disc-search');
    if (!inp) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(inp, ${JSON.stringify(SRC_QUERY)});
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(700);
  const picked = await evaluate(`(() => { const el = document.querySelector('.ws-list .ws-item'); if (!el) return null; el.click(); return el.textContent.trim().slice(0, 30); })()`);
  check(!!picked, '选中源', picked);
  check(!!picked && picked.includes(SRC_QUERY), `选中的源确实是「${SRC_QUERY}」`, picked);
  await sleep(1200);

  // 切「发现全链」，等分类胶囊
  await evaluate(`(() => { const b = [...document.querySelectorAll('.chain-tab')].find(x => /发现全链/.test(x.textContent)); b && b.click(); return !!b; })()`);
  await waitFor(`document.querySelectorAll('.chain-caps .cap').length > 0 || !!document.querySelector('.chain-caps .chain-hint')`, 20000);
  const caps = await evaluate(`[...document.querySelectorAll('.chain-caps .cap')].map(x => x.textContent.trim())`);
  console.log('  分类胶囊 =', JSON.stringify(caps));

  // 点「全链试跑」，边跑边采样
  const t0 = Date.now();
  await evaluate(`(() => { const b = [...document.querySelectorAll('.chain-body .btn.primary')].find(x => /全链试跑/.test(x.textContent)); b && b.click(); return !!b; })()`);
  const samples = [];
  let sawProgressive = false;
  let firstStageAt = null;
  while (Date.now() - t0 < 60000) {
    const s = await evaluate(SNAP);
    const t = Date.now() - t0;
    const passed = s.rows.filter((r) => r.cls === 'pass').length;
    const running = s.rows.filter((r) => r.cls === 'running').length;
    samples.push({ t, sum: !!s.sum, passed, running, rows: s.rows.length, hint: s.hint });
    if (!s.sum && passed >= 1 && running >= 1) sawProgressive = true;
    if (passed >= 1 && firstStageAt === null) firstStageAt = t;
    if (s.sum) break;
    await sleep(400);
  }
  console.log('  采样（每 400ms）:');
  for (const s of samples.slice(0, 14)) console.log(`   +${s.t}ms sum=${s.sum ? '有' : '无'} pass=${s.passed} running=${s.running} rows=${s.rows}`);

  check(sawProgressive, '★ 跑的过程中时间轴就已经出现（汇总条还没到）', samples.find((s) => !s.sum && s.passed >= 1));
  check(firstStageAt !== null && firstStageAt < 12000, '第一段在 12s 内就显示了', firstStageAt);
  const final = await evaluate(SNAP);
  console.log('  最终 =', JSON.stringify(final, null, 1));
  check(!!final.sum, '跑完有汇总条', final.sum);
  check(final.rows.length >= 4, '最终 4 段', final.rows.length);
  check(!final.rows.some((r) => r.cls === 'running'), '跑完不再有「…」段', final.rows.map((r) => r.cls));
  const detail = await evaluate(`[...document.querySelectorAll('.tl-row .tl-detail')].map(x => x.textContent.trim())`);
  check(detail.some((d) => /分类「.+」/.test(d)), '发现段显示分类名', detail);
  check(!detail.some((d) => /分类 https?:/.test(d)), '发现段不再显示分类 URL', detail);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('tmp/r695-stream.png', Buffer.from(shot.data, 'base64'));
  console.log('  截图 => tmp/r695-stream.png');
  console.log(`\n结果：pass=${pass} fail=${fail}`);
}

main().catch((e) => { console.error('探针异常:', e); fail++; }).finally(() => {
  try { chrome.kill(); } catch {}
  process.exit(fail ? 1 : 0);
});
