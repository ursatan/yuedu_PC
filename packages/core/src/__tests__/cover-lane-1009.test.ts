/**
 * `#1009` 回归锁：`lane:'cover'` 必须**完全绕开**业务请求的并发闸门与域名熔断。
 *
 * 现场：慢图床封面把业务闸门槽位占满 ⇒ 搜索/详情/目录排队、前端心跳误判离线。
 * 本用例把业务全局并发压到 **1**，同时开两条慢封面；此时普通业务请求仍应秒回。
 * 如果 cover lane 又接回 `globalSem`/`acquireTraffic`，第三条请求会排在 1.2s 的封面后面。
 */
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import test, { after, before } from 'node:test';

import {
  configureNetGuard,
  configureTraffic,
  createHttpClient,
  resetTraffic,
} from '../net';

let server: Server;
let base = '';
let inFlight = 0;
let peakInFlight = 0;

/**
 * 慢封面耗时（唯一「被等对象」）。**判据是相对的**：业务请求必须在它的一半内完成。
 *
 * 为什么不用绝对毫秒：`#1009`/R16 起两次抖动的实测值分别是 1009ms / 1000ms（本机空闲时
 * 单跑 3/3 绿）—— 绝对阈值量到的是「机器当下有多忙」，不是「有没有被串行化」。
 * 相对判据只抓一件事：**如果 cover lane 又接回业务闸门**，业务请求必然要等慢封面跑完
 * （≈ `SLOW_MS`），与机器快慢无关 ⇒ 一定会越过 `SLOW_MS / 2`。
 * ⚠️ 阈值只为抓「完全被串行化 / 真的在等」，不是性能基准。
 */
const SLOW_MS = 3_000;

before(async () => {
  server = createServer((req, res) => {
    inFlight++;
    peakInFlight = Math.max(peakInFlight, inFlight);
    const done = () => {
      inFlight--;
    };
    if ((req.url ?? '').startsWith('/slow')) {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'image/jpeg' });
        res.end('slow-image');
        done();
      }, SLOW_MS);
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
    done();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  configureTraffic(null);
  configureNetGuard(null);
  server.closeAllConnections?.();
  await new Promise<void>((r) => server.close(() => r()));
});

test('#1009 cover lane 不占业务并发：业务全局上限=1 时慢封面仍不阻塞普通请求', async () => {
  configureTraffic({ globalMaxConcurrent: 1, globalRps: 100, domainTotal: 1, domainPool: 1 });
  configureNetGuard({ maxConcurrent: 1, maxPerHost: 1, maxBytesPerSec: 50 * 1024 * 1024, maxBodyBytes: 8 * 1024 * 1024 });
  resetTraffic();
  inFlight = 0;
  peakInFlight = 0;
  const http = createHttpClient();

  const covers = [
    http.request(`${base}/slow-1`, { lane: 'cover', timeout: 5000 }),
    http.request(`${base}/slow-2`, { lane: 'cover', timeout: 5000 }),
  ];
  // 给封面先拿到自己的通道槽位（业务闸门此时应仍空闲）
  await new Promise((r) => setTimeout(r, 80));

  const t0 = Date.now();
  const normal = await http.request(`${base}/fast`);
  const normalMs = Date.now() - t0;
  assert.equal(normal.status, 200);
  assert.ok(
    normalMs < SLOW_MS / 2,
    `业务请求不得排在慢封面后面（实际 ${normalMs}ms，上限 ${SLOW_MS / 2}ms = 慢封面耗时的一半；` +
      '阈值只为抓「完全被串行化」，不是性能基准）',
  );
  assert.ok(peakInFlight >= 3, `封面应与业务同时在飞（峰值 ${peakInFlight}，全局业务上限仅 1）`);

  await Promise.all(covers);
});
