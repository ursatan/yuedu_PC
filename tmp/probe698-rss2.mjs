// #698 订阅源试跑：只跑「列表 + 内容页」两段，信息流照上游 Debug.kt 的 RSS 分支
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const PORT = 9315;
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

async function pick(q) {
  await evaluate(`(() => {
    const inp = document.querySelector('.src-panel .disc-search');
    if (!inp) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(inp, ${JSON.stringify(q)});
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(700);
  return await evaluate(`(() => { const el=document.querySelector('.ws-list .ws-item'); if(!el) return null; el.click(); return el.textContent.trim().slice(0,40); })()`);
}
const tab = (re) => evaluate(`(() => { const b=[...document.querySelectorAll('.chain-tab')].find(x=>/${re}/.test(x.textContent)); if(b) b.click(); return !!b; })()`);
const run = () => evaluate(`(() => { const b=[...document.querySelectorAll('.chain-body .btn.primary')].find(x=>/全链试跑/.test(x.textContent)); if(b) b.click(); return !!b; })()`);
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

  // ---------- 订阅源：只两段 ----------
  const got = await pick('24凸凹吧');
  check(!!got && /凸凹/.test(got), '选中订阅源 24凸凹吧', got);
  await tab('发现全链');
  await sleep(1200);
  await run();
  check(await waitFor(`!!document.querySelector('.chain-sum')`, 120000), '发现链跑完');

  const out = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.chain-timeline .tl-row')].map(r => ({
      name: r.querySelector('.tl-head b')?.textContent.trim(),
      ms: r.querySelector('.tl-ms')?.textContent.trim(),
      detail: r.querySelector('.tl-detail')?.textContent.trim() ?? null,
      cls: r.className.replace('tl-row','').trim(),
    }));
    return {
      sum: document.querySelector('.chain-sum')?.textContent.trim() ?? null,
      rows,
      logs: [...document.querySelectorAll('.chain-log .cl-row .cl-msg')].map(x => x.textContent.trim()),
      hasDetailRow: /详情/.test(document.querySelector('.chain-timeline')?.textContent ?? ''),
    };
  })()`);
  console.log('  段位 =', JSON.stringify(out.rows));
  console.log('  信息流前 12 行 =', JSON.stringify(out.logs.slice(0, 12), null, 1));
  check(out.rows.length === 2, '订阅源只有 2 段（列表 + 内容页）', out.rows.length);
  check(out.rows[0]?.name?.includes('分类列表') && out.rows[1]?.name?.includes('内容页'), '段名是「分类列表」「内容页」', out.rows.map((r) => r.name));
  check(out.rows.every((r) => r.cls === 'pass'), '两段都通过', out.rows.map((r) => r.cls));
  check(!out.hasDetailRow, '没有「详情/目录」段', out.hasDetailRow);
  check(/HTML 正文/.test(out.rows[1]?.detail ?? ''), '内容页段认 HTML 正文', out.rows[1]?.detail);

  const all = out.logs.join('\n');
  for (const want of [
    '⇒开始访问分类页:', '︾开始解析分类页', '≡获取成功:', '┌获取列表', '└列表大小:',
    '┌获取下一页链接', '┌获取标题', '┌获取时间', '┌获取描述', '└描述规则为空，将会解析内容页',
    '┌获取图片url', '┌获取文章链接', '︽列表页解析完成', '︾开始解析内容页', '︽内容页解析完成',
  ]) {
    check(all.includes(want), `信息流含「${want}」`);
  }
  // 顺序：⇒访问 紧接 ︾解析
  const iVisit = out.logs.findIndex((m) => m.startsWith('⇒开始访问分类页:'));
  const iParse = out.logs.indexOf('︾开始解析分类页');
  check(iVisit >= 0 && iParse === iVisit + 1, '⇒开始访问分类页 紧接 ︾开始解析分类页（上游顺序）', [iVisit, iParse]);
  // 内容页那行必须是**规则结果原文**（以 HTML 注释或标签开头），不是注入样式后的 <style>
  const contentRow = out.logs.find((m) => m.startsWith('<!--') || m.startsWith('<div') || m.startsWith('<p'));
  check(!!contentRow, '内容页回执打的是规则结果原文（HTML）', contentRow?.slice(0, 60));
  check(!out.logs.some((m) => m.startsWith('<style>body')), '内容页回执没有混入注入的 <style>', out.logs.find((m) => m.startsWith('<style>'))?.slice(0, 40));

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('tmp/r698-rss.png', Buffer.from(shot.data, 'base64'));
  console.log('  截图 => tmp/r698-rss.png');

  // ---------- 回归：书源仍是 4 段 ----------
  const book = await pick('七猫');
  check(!!book && /七猫/.test(book), '切回书源（七猫）', book);
  await tab('搜索全链');
  await sleep(800);
  await run();
  check(await waitFor(`!!document.querySelector('.chain-sum')`, 90000), '书源搜索链跑完');
  const bookRows = await evaluate(`[...document.querySelectorAll('.chain-timeline .tl-row')].map(r => r.querySelector('.tl-head b')?.textContent.trim())`);
  check(bookRows.length === 4, '书源仍是 4 段（未被订阅源逻辑污染）', bookRows);

  console.log(`\n结果：pass=${pass} fail=${fail}`);
}

main().catch((e) => { console.error('探针异常:', e); fail++; }).finally(() => {
  try { chrome.kill(); } catch {}
  process.exit(fail ? 1 : 0);
});
