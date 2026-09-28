/**
 * 量侧滑目录里单个 `.rd-ch` 的真实几何与计算样式：
 * 全量时量到 `gridTemplateRows` 每行只有 16px（而详情视图是 35px），要判断这是「真被压扁」还是测量口径问题。
 *
 * 用法：APP=http://127.0.0.1:3405 node tmp/probe-toc-h.mjs
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9263;
const APP = process.env.APP ?? 'http://127.0.0.1:3405';
const SRC = process.env.SRC ?? 'QB女生';
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
const send = (m, p = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
async function evaluate(e) {
  const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description).slice(0, 200));
  return r.result?.value;
}
const waitFor = async (e, ms) => {
  for (let i = 0; i < ms / 100; i += 1) {
    if (await evaluate(e).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};

try {
  for (let i = 0; i < 40; i += 1) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(t.webSocketDebuggerUrl);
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
  await send('Page.navigate', { url: APP + '/?t=' + Date.now() + '#/discovery/books' });
  await waitFor('document.querySelectorAll(\'.src-row\').length > 0', 30000);
  await evaluate('(() => { const r = [...document.querySelectorAll(\'.src-row\')].find((x) => x.textContent.includes(' + JSON.stringify(SRC) + ')); r?.click(); return 1; })()');
  await waitFor('document.querySelectorAll(\'.pcard\').length > 0', 120000);
  await sleep(1500);
  await evaluate('(() => { const c = document.querySelector(\'.pcard\'); (c.querySelector(\'.poster-wrap\') || c)?.click(); return 1; })()');
  await waitFor('document.querySelectorAll(\'.se-mask .rd-ch\').length > 0', 90000);
  await evaluate('document.querySelectorAll(\'.se-mask .rd-ch\')[0]?.click()');
  await waitFor('document.querySelectorAll(\'.se-mask .rd-toolbar\').length > 0', 90000);
  await sleep(700);
  await evaluate('(() => { const b = [...document.querySelectorAll(\'.se-mask .se-head button\')].find((x) => /目录/.test(x.textContent)); b?.click(); return 1; })()');
  await waitFor('!!document.querySelector(\'.se-mask .rd-toc-side\')', 10000);
  await sleep(800);

  const out = await evaluate(`(() => {
    const box = document.querySelector('.se-mask .rd-toc-side');
    const items = [...box.querySelectorAll('.rd-ch')];
    const cs = getComputedStyle(items[0]);
    const bcs = getComputedStyle(box);
    return {
      box: {
        clientH: box.clientHeight, scrollH: box.scrollHeight,
        rowsHead: bcs.gridTemplateRows.split(' ').slice(0, 3).join(' | '),
        alignContent: bcs.alignContent, alignItems: bcs.alignItems,
        display: bcs.display, height: bcs.height, flex: bcs.flex,
      },
      item0: {
        rectH: Math.round(items[0].getBoundingClientRect().height),
        offsetH: items[0].offsetHeight, scrollH: items[0].scrollHeight,
        display: cs.display, padding: cs.padding, fontSize: cs.fontSize,
        lineHeight: cs.lineHeight, minHeight: cs.minHeight, maxHeight: cs.maxHeight,
        alignSelf: cs.alignSelf, boxSizing: cs.boxSizing, overflow: cs.overflow,
      },
      first5Tops: items.slice(0, 5).map((x) => Math.round(x.getBoundingClientRect().top)),
      first5H: items.slice(0, 5).map((x) => Math.round(x.getBoundingClientRect().height)),
    };
  })()`);
  const measureAll = (label) => evaluate(`(() => {
    const box = document.querySelector('.se-mask .rd-toc-side');
    const items = [...box.querySelectorAll('.rd-ch')].filter((el) => el.offsetParent !== null);
    const r0 = items[0].getBoundingClientRect();
    return { label: ${JSON.stringify(label)}, visible: items.length,
             itemH: Math.round(r0.height), itemScrollH: items[0].scrollHeight,
             rowsHead: getComputedStyle(box).gridTemplateRows.split(' ').slice(0, 2).join('|'),
             boxH: Math.round(box.getBoundingClientRect().height), scrollH: box.scrollHeight };
  })()`);

  const setCss = async (css) => {
    await evaluate(`(() => {
      document.getElementById('probe-m')?.remove();
      document.getElementById('probe-keep')?.remove();
      if (${JSON.stringify(css)} !== '') {
        const st = document.createElement('style'); st.id = 'probe-m'; st.textContent = ${JSON.stringify(css)};
        document.head.appendChild(st);
      }
      return 1;
    })()`);
    await sleep(350);
  };
  const keep2 = async () => {
    await evaluate(`(() => {
      const st = document.createElement('style');
      st.id = 'probe-keep';
      st.textContent = '.se-mask .rd-toc-side .rd-ch:nth-child(n+3) { display: none !important; }';
      document.head.appendChild(st); return 1;
    })()`);
    await sleep(350);
  };

  console.log('\n===== 结论验证：`grid-auto-rows: max-content` 一条治两种场景 =====');
  console.log('【修前】       ', JSON.stringify(await measureAll('full')));
  await keep2();
  console.log('【修前+只2项】 ', JSON.stringify(await measureAll('keep2')));
  await evaluate("document.getElementById('probe-keep')?.remove()");
  await sleep(300);

  await setCss('.se-mask .rd-toc { grid-auto-rows: max-content !important; }');
  console.log('【修复后】     ', JSON.stringify(await measureAll('full-fixed')));
  await keep2();
  console.log('【修复+只2项】 ', JSON.stringify(await measureAll('keep2-fixed')));
  await setCss('');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
process.exit(0);
