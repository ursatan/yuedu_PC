// #337 探针：量首页「继续阅读」封面卡片真实尺寸（是否真的不一致）
// 形态抄 probe-336-ui.mts：spawn chrome-headless-shell（--remote-debugging-port），CDP 连 target 级 ws。
// 判据（语义）：每个 .poster 容器 aspect 应恒定；img 铺满容器；natural 比例只影响裁切量。
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';

const APP = 3815;
const CDP = 9333;
const SHELL = `${homedir()}/AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
      return sock;
    } catch { await sleep(500); }
  }
  throw new Error('CDP connect failed');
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

async function main() {
  const sock = await openTarget(`http://127.0.0.1:${APP}/`);
  await sleep(4000);

  const found = await evalJs(sock, `(async () => {
    for (let i = 0; i < 40; i++) {
      const secs = [...document.querySelectorAll('.sec-head h2')];
      if (secs.some((s) => s.textContent.includes('继续阅读'))) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  })()`);
  console.log('section found:', JSON.stringify(found));

  const report = await evalJs(sock, `(() => {
    const heads = [...document.querySelectorAll('.sec-head')];
    const rows = [];
    for (const head of heads) {
      const title = head.querySelector('h2')?.textContent || '';
      if (!title.includes('继续')) continue;
      const grid = head.nextElementSibling;
      if (!grid) continue;
      for (const card of [...grid.querySelectorAll(':scope > div')]) {
        const poster = card.querySelector('.poster');
        if (!poster) continue;
        const pr = poster.getBoundingClientRect();
        const img = poster.querySelector('img.cv-img');
        const gen = poster.querySelector('.cv-gen');
        const inner = img || gen;
        const ir = inner ? inner.getBoundingClientRect() : null;
        rows.push({
          section: title.trim(),
          posterW: Math.round(pr.width * 10) / 10,
          posterH: Math.round(pr.height * 10) / 10,
          ratio: pr.height > 0 ? Math.round((pr.width / pr.height) * 1000) / 1000 : 0,
          innerTag: inner ? inner.tagName : '(none)',
          innerW: ir ? Math.round(ir.width * 10) / 10 : 0,
          innerH: ir ? Math.round(ir.height * 10) / 10 : 0,
          natural: img ? img.naturalWidth + 'x' + img.naturalHeight : '',
          naturalRatio: img && img.naturalHeight > 0 ? Math.round((img.naturalWidth / img.naturalHeight) * 1000) / 1000 : 0,
          fit: img ? getComputedStyle(img).objectFit : '(gen)',
          title: (card.querySelector('.p-nm')?.textContent || '').slice(0, 16),
        });
      }
    }
    return JSON.stringify(rows);
  })()`);
  const rows = JSON.parse(report);
  for (const r of rows) console.log(JSON.stringify(r));
  const ratios = [...new Set(rows.map((r) => r.ratio))];
  const consistent = ratios.length <= 1 || Math.max(...ratios) - Math.min(...ratios) < 0.02;
  console.log('---');
  console.log('distinct poster ratios:', ratios.join(', '));
  console.log('container ratio consistent (tol 2%):', consistent);
  const innerOK = rows.every((r) => r.innerW === r.posterW && r.innerH === r.posterH);
  console.log('inner fills container:', innerOK);
  sock.close();
  chrome.kill();
}

main().catch((e) => {
  console.error('PROBE FAIL:', e);
  chrome.kill();
  process.exit(1);
});
