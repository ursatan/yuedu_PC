/**
 * 缺陷类T —— 网络护栏（2026-09-21，用户实测报告后新增）。
 *
 * 背景：跑全量基线时「占满全部网络带宽 → 同局域网其它设备卡死无法上网」，同时服务端超时暴增。
 * 成因三条：① 裸 `fetch()` 无连接/并发上限（undici 单 origin 不限连接 → NAT/连接表被打满）；
 * ② 目录多页 `Promise.all` 无界扇出；③ 媒体源整包下载（数十 MB）。
 *
 * 本测试锁四件事（全部用**本地 HTTP 服务**，不碰外网）：
 * 1. 全局并发上限；2. 单主机并发上限；3. 令牌桶限速（实测 B/s ≤ 上限）；4. 响应体上限（截断 + 留痕标记）。
 */
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import test, { after, before } from 'node:test';

import {
  createHttpClient,
  configureNetGuard,
  netStats,
  resetNetStats,
  defaultNetGuardConfig,
} from '../index';

let server: Server;
let base = '';
/** 服务端同时在飞的请求数（用来验证「上限真的生效」） */
let inFlight = 0;
let peakInFlight = 0;
/** 服务端累计写出的字节（用来验证限速） */
let servedBytes = 0;

before(async () => {
  server = createServer((req, res) => {
    inFlight++;
    peakInFlight = Math.max(peakInFlight, inFlight);
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const bytes = Number(url.searchParams.get('bytes') ?? '10');
    const chunk = Buffer.alloc(Math.min(bytes, 64 * 1024), 0x61);
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    let sent = 0;
    const push = () => {
      if (sent >= bytes) {
        servedBytes += sent;
        inFlight--;
        res.end();
        return;
      }
      const n = Math.min(chunk.length, bytes - sent);
      sent += n;
      // 分片写出：让「限速」有可观测的时间维度
      res.write(chunk.subarray(0, n)) ? setTimeout(push, 1) : res.once('drain', push);
    };
    push();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  configureNetGuard(null);
  server.closeAllConnections?.();
  await new Promise<void>((r) => server.close(() => r()));
});

/** 每例前重置计数（`lastPeak` 用来按「本次窗口」比较） */
function resetCounters() {
  inFlight = 0;
  peakInFlight = 0;
  servedBytes = 0;
  resetNetStats();
}

test('① 全局并发上限：同时在飞不超过 maxConcurrent', async () => {
  configureNetGuard({ maxConcurrent: 2, maxPerHost: 10, maxBytesPerSec: 50 * 1024 * 1024, maxBodyBytes: 8 * 1024 * 1024 });
  resetCounters();
  const http = createHttpClient();
  const jobs = Array.from({ length: 10 }, () => http.request(`${base}/x?bytes=64`));
  const res = await Promise.all(jobs);
  assert.equal(res.length, 10);
  assert.ok(peakInFlight <= 2, `峰值并发应 ≤2，实际 ${peakInFlight}`);
  assert.ok(netStats.peakInFlight <= 2, `护栏自记峰值应 ≤2，实际 ${netStats.peakInFlight}`);
});

test('② 单主机并发上限：同一 host 被单独限流', async () => {
  configureNetGuard({ maxConcurrent: 10, maxPerHost: 2, maxBytesPerSec: 50 * 1024 * 1024, maxBodyBytes: 8 * 1024 * 1024 });
  resetCounters();
  const http = createHttpClient();
  await Promise.all(Array.from({ length: 8 }, () => http.request(`${base}/y?bytes=64`)));
  assert.ok(peakInFlight <= 2, `单主机峰值应 ≤2，实际 ${peakInFlight}`);
});

test('③ 带宽上限（令牌桶）：实测吞吐不得超过上限（±50% 容差）', async () => {
  const cap = 200 * 1024; // 200KB/s
  configureNetGuard({ maxConcurrent: 4, maxPerHost: 4, maxBytesPerSec: cap, maxBodyBytes: 8 * 1024 * 1024 });
  resetCounters();
  const http = createHttpClient();
  const t0 = Date.now();
  const res = await http.request(`${base}/big?bytes=${600 * 1024}`); // 600KB
  const elapsed = (Date.now() - t0) / 1000;
  assert.equal(typeof res.body, 'string');
  const len = (res.body as string).length;
  assert.ok(len >= 590 * 1024, `正文应完整（未被截断）: ${len}`);
  const bps = len / elapsed;
  assert.ok(bps <= cap * 1.5, `吞吐 ${(bps / 1024).toFixed(0)}KB/s 超过上限 ${cap / 1024}KB/s 的 1.5 倍`);
  assert.ok(elapsed > 1.5, `600KB @200KB/s 至少应耗时 ~1.5s，实际 ${elapsed.toFixed(2)}s`);
});

test('④ 响应体上限：超限截断 + 标记 truncated（不静默）', async () => {
  configureNetGuard({ maxConcurrent: 4, maxPerHost: 4, maxBytesPerSec: 50 * 1024 * 1024, maxBodyBytes: 8 * 1024 * 1024 });
  resetCounters();
  const http = createHttpClient();
  const res = await http.request(`${base}/huge?bytes=${2 * 1024 * 1024}`, { maxBodyBytes: 256 * 1024 });
  assert.equal(res.truncated, true, '应标记 truncated');
  const len = (res.body as string).length;
  assert.ok(len <= 256 * 1024 && len >= 255 * 1024, `应恰好截到 256KB，实际 ${len}`);
  assert.equal(netStats.truncated, 1);
});

test('⑤ 默认护栏：按「线路 100Mbps 的 30%」推导，且并发/体积都有默认值', () => {
  configureNetGuard(null);
  const cfg = defaultNetGuardConfig();
  assert.equal(cfg.maxConcurrent, 6);
  assert.equal(cfg.maxPerHost, 2);
  // 100Mbps 的 30% = 30Mbps = 3.75MB/s
  assert.equal(cfg.maxBytesPerSec, Math.floor((100 * 1_000_000) / 8 * 0.3));
  assert.equal(cfg.maxBodyBytes, 8 * 1024 * 1024);
});
