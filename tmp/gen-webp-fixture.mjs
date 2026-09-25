/**
 * 生成 webp 测试样本（**合成图**，不引用任何站点素材）。
 *
 * 为什么要 Chrome：本仓没有 webp 编码器（`pngjs`/`jpeg-js` 只覆盖 PNG/JPEG），
 * 而测试需要一份**真实的有损 VP8 webp** 来锁「webp 解码」这条路径。
 * 无头 Chrome 的 `canvas.toDataURL('image/webp')` 正好能产出。
 *
 * 图样刻意画成「上半渐变 + 每 8px 一条白线 + 下半纯色块」——一旦将来有人改动
 * 像素搬运逻辑，肉眼/断言都容易看出错位。
 *
 * 用法：node tmp/gen-webp-fixture.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9226;
const SHELL = path.join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe',
);
const OUT = 'packages/core/src/__tests__/fixtures/sample.webp';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
let ws;
let msgId = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}

try {
  let info;
  for (let i = 0; i < 40; i++) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(300); }
  }
  if (!info) throw new Error('CDP 连不上');
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(m.error.message)); else res(m.result);
    }
  };
  await send('Runtime.enable');

  const r = await send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const W = 64, H = 120;
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const g = c.getContext('2d');
      // 上半：横向渐变
      const grad = g.createLinearGradient(0, 0, W, 0);
      grad.addColorStop(0, '#ff0000'); grad.addColorStop(1, '#0000ff');
      g.fillStyle = grad; g.fillRect(0, 0, W, H / 2);
      // 每 8px 一条白线（便于肉眼/断言识别错位）
      g.fillStyle = '#ffffff';
      for (let y = 0; y < H / 2; y += 8) g.fillRect(0, y, W, 1);
      // 下半：纯色块
      g.fillStyle = '#00a000'; g.fillRect(0, H / 2, W, H / 2);
      const url = c.toDataURL('image/webp', 0.9);
      return { url, isWebp: url.startsWith('data:image/webp') };
    })()`,
  });
  const { url, isWebp } = r.result.value;
  if (!isWebp) throw new Error(`Chrome 未产出 webp（拿到 ${String(url).slice(0, 40)}）`);
  const b64 = String(url).split(',')[1];
  const buf = Buffer.from(b64, 'base64');
  mkdirSync(path.dirname(OUT), { recursive: true });
  writeFileSync(OUT, buf);
  // 复核：确认是 VP8（有损）
  const kind = buf.slice(12, 16).toString();
  console.log(`已写入 ${OUT}：${buf.length} 字节，chunk=${JSON.stringify(kind)}（${kind === 'VP8 ' ? '有损 VP8' : kind}）`);
} catch (e) {
  console.error('生成失败:', String(e.message).slice(0, 300));
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  chrome.kill();
  setTimeout(() => process.exit(process.exitCode ?? 0), 400);
}
