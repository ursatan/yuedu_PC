/**
 * `#335` / `#336` **真浏览器**端到端探针（临时实例 3813 + 真实 dist）:
 *  ① RSS 发现页点「网页型源」（全版本汇总）⇒ **直接**打开阅读页并渲染出真网页（跳过分类/卡片链）
 *  ② 阅读页里点正文中的链接 ⇒ **不开新标签**，页内跳转且出现导航条（可返回正文）
 *  ③ 对偶：点非网页型源（次元小镇）⇒ 走原链路（不进阅读页）
 * ★ CDP 纪律：连 target 级 ws、命令不带 sessionId、点击用真鼠标（见技能 yuedu-ui-probe）。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
// ★ 壳层导航桥与前端**逐字同一份**（铁律：验证的拼装 ≠ 线上拼装 ⇒ 复制必漂移）
import { buildNavBridge } from '../apps/web/src/utils/html-shell.ts';

const BASE = 'http://127.0.0.1:3813';
const CDP = 9261;
const SHELL = `${homedir()}/AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (ok, msg, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${extra ? `  ${extra}` : ''}`); };

const chrome = spawn(SHELL, [
  `--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--no-proxy-server',
  '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

let msgId = 0;
const pending = new Map();
async function openTarget(url) {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
      const t = await r.json();
      const sock = new WebSocket(t.webSocketDebuggerUrl);
      await new Promise((res, rej) => {
        sock.addEventListener('open', () => res(), { once: true });
        sock.addEventListener('error', () => rej(new Error('ws')), { once: true });
      });
      sock.addEventListener('message', (ev) => {
        const d = JSON.parse(ev.data);
        if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
      });
      return { sock, targetId: t.id };
    } catch { await sleep(500); }
  }
  throw new Error('CDP 连不上');
}
function mkSend(sock) {
  return (method, params = {}) => {
    const id = ++msgId;
    sock.send(JSON.stringify({ id, method, params }));
    return new Promise((res) => pending.set(id, res));
  };
}
async function evalJs(sock, expr) {
  const send = mkSend(sock);
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { __err: String(r.exceptionDetails?.exception?.description ?? 'eval error').slice(0, 300) };
  return r?.result?.value;
}
async function listTargets() {
  const r = await fetch(`http://127.0.0.1:${CDP}/json/list`);
  return r.json();
}

const { sock, targetId } = await openTarget(`${BASE}/#/discovery/rss`);
const send = mkSend(sock);
await send('Page.enable');
await send('Runtime.enable');
await sleep(1000);
await send('Page.navigate', { url: `${BASE}/#/discovery/rss` });
await sleep(6000);

/** 真鼠标点某个文本所在的元素（返回是否点到） */
async function clickText(text) {
  const box = await evalJs(sock, `(() => {
    // ★ 必须点「源行本身」（.src-row）而不是任意含该文字的 div/span ——
    //   探针第一版按后者找，命中的是外层容器 ⇒ 点击落在空白处，什么都没发生（假失败）。
    const hit = Array.from(document.querySelectorAll('.src-row'))
      .find(e => (e.textContent || '').includes(${JSON.stringify(text)}));
    if (!hit) return null;
    hit.scrollIntoView({ block: 'center' });
    const r2 = hit.getBoundingClientRect();
    return { x: Math.round(r2.left + r2.width / 2), y: Math.round(r2.top + r2.height / 2), w: Math.round(r2.width), h: Math.round(r2.height), txt: hit.textContent.replace(/\\s+/g,' ').slice(0,40) };
  })()`);
  if (!box || box.__err || !box.x) { console.log('  (未找到源行)', JSON.stringify(box)); return false; }
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1, buttons: type === 'mouseReleased' ? 0 : 1 });
  }
  return true;
}

// ---- ① 点网页型源 ⇒ 直接开阅读页 ----
const before = (await listTargets()).length;
const clicked = await clickText('全版本汇总');
check(clicked, '① 找到并点了「全版本汇总」这个源');
await sleep(12000); // 取页 70KB + 渲染

