/**
 * `#R18-P0-1` **`/api/proxy` 跟随 302 之后必须逐跳复核私网目标**（第 3 个 P0 的回归锁）。
 *
 * 缺陷：R14 只判**初始 URL**一次（`get.ts` 的 `blockCrossOriginPrivateTarget`），而真正的跳转由
 * core `net/index.ts` 的 `MAX_REDIRECT_HOPS = 20` 循环完成 —— 公网 URL 302 到
 * `http://127.0.0.1:<port>/api/user/snapshot` 就能带着 `Origin` 读走本机 API。
 * 修法：`routes/proxy/guard.ts` 的 `blockCrossOriginPrivateRedirects` 用 `HttpResponse.redirects`
 * （core `#699` 已记录每一跳）逐跳再问一次同一个判据（`proxy-private-guard.ts`）。
 *
 * 本文件分两层，**都不出网**：
 *  · 判据层：直接喂 `redirects` 替身 + 注入的判定器（「假 DNS」），锁 403 的形状、命中跳的 `url`、
 *    全公网链放行、不带 `Origin` 一律放行；
 *  · 接线层：**真实**起一个只监听 `127.0.0.1` 的上游，让它 302 到本进程 app 的
 *    `/api/user/snapshot`；先用 core 的 `createHttpClient()` 证明「传输层照常跟随、`redirects`
 *    有记录」（= 修前路由原样中继的就是这份响应），再把它交给新的逐跳复核 ⇒ 403。
 *
 * ⚠️ 为什么没有「公网初始 URL → 302 私网」的端到端 inject 用例：本机可达的任何地址都是回环，
 *    而初始判定（含 DNS 复核）对回环必定先 403 —— 离线下无法构造「初始公网」的请求。
 *    真实攻击面的形状用上面的替身 + 真实响应对象覆盖，修前/修后证据见 `probe-proxy-p0.mts`。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createHttpClient } from '@yuedu/core';

import { blockCrossOriginPrivateRedirects } from './routes/proxy/guard';
import type { AppHandle } from './app';

const ORIGIN_NULL = { origin: 'null' };

/** 最小替身：只记录 `code()` / `send()`，与真实 reply 的调用姿势一致 */
function fakeReply(): { reply: FastifyReply; state: { code?: number; body?: unknown } } {
  const state: { code?: number; body?: unknown } = {};
  const reply = {
    code(c: number) {
      state.code = c;
      return reply;
    },
    send(b: unknown) {
      state.body = b;
      return reply;
    },
  } as unknown as FastifyReply;
  return { reply, state };
}

function fakeReq(headers: Record<string, string>): FastifyRequest {
  return { headers } as unknown as FastifyRequest;
}

/* ── 判据层 ───────────────────────────────────────────────────────────── */

