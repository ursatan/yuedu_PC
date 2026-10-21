// Edge headless + CDP：加载 host 页，抓 console RESULT
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9334;
const proc = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });

async function waitCdp() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(800) }); if (r.ok) return true; } catch { /* */ }
    await sleep(300);
  }
  return false;
}
try {
  if (!(await waitCdp())) { console.log('CDP 未就绪'); process.exit(1); }
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const send = (method, params) => ws.send(JSON.stringify({ id: ++id, method, params }));
  const results = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.consoleAPICalled') {
      const txt = (m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      if (txt.startsWith('RESULT:')) results.push(txt);
    }
  });
  await new Promise((res) => ws.addEventListener('open', res));
  send('Runtime.enable');
  send('Page.enable');
  send('Page.navigate', { url: 'file:///F:/yuedu_PC/tmp/344-host2.html' });
  await sleep(9000);
  console.log('捕获 RESULT 条数:', results.length);
  results.forEach(function(r,i){console.log('RAW'+(i+1)+': '+r);});
  for (const r of results) {
    const j = JSON.parse(r.slice(7));
    console.log('boxText:', JSON.stringify(j.boxText));
    console.log('img 数:', j.imgs.length);
    j.imgs.slice(0, 5).forEach((im, i) => console.log(`  [${i}] w=${im.w} h=${im.h} src=${String(im.src).slice(0,90)}`));
    const ok = j.imgs.filter((x) => x.w > 0).length;
    console.log(`  加载成功 ${ok}/${j.imgs.length}`);
  }
} finally { proc.kill(); }
