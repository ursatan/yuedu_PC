/** 核对 `.rd-hl` 的计算颜色（对比度）—— 一次性检查脚本 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9261;
const APP = 'http://127.0.0.1:3407';
const SHELL = path.join(homedir(), 'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
let ws;
let msgId = 0;
const pending = new Map();
const send = (m, p = {}) => { const id = ++msgId; ws.send(JSON.stringify({ id, method: m, params: p })); return new Promise((res, rej) => pending.set(id, { res, rej })); };
const evaluate = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 200)); return r.result?.value; };
const waitFor = async (e, ms = 30000, st = 400) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await evaluate(e)) return true; } catch { /* 切页 */ } await sleep(st); } return false; };
const clickText = (sel, re) => evaluate(`(() => { const el=[...document.querySelectorAll(${JSON.stringify(sel)})].find(x=>${re}.test(x.textContent||'')); if(!el) return 'no-el'; el.click(); return 'ok'; })()`);
const pick = (para, a, b) => evaluate(`(() => {
  const p=document.querySelector('.rd-content p[data-p="${para}"]'); const w=document.createTreeWalker(p,NodeFilter.SHOW_TEXT); const ns=[]; let t=0;
  while(w.nextNode()){const n=w.currentNode; ns.push({n,s:t,len:(n.nodeValue||'').length}); t+=(n.nodeValue||'').length;}
  const at=(o)=>{for(const it of ns) if(o<=it.s+it.len) return [it.n,o-it.s]; const l=ns[ns.length-1]; return [l.n,l.len];};
  const [sn,so]=at(${a}); const [en,eo]=at(${b}); const s=window.getSelection(); s.removeAllRanges();
  const r=document.createRange(); r.setStart(sn,so); r.setEnd(en,eo); s.addRange(r);
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true})); return 'ok'; })()`);
const clickMenu = (label) => evaluate(`(() => { const b=[...document.querySelectorAll('.rd-selmenu button')].find(x=>(x.textContent||'').trim()===${JSON.stringify(label)}); if(!b) return 'no-btn'; if(b.disabled) return 'disabled'; b.click(); return 'ok'; })()`);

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
  await clickText('.cat-chip', /demo/);
  await sleep(700);
  await evaluate(`(() => { const el=document.querySelector('.toolbar.searchbar .kw'); el.value='验收'; el.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await evaluate(`(() => { [...document.querySelectorAll('.toolbar.searchbar button')].find(x=>/搜索/.test(x.textContent)).click(); return 1; })()`);
  await waitFor(`document.querySelectorAll('.item-card').length>0`, 30000);
  await evaluate(`(() => { const c=document.querySelectorAll('.item-card')[0]; const b=[...c.querySelectorAll('.foot button')].find(x=>/详情/.test(x.textContent)); (b||c.querySelector('.title')).click(); return 1; })()`);
  await waitFor(`!!document.querySelector('.se-mask .rd-ch')`, 30000);
  await evaluate(`(() => { document.querySelector('.se-mask .rd-ch').click(); return 1; })()`);
  await waitFor(`!!document.querySelector('.rd-content')`, 30000);
  await sleep(900);
  await pick(0, 0, 6);
  await sleep(600);
  await clickMenu('划线');
  await sleep(900);
  const info = await evaluate(`(() => {
    const hl = document.querySelector('.rd-hl'); const p = document.querySelector('.rd-content');
    if (!hl) return { err: 'no-hl' };
    const cs = getComputedStyle(hl); const cp = getComputedStyle(p);
    return { text: hl.textContent, hlColor: cs.color, hlBg: cs.backgroundColor, hlBorder: cs.borderBottomColor, parentColor: cp.color, parentBg: cp.backgroundColor };
  })()`);
  console.log(JSON.stringify(info, null, 1));
  process.exit(0);
}
main().catch((e) => { console.error(e.message); process.exit(1); }).finally(() => { try { chrome.kill(); } catch { /* ignore */ } });