test('#R18-P0-1 ① 链上任何一跳落私网 ⇒ 403，响应体带**命中的那一跳**，并取消上游流', async () => {
  let cancelled = 0;
  const { reply, state } = fakeReply();
  const blocked = await blockCrossOriginPrivateRedirects(
    fakeReq(ORIGIN_NULL),
    reply,
    {
      redirects: [
        { target: 'https://cdn-a.r18.example/step.jpg' },
        { target: 'http://127.0.0.1:3000/api/user/snapshot' },
      ],
      stream: {
        cancel: async () => {
          cancelled++;
        },
      },
    },
    // 假 DNS：前两跳都是公网（离线不能真的解析），只让回环那一跳命中
    { check: async (t) => ({ blocked: /^http:\/\/127\.0\.0\.1:3000\//.test(t) }) },
  );
  assert.equal(blocked, true);
  assert.equal(state.code, 403);
  assert.deepEqual(state.body, { error: '目标地址不允许跨源代理', url: 'http://127.0.0.1:3000/api/user/snapshot' });
  assert.equal(cancelled, 1, '命中后必须取消上游流（否则连接挂住）');
});

test('#R18-P0-1 ② 全公网链 ⇒ 放行，逐跳都问过判据（不改变正常 3xx）', async () => {
  const asked: string[] = [];
  const { reply, state } = fakeReply();
  const blocked = await blockCrossOriginPrivateRedirects(
    fakeReq(ORIGIN_NULL),
    reply,
    {
      redirects: [
        { target: 'https://cdn-a.r18.example/1.jpg' },
        { target: 'https://cdn-b.r18.example/2.jpg' },
      ],
    },
    {
      check: async (t) => {
        asked.push(t);
        return { blocked: false };
      },
    },
  );
  assert.equal(blocked, false, '公网跳公网必须照常');
  assert.equal(state.code, undefined, '不许写任何状态码');
  assert.deepEqual(asked, ['https://cdn-a.r18.example/1.jpg', 'https://cdn-b.r18.example/2.jpg'], '每一跳都要复核（顺序即发生顺序）');
});

test('#R18-P0-1 ③ 不带 Origin（自调 / 同源）⇒ 即使链上有私网也放行（app.ts 段评自调依赖这条）', async () => {
  const { reply, state } = fakeReply();
  const blocked = await blockCrossOriginPrivateRedirects(
    fakeReq({}),
    reply,
    { redirects: [{ target: 'http://127.0.0.1:3000/api/user/snapshot' }] },
    { check: async () => ({ blocked: true }) },
  );
  assert.equal(blocked, false);
  assert.equal(state.code, undefined);
});

test('#R18-P0-1 ④ 没有跳转（redirects 缺省）⇒ 不判不写（与 R14 的初始判定不重叠）', async () => {
  const { reply, state } = fakeReply();
  const blocked = await blockCrossOriginPrivateRedirects(fakeReq(ORIGIN_NULL), reply, {}, { check: async () => ({ blocked: true }) });
  assert.equal(blocked, false);
  assert.equal(state.code, undefined);
});

/* ── 接线层（真实 127.0.0.1 上游 + 真实响应对象） ─────────────────────── */

let handle: AppHandle;
let dataDir = '';
let upstream: http.Server;
let upstreamUrl = '';
/** 本进程 app 的真实监听端口（302 的目的地就是它） */
let appPort = 0;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r18-redirect-'));
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';
  process.env.YUEDU_PATROL = '0';
  const { createApp } = await import('./app');
  handle = createApp();
  await handle.app.ready();
  await handle.app.listen({ port: 0, host: '127.0.0.1' });
  const addr = handle.app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('app 没拿到监听端口');
  appPort = addr.port;

  upstream = http.createServer((req, res) => {
    if ((req.url ?? '').startsWith('/jump')) {
      // 「公网页面」：302 到本机 API（攻击者控制的公网 URL 就是这个形状）
      res.writeHead(302, { location: `http://127.0.0.1:${appPort}/api/user/snapshot` });
      res.end();
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('nope');
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const ua = upstream.address();
  if (!ua || typeof ua === 'string') throw new Error('上游没拿到端口');
  upstreamUrl = `http://127.0.0.1:${ua.port}`;
});

after(async () => {
  await new Promise<void>((r) => upstream.close(() => r()));
  await handle?.app.close();
  handle?.dispose();
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* Windows 句柄未释放 ⇒ 交系统临时目录清理 */
  }
});

test('#R18-P0-1 ⑤ 真实 302 → 本机 /api/user/snapshot：传输层照常跟随（修前路由原样中继的就是这份响应）', async () => {
  const httpClient = createHttpClient();
  const res = await httpClient.request(`${upstreamUrl}/jump`, { timeout: 10_000 });
  assert.equal(res.status, 200, 'core 必须照常跟完 302（本次不改 3xx 行为）');
  assert.equal(res.redirects?.length, 1, 'core 必须记录这一跳（#699）');
  assert.equal(res.redirects?.[0]?.status, 302);
  assert.equal(res.redirects?.[0]?.target, `http://127.0.0.1:${appPort}/api/user/snapshot`);
  const snap = JSON.parse(String(res.body)) as Record<string, unknown>;
  assert.ok(Object.keys(snap).length > 0, '落地响应确实是本机快照（修前 = 原样回给跨源调用方）');

  // 同一份真实响应交给新的逐跳复核（真实判据，无注入）⇒ 必须 403
  const { reply, state } = fakeReply();
  const blocked = await blockCrossOriginPrivateRedirects(fakeReq(ORIGIN_NULL), reply, res);
  assert.equal(blocked, true, '修后：这一跳必须被拦');
  assert.equal(state.code, 403);
  assert.deepEqual(state.body, { error: '目标地址不允许跨源代理', url: `http://127.0.0.1:${appPort}/api/user/snapshot` });
  assert.doesNotMatch(JSON.stringify(state.body), /books/, '403 响应里不许出现快照字段');
});

test('#R18-P0-1 ⑥ 路由层：不带 Origin 时同一跳转链照旧放行（自调 / 同源零回归）', async () => {
  const res = await handle.app.inject({ method: 'GET', url: `/api/proxy?u=${encodeURIComponent(`${upstreamUrl}/jump`)}` });
  assert.equal(res.statusCode, 200, '不带 Origin 必须与 base 一致（放行并跟随）');
  const body = JSON.parse(res.body) as Record<string, unknown>;
  assert.ok(Object.keys(body).length > 0, '跟随 302 后拿到的仍是快照 JSON');
});