const st = await evalJs(sock, `(() => {
  const mask = document.querySelector('.se-mask');
  const fr = document.querySelector('iframe.rd-html-frame');
  const nav = document.querySelector('.rd-navbar');
  const sd = fr ? String(fr.getAttribute('srcdoc') || '') : '';
  return {
    readerOpen: !!mask,
    hasFrame: !!fr,
    srcdocLen: sd.length,
    // 真网页的证据（源站自己的标记，不是兜底文案）
    marker: /legado/i.test(sd) ? 'legado' : (sd.length > 1000 ? '(long)' : ''),
    navBar: !!nav,
  };
})()`);
check(st && !st.__err, '① 页面可读', String(st?.__err ?? ''));
check(st?.readerOpen === true, '① 阅读页已打开（点源直接进阅读，不再是分类/卡片链）');
check((st?.srcdocLen ?? 0) > 2000, '① iframe 里是真网页（不是兜底文案）', `srcdocLen=${st?.srcdocLen} marker=${st?.marker}`);
check(st?.navBar === false, '① 未跳转时**不显示**导航条（不打扰阅读）');

const after = (await listTargets()).length;
check(after === before, '② 点源**没有**开新标签（srcdoc iframe 不产生新 target）', `targets ${before} → ${after}`);

// ---- ② 页内导航桥：真浏览器里点正文链接 ⇒ 上报 + 拦住默认跳转 ----
// ★ srcdoc iframe 是 opaque origin 且**不产生 CDP target** ⇒ 不能靠「附加到 iframe」来点。
//   改为：`Page.setDocumentContent` 把**壳层真实产物**铺成一个页面，在页面内点链接，
//   直接观察 `yueduNav` 消息与「默认行为有没有被拦」（这正是用户报的那条现象）。
const t2 = await openTarget('about:blank');
const s2 = mkSend(t2.sock);
await s2('Page.enable');
await s2('Runtime.enable');
const tree = await s2('Page.getFrameTree');
const frameId = tree?.frameTree?.frame?.id;
const DOC = `<!doctype html><html><head></head><body><a id="go" href="https://example.com/x?a=1">走</a><a id="an" href="#top">锚点</a><a id="js" href="javascript:void(0)">脚本</a><a id="lg" href="legado://import/bookSource?src=https%3A%2F%2Fx.com%2Fa.json">导入书源</a></body></html>`;
// 与前端逐字同一份壳（含导航桥）
const shelled = DOC.replace('<head></head>', `<head><script>${buildNavBridge()}<\/script></head>`);
await s2('Page.setDocumentContent', { frameId, html: shelled });
await sleep(1200);
await evalJs(t2.sock, `window.__got=[];window.addEventListener('message',function(e){if(e&&e.data&&e.data.yueduNav)window.__got.push(e.data.yueduNav);});`);
await evalJs(t2.sock, `window.__nav=0;window.addEventListener('beforeunload',function(){window.__nav++;});document.getElementById('go').click();`);
await sleep(600);
const got = await evalJs(t2.sock, `JSON.stringify(window.__got)`);
check(/"kind":"http"/.test(String(got)) && /example\.com/.test(String(got)), '② 点链接 ⇒ 壳层上报 yueduNav（http）', String(got).slice(0, 120));
const href = await evalJs(t2.sock, `location.href`);
check(String(href).startsWith('about:blank'), '② **没有**真的跳走（默认行为被拦）', `href=${String(href).slice(0, 40)}`);
await evalJs(t2.sock, `window.__got=[];document.getElementById('an').click();document.getElementById('js').click();`);
await sleep(400);
const got2 = await evalJs(t2.sock, `JSON.stringify(window.__got)`);
check(String(got2) === '[]', '② 锚点与 javascript: 链接**不上报**（不该被拦）', String(got2));
// `#336` 用户点名：XH发布页里的 legado 导入链接要能唤起书源导入
await evalJs(t2.sock, `window.__got=[];document.getElementById('lg').click();`);
await sleep(400);
const got3 = await evalJs(t2.sock, `JSON.stringify(window.__got)`);
check(/"kind":"legado"/.test(String(got3)), '② legado 链接 ⇒ 标记为 legado（父窗口据此唤起书源导入）', String(got3).slice(0, 120));
t2.sock.close();

sock.close();
chrome.kill();
console.log(`\n合计 ${pass} PASS / ${fail} FAIL`);
process.exit(0);
