// #694 工坊三栏 UI 复核（CDP）：左栏贴底 / JSON 撑满 / 胶囊 / 时间轴信息流
// 骨架照 skills/yuedu-ui-probe。跑法：node tmp/probe694-workshop.mjs
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const PORT = 9311;
const APP = process.env.APP ?? 'http://127.0.0.1:3415';
const SRC_QUERY = process.env.SRC_QUERY ?? '七猫';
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
const check = (ok, msg, extra) => {
  ok ? pass++ : fail++;
  console.log(ok ? '  OK  ' : '  FAIL', msg, extra === undefined ? '' : `(${JSON.stringify(extra)})`);
};

async function main() {
  // 等 CDP 端口
  let ver;
  for (let i = 0; i < 40; i++) {
    try { ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(200); }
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

  // 接口侧先挑一个有内容的源
  await send('Page.navigate', { url: `${APP}/#/workshop` });
  await sleep(2500);

  const waitFor = async (expr, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evaluate(expr)) return true;
      await sleep(200);
    }
    return false;
  };

  check(await waitFor(`!!document.querySelector('.workshop')`), '工坊页面已渲染');

  // ① 选源：按名字过滤后点第一条
  await (async () => {
    await evaluate(`(() => {
      const inp = document.querySelector('.src-panel .disc-search');
      if (!inp) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, ${JSON.stringify(SRC_QUERY)});
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(600);
    const clicked = await evaluate(`(() => {
      const el = document.querySelector('.ws-list .ws-item');
      if (!el) return null;
      el.click();
      return el.textContent.trim().slice(0, 40);
    })()`);
    check(!!clicked, '选中源', clicked);
    // ★ 必须证明「真的筛到了目标源」：过滤框选错位置时 listQuery 是空转，
    //   点到的仍是列表第一条，后面的断言看着全绿却测的是另一个源（曾踩过）。
    check(!!clicked && clicked.includes(SRC_QUERY), `选中的源确实是「${SRC_QUERY}」`, clicked);
    await sleep(1200);
  })();

  // ② 三栏底边对齐 + 左栏源列表撑满
  const layout = await evaluate(`(() => {
    const pick = (s) => { const e = document.querySelector(s); if (!e) return null;
      const r = e.getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) }; };
    const panel = document.querySelector('.src-panel');
    const list = document.querySelector('.ws-list');
    const cards = [...document.querySelectorAll('.ws-left > .card')];
    return {
      left: pick('.ws-left'), mid: pick('.ws-mid'), right: pick('.ws-right'),
      panel: pick('.src-panel'), list: pick('.ws-list'),
      editCard: cards.length ? (() => { const r = cards[cards.length - 1].getBoundingClientRect();
        return { t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) }; })() : null,
      panelMaxH: panel ? getComputedStyle(panel).maxHeight : null,
      panelFlex: panel ? getComputedStyle(panel).flex : null,
    };
  })()`);
  console.log('  layout =', JSON.stringify(layout));
  const near = (a, b, tol = 3) => Math.abs(a - b) <= tol;
  check(layout.left && layout.mid && near(layout.left.b, layout.mid.b), '左栏底边 == 中栏底边', [layout.left?.b, layout.mid?.b]);
  check(layout.left && layout.right && near(layout.left.b, layout.right.b), '左栏底边 == 右栏底边', [layout.left?.b, layout.right?.b]);
  check(layout.panelMaxH === 'none' || layout.panelMaxH === '', '源列表容器无 max-height 截断', layout.panelMaxH);
  check(layout.panel && layout.panel.h > 360, '源列表容器高度 > 360（旧 340 上限已放开）', layout.panel?.h);
  check(layout.editCard && layout.left && near(layout.editCard.b, layout.left.b), '「编辑分区」贴左栏底部', [layout.editCard?.b, layout.left?.b]);
  check(layout.list && layout.list.h > 200, '源列表实际可视高度 > 200', layout.list?.h);

  // ③ 中栏 JSON tab 撑满
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.sec-tab')].find((x) => /JSON/i.test(x.textContent));
    if (b) b.click(); return !!b;
  })()`);
  await sleep(1200);
  const json = await evaluate(`(() => {
    const g = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect();
      return { h: Math.round(r.height), b: Math.round(r.bottom) }; };
    const body = document.querySelector('.we-body');
    const wrap = document.querySelector('.we-json .cf-wrap');
    return { body: g('.we-body'), json: g('.we-json'), wrap: g('.we-json .cf-wrap'),
      // CodeField 是 CodeMirror 宿主（.cf-compact），不是 textarea
      editor: g('.we-json .cf-compact'),
      bodyCls: body ? body.className : null, wrapH: wrap ? Math.round(wrap.getBoundingClientRect().height) : null,
      mid: g('.ws-mid') };
  })()`);
  console.log('  json =', JSON.stringify(json));
  const midH = layout.mid?.h ?? 0;
  check(json.json && json.json.h >= midH * 0.75, 'JSON 编辑区占中栏 ≥75%', [json.json?.h, midH]);
  check(json.editor && json.editor.h >= midH * 0.6, '编辑器（CodeMirror 宿主）高度 ≥ 中栏 60%', [json.editor?.h, midH]);
  check(/we-body-fill/.test(json.bodyCls ?? ''), 'body 走 fill 模式', json.bodyCls);

  // ④ 右栏胶囊：有 checkKeyWord 显示值，无则只有「我的」
  const caps1 = await evaluate(`[...document.querySelectorAll('.chain-caps .cap')].map(x => x.textContent.trim())`);
  console.log('  搜索链胶囊 =', JSON.stringify(caps1));
  check(Array.isArray(caps1) && caps1.includes('我的'), '「我的」胶囊恒在', caps1);
  check(!caps1.some((t) => /未配置|checkKeyWord/.test(t)), '无「（未配置）」占位文案', caps1);
  const srcCheck = await evaluate(`(async () => {
    const inp = document.querySelector('.src-panel .disc-search');
    return document.querySelector('.chain-src')?.textContent.trim() ?? null;
  })()`);
  console.log('  chain-src =', srcCheck);

  // ⑤ 跑一次搜索全链，看时间轴
  const kw = await evaluate(`(() => {
    const inp = document.querySelector('.chain-in');
    if (!inp) return null;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(inp, '剑来');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return inp.value;
  })()`);
  check(kw === '剑来', '关键词写入', kw);
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('.chain-body .btn.primary')].find(x => /全链试跑/.test(x.textContent));
    if (b) b.click(); return !!b;
  })()`);
  const done = await waitFor(`!!document.querySelector('.chain-sum')`, 60000);
  check(done, '搜索全链跑完（出现汇总条）');
  const flow = await evaluate(`(() => {
    const sum = document.querySelector('.chain-sum')?.textContent.trim() ?? null;
    const rows = [...document.querySelectorAll('.tl-row')].map(r => ({
      dot: r.querySelector('.tl-dot')?.textContent.trim(),
      name: r.querySelector('.tl-head b')?.textContent.trim(),
      ms: r.querySelector('.tl-ms')?.textContent.trim(),
      detail: r.querySelector('.tl-detail')?.textContent.trim() ?? null,
      err: r.querySelector('.tl-err')?.textContent.trim() ?? null,
      state: r.className,
    }));
    return { sum, rows };
  })()`);
  console.log('  信息流 =', JSON.stringify(flow, null, 1));
  check(!!flow.sum, '汇总条有文本', flow.sum);
  check(flow.rows.length >= 3, '时间轴 ≥3 段', flow.rows.length);
  check(flow.rows.some((r) => /\d+ms/.test(r.ms ?? '')), '至少一段带耗时', flow.rows.map((r) => r.ms));
  check(flow.rows.some((r) => r.detail), '至少一段带「拿到了什么」', flow.rows.map((r) => r.detail));
  check(flow.rows.some((r) => r.dot === '✓'), '通过段有 ✓');

  // ⑤b `#694` 关键词必须**真的**用了输入框里的那个（源配了 checkKeyWord 也不能覆盖）
  const searchRow = flow.rows.find((r) => /搜索/.test(r.name ?? ''));
  check(/剑来/.test(searchRow?.detail ?? ''), '搜索段用的就是输入的关键词「剑来」', searchRow?.detail);
  check(!/我在末世变废为宝/.test(searchRow?.detail ?? ''), '搜索段没有被源的 checkKeyWord 覆盖', searchRow?.detail);

  // ⑤c `#694` 目录段不再重复详情的耗时
  const tocRow = flow.rows.find((r) => /目录/.test(r.name ?? ''));
  check(tocRow?.ms === '随详情', '目录段标「随详情」（无独立请求）', tocRow?.ms);
  const sumMs = Number(/(\d+)ms/.exec(flow.sum ?? '')?.[1] ?? 0);
  const partsMs = flow.rows.reduce((n, r) => n + (Number(/(\d+)ms/.exec(r.ms ?? '')?.[1] ?? 0)), 0);
  check(sumMs > 0 && partsMs <= sumMs + 120, '各段耗时之和 ≤ 汇总耗时（不再自相矛盾）', [partsMs, sumMs]);

  // ⑥ 截图
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('tmp/r694-workshop.png', Buffer.from(shot.data, 'base64'));
  console.log('  截图 => tmp/r694-workshop.png');

  console.log(`\n结果：pass=${pass} fail=${fail}`);
}

main().catch((e) => { console.error('探针异常:', e); fail++; }).finally(() => {
  try { chrome.kill(); } catch {}
  process.exit(fail ? 1 : 0);
});
