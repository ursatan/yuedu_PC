/** `#146` 书内全文搜索 —— 截图（实拍，不是断言） */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { writeFileSync } from 'node:fs';

const PORT = 9265;
const APP = 'http://127.0.0.1:3407';
const OUT = 'F:/yuedu_PC/tmp/r146s';
const SHELL = path.join(homedir(), 'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
let ws;
let msgId = 0;
const pending = new Map();
const send = (m, p = {}) => { const id = ++msgId; ws.send(JSON.stringify({ id, method: m, params: p })); return new Promise((res, rej) => pending.set(id, { res, rej })); };
const evaluate = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 200)); return r.result?.value; };
const waitFor = async (e, ms = 30000, st = 400) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await evaluate(e)) return true; } catch { /* 切页 */ } await sleep(st); } return false; };
const clickByText = (sel, text) => evaluate(`(() => { const el=[...document.querySelectorAll(${JSON.stringify(sel)})].find(x=>(x.textContent||'').includes(${JSON.stringify(text)})); if(!el) return 'no-el'; el.scrollIntoView({block:'center'}); el.click(); return 'ok'; })()`);
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64'));
  console.log('已截图', name);
};

async function main() {
  for (let i = 0; i < 40; i += 1) { try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); } }
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); } };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `${APP}/?t=${Date.now()}#/search` });
  await sleep(4500);
  await clickByText('.cat-chip', 'demo');
  await sleep(700);
  await evaluate(`(() => { const el=document.querySelector('.toolbar.searchbar .kw'); el.value='验收'; el.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await evaluate(`(() => { [...document.querySelectorAll('.toolbar.searchbar button')].find(x=>/搜索/.test(x.textContent)).click(); return 1; })()`);
  await waitFor(`document.querySelectorAll('.item-card').length>0`, 30000);
  await evaluate(`(() => { const c=document.querySelectorAll('.item-card')[0]; const b=[...c.querySelectorAll('.foot button')].find(x=>/详情/.test(x.textContent)); (b||c.querySelector('.title')).click(); return 1; })()`);
  await waitFor(`!!document.querySelector('.se-mask .rd-ch')`, 30000);
  await evaluate(`(() => { document.querySelector('.se-mask .rd-ch').click(); return 1; })()`);
  await waitFor(`!!document.querySelector('.rd-content')`, 30000);
  await sleep(900);

  // 先缓存 1~3 章，否则搜索范围为空（本仓刻意不在阅读时攒缓存）
  await evaluate(`(() => { const b=[...document.querySelectorAll('button')].find(x=>(x.getAttribute('title')||'').includes('离线缓存')); b.click(); return 1; })()`);
  await sleep(400);
  await evaluate(`(() => { const ns=[...document.querySelectorAll('.rd-dlg-num')]; ns[0].value='1'; ns[0].dispatchEvent(new Event('input',{bubbles:true})); ns[1].value='8'; ns[1].dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await clickByText('.rd-dlg-btns button', '确定');
  await waitFor(`(async () => {
    const db = await new Promise((res) => { const q = indexedDB.open('yuedu-offline'); q.onsuccess = () => res(q.result); });
    return await new Promise((res) => { const rq = db.transaction('chapters','readonly').objectStore('chapters').openKeyCursor(); let n=0;
      rq.onsuccess = () => { const c=rq.result; if(!c){res(n>=8);return;} if(String(c.key).startsWith('demo|')) n+=1; c.continue(); }; rq.onerror = () => res(false); });
  })()`, 90000, 500);

  await clickByText('.rd-toolbar button', '搜索');
  await sleep(500);
  await evaluate(`(() => { const i=document.querySelector('.rd-search-input'); i.value='演示正文段落'; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await evaluate(`(() => { const b=[...document.querySelectorAll('.rd-side-tools button')].find(x=>(x.textContent||'').trim()==='搜索'); b.click(); return 1; })()`);
  await waitFor(`!document.querySelector('.rd-search-prog') && document.querySelectorAll('.rd-search-hit').length>0`, 60000, 300);
  await sleep(600);
  await shot('search-list');

  await evaluate(`(() => { const h=document.querySelectorAll('.rd-search-hit')[20] || document.querySelector('.rd-search-hit'); h.click(); return 1; })()`);
  await sleep(1800);
  await shot('search-jump');

  console.log('完成');
  process.exit(0);
}
main().catch((e) => { console.error('异常：', e); process.exit(1); }).finally(() => { try { chrome.kill(); } catch { /* ignore */ } });
