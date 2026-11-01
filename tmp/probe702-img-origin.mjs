/**
 * `#702` 验收：图片代理换 origin 后，**慢图不再饿死心跳**。
 *
 * 三件事：
 *  ① 页面里 `imgSrc()` 产出的地址确实换到了 `localhost`（同机另一个 origin）；
 *  ② 那批图片能真的加载出来（不是把图弄裂）；
 *  ③ 决定性对照：6 张慢图
 *     · 打在**页面 origin**（127.0.0.1）上 ⇒ `/api/engines` 排队（假离线现场）；
 *     · 打在**图片 origin**（localhost）上 ⇒ `/api/engines` 毫秒级。
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const PORT = 9324;
const APP = process.env.APP ?? 'http://127.0.0.1:3415';
const SHELL = path.join(homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SLOW_MS = Number(process.env.SLOW_MS ?? 4000);

/** 慢图床：每张 SLOW_MS 才回 */
const slow = createServer((req, res) => {
  const t = setTimeout(() => {
    res.writeHead(200, { 'content-type': 'image/jpeg' });
    res.end(Buffer.alloc(1024, 0x41));
  }, SLOW_MS);
  req.on('close', () => clearTimeout(t));
});
await new Promise((r) => slow.listen(0, '127.0.0.1', () => r()));
const slowBase = `http://127.0.0.1:${slow.address().port}`;

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox',
  '--disable-gpu', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });

let ws; let msgId = 0; const pending = new Map();
const send = (m, p = {}) => { const id = ++msgId; ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => pending.set(id, { res, rej })); };
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} :: ${r.exceptionDetails.exception?.description}`);
  return r.result?.value;
};
const waitFor = async (expr, ms = 25000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await evaluate(expr)) return true; await sleep(250); }
  return false;
};
let pass = 0, fail = 0;
const check = (ok, msg, extra) => { ok ? pass++ : fail++; console.log(ok ? '  OK  ' : '  FAIL', msg, extra === undefined ? '' : JSON.stringify(extra)); };

for (let i = 0; i < 40; i++) {
  try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(200); }
}
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find((t) => t.type === 'page');
ws = new WebSocket(page.webSocketDebuggerUrl);
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id).res(m.result); pending.delete(m.id); } };
await new Promise((r) => (ws.onopen = r));
await send('Page.enable'); await send('Runtime.enable');

async function goto(hash, ready) {
  await send('Page.navigate', { url: `${APP}/${hash}` });
  await sleep(400);
  return waitFor(ready);
}

/** 在若干页面里找「有封面」的那一个（`img[src*="/api/proxy"]`） */
async function findCovers() {
  const routes = ['#/', '#/discover', '#/shelf', '#/video', '#/source-mgr'];
  for (const r of routes) {
    await goto(r, `document.readyState === 'complete'`);
    await sleep(2500);
    const info = await evaluate(`(() => {
      const imgs = [...document.querySelectorAll('img')].filter((i) => (i.getAttribute('src') || '').includes('/api/proxy'));
      return { route: location.hash, n: imgs.length, sample: imgs[0]?.getAttribute('src') ?? '',
        crossOrigin: imgs.filter((i) => /^https?:/.test(i.getAttribute('src') || '')).length,
        loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length };
    })()`);
    if (info.n > 0) return info;
  }
  return null;
}

const covers = await findCovers();
console.log('  封面样本 =', JSON.stringify(covers));
check(!!covers && covers.n > 0, '找到带封面的页面', covers && covers.route);
if (covers) {
  check(/^http:\/\/localhost:\d+\/api\/proxy\?/.test(covers.sample), '封面走的是 localhost origin（换源成功）', covers.sample.slice(0, 80));
  check(covers.crossOrigin === covers.n, '全部封面都是绝对地址（另一个 origin）', [covers.crossOrigin, covers.n]);
  check(covers.loaded >= Math.min(2, covers.n), '换 origin 后封面仍能真加载（不是把图弄裂）', [covers.loaded, covers.n]);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('tmp/r702-covers.png', Buffer.from(shot.data, 'base64'));
}

// ---------- 决定性对照：慢图打在哪边 ----------
/** 用 <img> 拉 N 张慢图（不跨 CORS 限制），同时量同源 /api/engines 的耗时 */
const starve = (originExpr, n) => evaluate(`(async () => {
  const base = ${originExpr};
  const imgs = [];
  for (let i = 0; i < ${n}; i++) {
    const im = new Image();
    im.src = base + '/api/proxy?u=' + encodeURIComponent(${JSON.stringify(slowBase)} + '/s' + i + '.jpg');
    imgs.push(im);
  }
  await new Promise((r) => setTimeout(r, 500));   // 让它们真的发出去
  const t0 = performance.now();
  await fetch('/api/engines');
  const waitMs = Math.round(performance.now() - t0);
  imgs.forEach((im) => { im.src = ''; });         // 撤掉，别拖下一次测量
  await new Promise((r) => setTimeout(r, 300));
  return waitMs;
})()`);

const control = await starve(`location.origin`, 6);            // 页面 origin：127.0.0.1
const treatment = await starve(`'http://localhost:' + location.port`, 6); // 图片 origin
console.log('  6 张慢图打在页面 origin  ⇒ 心跳', control, 'ms');
console.log('  6 张慢图打在图片 origin  ⇒ 心跳', treatment, 'ms');
check(control > 1200, '对照组：慢图打在同源时心跳被挤（复现该 bug）', control);
check(treatment < 600, '实验组：同样 6 张慢图换到图片 origin 后，心跳不受影响', treatment);
check(treatment * 3 < control, '改善幅度显著（≥3×）', [treatment, control]);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
try { chrome.kill(); } catch { /* ignore */ }
slow.close();
process.exit(fail ? 1 : 0);
