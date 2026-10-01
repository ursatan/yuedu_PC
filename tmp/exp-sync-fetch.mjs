/**
 * #160 可行性实验：**主线程同步等 worker 的 HTTP 结果**（不依赖任何子进程）。
 *
 * 目的：给 L1 的 `java.ajax`（现在是 `execFileSync('curl')`）找一个**不依赖 spawn**的同步实现。
 * 原理：主线程 `Atomics.wait` 阻塞（Node 允许，浏览器不允许）；worker 内 `fetch` 后把字节写进
 * **SharedArrayBuffer**，再 `Atomics.notify`。注意结果**不能经 postMessage 回传** —— 主线程阻塞时
 * 收不到 message。
 */
import { Worker } from 'node:worker_threads';

const SRC = `
const { parentPort } = require('node:worker_threads');
parentPort.on('message', async (m) => {
  const { sab, url } = m;
  const meta = new Int32Array(sab, 0, 64);
  const body = new Uint8Array(sab, 256);
  let status = 0, len = 0, err = '';
  try {
    const r = await fetch(url, { redirect: 'follow' });
    status = r.status;
    const buf = new Uint8Array(await r.arrayBuffer());
    len = Math.min(buf.length, body.length);
    body.set(buf.subarray(0, len));
  } catch (e) { err = String(e && e.message || e); }
  Atomics.store(meta, 0, status);
  Atomics.store(meta, 1, len);
  Atomics.store(meta, 2, err.length);
  const eb = new Uint8Array(sab, 256 + body.length, err.length);
  for (let i = 0; i < err.length; i++) eb[i] = err.charCodeAt(i) & 0xff;
  Atomics.store(meta, 3, 1);      // 完成标志
  Atomics.notify(meta, 3);
});
`;

const BODY_CAP = 8 * 1024 * 1024;
const sab = new SharedArrayBuffer(256 + BODY_CAP);
const meta = new Int32Array(sab, 0, 64);
const body = new Uint8Array(sab, 256);

const w = new Worker(SRC, { eval: true });
w.unref?.();
const post = (m) => new Promise((r) => w.once('message', r));

function syncGet(url, timeoutMs) {
  Atomics.store(meta, 3, 0);
  // 注意：worker 里是异步 fetch，我们直接 postMessage 派活（不等回复）
  w.postMessage({ sab, url });
  const t0 = Date.now();
  const r = Atomics.wait(meta, 3, 0, timeoutMs);
  const ms = Date.now() - t0;
  if (r === 'timed-out') return { ok: false, why: 'timeout', ms };
  const status = Atomics.load(meta, 0);
  const len = Atomics.load(meta, 1);
  const errLen = Atomics.load(meta, 2);
  const err = errLen ? Buffer.from(new Uint8Array(sab, 256 + body.length, errLen)).toString('utf8') : '';
  return { ok: status > 0, status, len, ms, head: Buffer.from(body.subarray(0, 60)).toString('utf8'), err };
}

console.log('--- 实验 1：正常请求 ---');
console.log(JSON.stringify(syncGet('https://api.linpx.ink/pixiv/novel/29254016/cache', 20000)));

console.log('--- 实验 2：不可达域名（应走 err/超时，不挂死）---');
console.log(JSON.stringify(syncGet('https://no-such-host-xyz.invalid/', 8000)));

console.log('--- 实验 3：连发 3 次（验证可复用、无竞态）---');
for (const u of ['https://api.linpx.ink/pixiv/novel/29254016/cache', 'https://api.linpx.ink/fav/user/cache', 'https://api.linpx.ink/pixiv/novel/29254016/cache']) {
  const r = syncGet(u, 15000);
  console.log('  ', r.status ?? '-', 'len=' + r.len, r.ms + 'ms');
}

await w.terminate();
console.log('--- 结束（主线程可用 Atomics.wait：是）---');
void post;
