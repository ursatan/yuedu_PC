/**
 * C：发现页内容卡片三行信息的**实际渲染**对照（CDP）。
 *
 * 用法：APP=http://127.0.0.1:3404 node tmp/probe-card-lines.mjs
 *
 * 为什么必须用真浏览器读：接口字段（author/lastChapter/tags 有没有值）与
 * 渲染出的三行**不是一一对应**（空串会被渲染成空 div，肉眼只看得到"少了一行"）。
 * 这里把「接口字段」与「DOM 三行」并排打出来，才能区分
 * 「源没给数据」和「我们有数据没渲染」。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9251;
const APP = process.env.APP ?? 'http://127.0.0.1:3404';
const API = `${APP}/api`;
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTDIR = 'F:/yuedu_PC/tmp/ui-shots';
mkdirSync(SHOTDIR, { recursive: true });

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let ws; let msgId = 0;
const pending = new Map();
const send = (method, params = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
};
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} :: ${r.exceptionDetails.exception?.description}`);
  return r.result?.value;
}
const post = async (b) => (await (await fetch(`${API}/run`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify(b), signal: AbortSignal.timeout(120000),
})).json());

let pass = 0; let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass += 1; console.log(`  ✅ ${msg}`); } else { fail += 1; console.log(`  ❌ ${msg}`); }
};

const uiPathItems = async (sourceId) => {
  const h = await post({ sourceId, action: 'home' });
  let items = h.items ?? [];
  const g = h.filters?.[0];
  const o = g?.options?.find((x) => x.value && !x.header && (!x.kind || x.kind === 'url'));
  if (g && o) items = (await post({ sourceId, action: 'category', filters: { [g.key]: o.value } })).items ?? [];
  return items;
};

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
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');

  await send('Page.navigate', { url: `${APP}/#/discovery/books` });
  for (let i = 0; i < 400; i += 1) {
    const n = await evaluate(`document.querySelectorAll('.src-row').length`).catch(() => 0);
    if (n > 0) break;
    await sleep(100);
  }

  const targets = ['绿柠小说', '星空小说', '宜搜小说'];
  const rows = await evaluate(`[...document.querySelectorAll('.src-row')].map((r) => r.textContent.replace(/\\s+/g, ' ').trim())`);
  console.log('左栏源列表（前 40）:', JSON.stringify(rows.slice(0, 40)));

  for (const nm of targets) {
    console.log(`\n===== ${nm} =====`);
    // 先拿这个源的接口条目（后面用它判断"DOM 是否已经换成这个源的卡片"）
    const sid0 = await evaluate(`(() => {
      const r = [...document.querySelectorAll('.src-row')].find((x) => x.textContent.includes(${JSON.stringify(nm)}));
      return r ? r.getAttribute('title') : null;
    })()`);
    if (!sid0) { console.log('  ⚠️ 左栏找不到该源，跳过'); continue; }
    const apiItems = await uiPathItems(sid0);
    const apiTitles = apiItems.map((x) => String(x.title));

    await evaluate(`(() => {
      const r = [...document.querySelectorAll('.src-row')].find((x) => x.textContent.includes(${JSON.stringify(nm)}));
      r?.click(); return 1;
    })()`);
    /**
     * ⚠️ **必须等 DOM 换成这个源的卡片**再读。
     * 点了左栏只是发起请求，卡片是异步换的 —— 第一版探针读得太早，
     * 拿到的是**上一个源**的那张卡（表现为「第 1 行 ≠ 书名」的假失败，白断言两轮）。
     * 判据：DOM 里出现该源接口条目中的任意一个标题。
     */
    const swapped = await (async () => {
      for (let i = 0; i < 900; i += 1) {
        const hit = await evaluate(`[...document.querySelectorAll('.pcard .pc-title')].some((e) => ${JSON.stringify(apiTitles)}.includes(e.textContent.trim()))`).catch(() => false);
        if (hit) return true;
        await sleep(100);
      }
      return false;
    })();
    if (!swapped) {
      const dom = await evaluate(`[...document.querySelectorAll('.pcard .pc-title')].map((e) => e.textContent.trim()).slice(0, 5)`);
      console.log('  ⚠️ 卡片没换成该源（DOM=', JSON.stringify(dom), '接口=', JSON.stringify(apiTitles.slice(0, 5)), '）⇒ 跳过');
      continue;
    }
    await sleep(600);
    const dom = await evaluate(`(() => {
      const card = document.querySelector('.pcard');
      if (!card) return null;
      const g = (sel) => { const e = card.querySelector(sel); return e ? e.textContent.trim() : null; };
      return {
        line1: g('.pc-title'), line2: g('.pc-line2'), line3: g('.pc-line3'),
        line2Empty: card.querySelector('.pc-line2')?.textContent.trim() === '',
        line3Empty: card.querySelector('.pc-line3')?.textContent.trim() === '',
        btns: [...card.querySelectorAll('.cover-actions button')].map((b) => b.textContent.trim()),
      };
    })()`);
    console.log('  DOM 三行:', JSON.stringify(dom));

    // 接口侧同一张卡片对应的字段
    const sid = await evaluate(`document.querySelector('.src-row.on')?.getAttribute('title') ?? ''`);
    if (sid) {
      // ⚠️ 必须复刻 UI 的取数路径：home → **自动选第一个分类** → category。
      //    只跑 home 会拿到另一批条目（榜首/推荐榜 ≠ 页面上显示的那个分类），
      //    第一版探针就因此把「接口有的字段」与「页面那本书」对错了，白断言一轮。
      const h = await post({ sourceId: sid, action: 'home' });
      let items = h.items ?? [];
      const g = h.filters?.[0];
      const o = g?.options?.find((x) => x.value && !x.header && (!x.kind || x.kind === 'url'));
      if (g && o) items = (await post({ sourceId: sid, action: 'category', filters: { [g.key]: o.value } })).items ?? [];
      const it = items.find((x) => String(x.title) === String(dom?.line1)) ?? items[0];
      console.log(`  接口第 1 条: title=${JSON.stringify(it?.title)} subtitle=${JSON.stringify(it?.subtitle)} tags=${JSON.stringify(it?.tags)}`);
      console.log(`           payload.author=${JSON.stringify((it?.payload ?? {}).author)} payload.lastChapter=${JSON.stringify((it?.payload ?? {}).lastChapter)}`);
      if (dom && it) {
        const author = (it.payload ?? {}).author ?? '';
        const last = (it.payload ?? {}).lastChapter ?? '';
        const tags = Array.isArray(it.tags) ? it.tags.join(' · ') : '';
        check(dom.line1 === String(it.title), `① 书名 = ${dom.line1}`);
        if (author) {
          check(dom.line2 === String(author), `② 作者 = payload.author（${dom.line2}）`);
        } else {
          console.log(`  ⚠️ 该源这条没给作者（payload.author 为空）⇒ 跳过 ② 断言（源侧缺字段，见文档 4.8m）`);
        }
        if (last) {
          check(String(dom.line3).startsWith('最新：' + last), `③ 以「最新：<payload.lastChapter>」开头（${String(dom.line3).slice(0, 40)}…）`);
        } else {
          check(!String(dom.line3).startsWith('最新：'), `③ 没有最新章节时**不得**伪造「最新：」（实际=${JSON.stringify(dom.line3)}）`);
        }
        if (tags) check(String(dom.line3).includes(tags), `③ 含 tags 其他信息（${tags.slice(0, 30)}）`);
      }
    } else {
      console.log('  ⚠️ 读不到选中源 id');
    }
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SHOTDIR}/card-lines.png`, Buffer.from(shot.data, 'base64'));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
}
console.log(`\n===== 结果：pass=${pass} fail=${fail} =====`);
process.exit(0);
