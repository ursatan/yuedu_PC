/**
 * `#391` **真机**验证：壳层导航桥对「target 命中页内元素」的链接必须**放行**。
 *
 * ## 为什么要真机（而不是只跑单测）
 * 单测跑的是「最小假 DOM」，能证判据；这里要证**浏览器真的把那个 iframe 换了页**
 * （AGE动漫的选集就是 `<a target="ageplayer">` + `<iframe name="ageplayer">`）。
 *
 * ## 可观测判据（全是浏览器事实，不是推断）
 *  1. 事件**到达 window**：桥拦人时 `preventDefault()` + `stopPropagation()` 都在 document
 *     捕获阶段发生 ⇒ 冒泡永远到不了 window ⇒「window 上的监听有没有被调用」= 桥有没有拦。
 *  2. `event.defaultPrevented === false`（到达 window 时）⇒ 没被 preventDefault。
 *  3. `iframe[name=ageplayer].contentDocument.title` 由 `EP1` ⇒ `EP2` ⇒ **播放区真的换集了**
 *     （B 页与 A 页同源 `127.0.0.1:PORT` ⇒ 父页读得到，这条判据才成立）。
 *
 * 对偶：`target="_blank"` 与「命名目标不在文档里」的链接必须**仍被拦截**（维持 `#336`）。
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { buildNavBridge } from '../apps/web/src/utils/html-shell';

const EXE = join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
if (!existsSync(EXE)) {
  console.log('SKIP: 找不到 chrome-headless-shell：' + EXE);
  process.exit(0);
}

/** 被测页：一个命名 iframe + 三种 target 的链接；桥脚本用**生产代码**生成 */
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>A</title></head><body>
<iframe name="ageplayer" id="ageplayer" src="/ep1" style="width:320px;height:80px"></iframe>
<a id="named" href="/ep2" target="ageplayer">第02集</a>
<a id="blank" href="/ep9" target="_blank">新标签</a>
<a id="miss" href="/ep9" target="nope">不存在的名字</a>
<script>
window.__res={reachedWindow:0,prevented:[],navs:[]};
window.addEventListener('click',function(e){window.__res.reachedWindow++;window.__res.prevented.push(e.defaultPrevented);},false);
window.addEventListener('message',function(e){if(e.data&&e.data.yueduNav)window.__res.navs.push(e.data.yueduNav);});
window.__click=function(id){window.__res={reachedWindow:0,prevented:[],navs:[]};document.getElementById(id).click();};
window.__title=function(){try{return document.getElementById('ageplayer').contentDocument.title;}catch(e){return 'ERR:'+e.message;}};
</script>
<script>${buildNavBridge()}</script>
</body></html>`;

const server = createServer((req, res) => {
  const u = req.url ?? '/';
  const page = (title: string): void => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<title>${title}</title><p>${title}</p>`);
  };
  if (u === '/ep1') return page('EP1');
  if (u === '/ep2') return page('EP2');
  if (u === '/ep9') return page('EP9');
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(PAGE);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as { port: number }).port;

const CDP = 39391;
const chrome = spawn(
  EXE,
  [`--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--window-size=900,600', 'about:blank'],
  { stdio: 'ignore' },
);
const waitOk = async (url: string, ms = 20000): Promise<boolean> => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      if ((await fetch(url)).ok) return true;
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
};
if (!(await waitOk(`http://127.0.0.1:${CDP}/json/version`))) {
  console.log('SKIP: chrome 调试端口未就绪');
  chrome.kill();
  server.close();
  process.exit(0);
}

const tab = (await (
  await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`, { method: 'PUT' })
).json()) as { webSocketDebuggerUrl: string };
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise<void>((r) => (ws.onopen = () => r()));
let seq = 0;
const pending = new Map<number, (v: unknown) => void>();
ws.onmessage = (ev) => {
  const m = JSON.parse(String(ev.data)) as { id?: number; result?: unknown };
  if (m.id && pending.has(m.id)) pending.get(m.id)!(m.result);
};
const send = (method: string, params: Record<string, unknown> = {}): Promise<unknown> =>
  new Promise((r) => {
    const id = ++seq;
    pending.set(id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expr: string): Promise<unknown> => {
  const r = (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })) as {
    result?: { value?: unknown };
  };
  return r.result?.value;
};

const line = (s: string): void => console.log(s);

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: `http://127.0.0.1:${port}/a` });
await new Promise((r) => setTimeout(r, 1200));

line('=== A. 初始：iframe 标题应为 EP1 ===');
line('  ' + String(await evaluate('window.__title()')));

await evaluate("window.__click('blank')");
await new Promise((r) => setTimeout(r, 300));
const blank = String(await evaluate('JSON.stringify(window.__res)'));
line('=== B. `target="_blank"` ⇒ 必须**仍被拦**（reachedWindow=0，上报 1 条）===');
line('  ' + blank);

await evaluate("window.__click('miss')");
await new Promise((r) => setTimeout(r, 300));
const miss = String(await evaluate('JSON.stringify(window.__res)'));
line('=== C. `target="nope"`（文档内无此名）⇒ 必须**仍被拦** ===');
line('  ' + miss);

const beforeTitle = String(await evaluate('window.__title()'));
await evaluate("window.__click('named')");
await new Promise((r) => setTimeout(r, 800));
const named = String(await evaluate('JSON.stringify(window.__res)'));
const afterTitle = String(await evaluate('window.__title()'));
line('=== D. `target="ageplayer"`（页内有同名 iframe）⇒ **放行** + iframe 换页 ===');
line('  res = ' + named);
line(`  iframe 标题：${beforeTitle} ⇒ ${afterTitle}`);

const rB = JSON.parse(blank) as { reachedWindow: number; navs: unknown[] };
const rC = JSON.parse(miss) as { reachedWindow: number; navs: unknown[] };
const rD = JSON.parse(named) as { reachedWindow: number; prevented: boolean[]; navs: unknown[] };
const checks: Array<[string, boolean]> = [
  ['对偶 _blank 仍被拦（reachedWindow=0 且有 1 条上报）', rB.reachedWindow === 0 && rB.navs.length === 1],
  ['对偶 命名目标不在文档里仍被拦', rC.reachedWindow === 0 && rC.navs.length === 1],
  ['目标 target=ageplayer **放行**（事件到 window 且未被 preventDefault）', rD.reachedWindow === 1 && rD.prevented[0] === false],
  ['目标 不再产生页内导航上报（否则整个阅读页会被换走）', rD.navs.length === 0],
  ['目标 iframe 真的换页 EP1⇒EP2（播放区就地换集）', beforeTitle === 'EP1' && afterTitle === 'EP2'],
];
line('=== 判定 ===');
let bad = 0;
for (const [name, ok] of checks) {
  line(`  ${ok ? '✅' : '❌'} ${name}`);
  if (!ok) bad++;
}
line(bad === 0 ? '\nALL PASS' : `\n${bad} 项失败`);

ws.close();
chrome.kill();
server.close();
process.exit(bad === 0 ? 0 : 1);
