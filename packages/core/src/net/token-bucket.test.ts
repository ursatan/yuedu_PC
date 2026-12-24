/**
 * 令牌桶（带宽闸门）的**确定性**行为契约。
 *
 * 为什么要单独的用例文件、且要注入假时钟：`__tests__/net-guard.test.ts` 的 ③ 只有一条端到端
 * 吞吐判据，它按**墙钟**算字节/秒 —— 被两件与限速无关的事左右：
 *  ① OS/undici 给的 `reader.read()` 分块长度（单块 > 桶容量时按容量记，见 `TokenBucket.take`）；
 *  ② 机器负载（Windows 上尤其明显）。
 * 于是同一份实现会时红时绿：R6 基线在 Linux 上也复现了
 * `吞吐 373KB/s 超过上限 200KB/s 的 1.5 倍`，而同一条用例的 `elapsed > 1.5s` 是通过的。
 *
 * 本文件分两层：
 *  · **端到端**（① ②）：走公开 `createHttpClient`，只判「确实被限速了」的下界 —— 真实时钟下
 *    也稳定（R6 基线 commit 就是这两条，先立后用）；
 *  · **桶层确定性**（③~⑥）：用注入的假时钟逐毫秒推进，把「补多少 / 等多久 / 取整方向 /
 *    0 与满桶边界」锁成跨平台完全一致。这一层才是「上限」语义的真正判据。
 */
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import test, { after, before } from 'node:test';

import { __testing, configureNetGuard, createHttpClient, resetNetStats } from './index';

const { TokenBucket, capacityOf, realBucketClock } = __testing;

// ───────────────────────────── 端到端（真实时钟，只判下界） ─────────────────────────────

let server: Server;
let base = '';

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const bytes = Number(url.searchParams.get('bytes') ?? '10');
    const chunk = Buffer.alloc(64 * 1024, 0x61);
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    let sent = 0;
    const push = () => {
      if (sent >= bytes) { res.end(); return; }
      const n = Math.min(chunk.length, bytes - sent);
      sent += n;
      // 分片写出：让「限速」有可观测的时间维度（与 `__tests__/net-guard.test.ts` 同一手法）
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

test('① 桶空后按速率排队：600KB @200KB/s 必须秒级等待', async () => {
  const cap = 200 * 1024;
  configureNetGuard({ maxConcurrent: 4, maxPerHost: 4, maxBytesPerSec: cap, maxBodyBytes: 8 * 1024 * 1024 });
  resetNetStats();
  const http = createHttpClient();
  /**
   * R30 相对判据：下界从墙钟 1.5s 改为 **≥900 ms** + **允许 1 次重试**（同 `__tests__/net-guard.test.ts` ③）。
   * 判据方向不变（仍是「限速确实生效」的下界）：限速若失效，600KB 本地回环是几十毫秒。
   */
  const MIN_MS = 900;
  let elapsedMs = 0;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const t0 = Date.now();
    const res = await http.request(`${base}/drain?bytes=${600 * 1024}`);
    elapsedMs = Date.now() - t0;
    assert.equal((res.body as string).length, 600 * 1024, '正文应完整（未被截断）');
    if (elapsedMs >= MIN_MS) break;
  }
  // 600KB @200KB/s = 3s；扣掉 64KB 突发额度仍应 > 900ms（**只判下界**：上限由下面的桶层用例锁）
  assert.ok(
    elapsedMs >= MIN_MS,
    `600KB @200KB/s 至少应耗时 ~${MIN_MS}ms（重试 1 次后仍不达下界，限速可能失效），实际 ${elapsedMs}ms`,
  );
});

test('② 单块超过桶容量 ⇒ 按容量放行，大块不会被无限期挂住', async () => {
  // 20KB/s ⇒ 容量仍是下限 64KB；96KB 的第二块（32KB）要排队 32KB/20KB/s ≈ 1.6s
  const cap = 20 * 1024;
  configureNetGuard({ maxConcurrent: 4, maxPerHost: 4, maxBytesPerSec: cap, maxBodyBytes: 8 * 1024 * 1024 });
  resetNetStats();
  const http = createHttpClient();
  const t0 = Date.now();
  const res = await http.request(`${base}/bigchunk?bytes=${96 * 1024}`);
  const elapsed = (Date.now() - t0) / 1000;
  assert.equal((res.body as string).length, 96 * 1024, '正文应完整');
  assert.ok(elapsed > 1.2, `超出突发额度的那部分应排队，实际 ${elapsed.toFixed(2)}s`);
  assert.ok(elapsed < 20, `大块不许死等（判据：单块按容量记），实际 ${elapsed.toFixed(2)}s`);
});

// ───────────────────────────── 桶层确定性（假时钟） ─────────────────────────────

/**
 * 假时钟：`now()` 只随 `advance()` 前进，`setTimeout` 只登记不真跑。
 *
 * `advance()` 按「到期时间 + 登记顺序」逐个触发并让出宏任务 —— `TokenBucket.take` 的等待是
 * `await new Promise(...)`，定时器回调 resolve 之后 `for(;;)` 还要继续跑，必须给事件循环让路。
 */
class FakeClock {
  private t = 1_700_000_000_000;
  private seq = 0;
  private timers: Array<{ at: number; fn: () => void; seq: number }> = [];

  readonly now = (): number => this.t;
  readonly setTimeout = (fn: () => void, ms: number): void => {
    this.timers.push({ at: this.t + ms, fn, seq: this.seq++ });
  };

  /** 已登记但还没触发的定时器数（用来断言「到底排没排队」） */
  get pending(): number {
    return this.timers.length;
  }

  /** 最早一个定时器的到期时刻（没有则 null） */
  nextAt(): number | null {
    if (!this.timers.length) return null;
    return this.timers.reduce((m, x) => Math.min(m, x.at), Number.POSITIVE_INFINITY);
  }

  /** 推进虚拟时间 `ms` 毫秒，沿途触发所有到期定时器 */
  async advance(ms: number): Promise<void> {
    const target = this.t + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
      const next = this.timers[0];
      if (!next || next.at > target) break;
      this.timers.shift();
      this.t = next.at;
      next.fn();
      await new Promise<void>((r) => setImmediate(r)); // 让 take() 的 for(;;) 继续跑
    }
    this.t = target;
  }
}

/** 让 `rate` 生效并返回容量（容量 = max(64KB, rate/4)） */
function useRate(rate: number): number {
  configureNetGuard({ maxConcurrent: 4, maxPerHost: 4, maxBytesPerSec: rate, maxBodyBytes: 8 * 1024 * 1024 });
  return capacityOf(rate);
}

/**
 * 跑一个 take 直到完成，返回耗掉的**虚拟**毫秒。
 *
 * 有**虚拟时间预算**（默认 5 秒）：实现被改错时（比如补充速率减半）只会得到一条明确的
 * 「预算内没完成」失败，而不是把测试挂死 —— 这条约束保证 mutation 验证能跑完。
 */
async function takeVirtual(
  clock: FakeClock,
  bucket: InstanceType<typeof TokenBucket>,
  bytes: number,
  maxVirtualMs = 5_000,
): Promise<number> {
  const t0 = clock.now();
  let done = false;
  const p = bucket.take(bytes).then(() => { done = true; });
  await new Promise<void>((r) => setImmediate(r)); // 先走到「拿不到令牌 ⇒ 登记定时器」那一拍
  while (!done && clock.now() - t0 <= maxVirtualMs) {
    const next = clock.nextAt();
    if (next === null) break; // 挂起却没人排定时器 ⇒ 死等，交给下面的 assert 报
    await clock.advance(Math.max(1, next - clock.now()));
  }
  assert.ok(done, `take(${bytes}) 在 ${maxVirtualMs}ms 虚拟时间内没有完成`);
  await p;
  return clock.now() - t0;
}

/** 判断某个 promise 是否已经落定（给「还没到点不该放行」用） */
async function settledOf(p: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void p.then(() => { settled = true; }, () => { settled = true; });
  await new Promise<void>((r) => setImmediate(r));
  return settled;
}

test('③ 桶空后按速率排队：排队量 = 字节 / 速率（不掺墙钟）', async () => {
  const rate = 200 * 1024;
  const cap = useRate(rate);
  assert.equal(cap, 64 * 1024, '200KB/s ⇒ 容量取 64KB 下限');

  const clock = new FakeClock();
  const bucket = new TokenBucket(clock);
  // 容量 64KB @200KB/s ⇒ 攒满一个容量要 320ms
  const ms = await takeVirtual(clock, bucket, cap);
  assert.ok(ms >= 320 && ms <= 321, `攒满容量应等 ~320ms，实际 ${ms}ms`);
  assert.equal(clock.pending, 0, '取到令牌后不该留下悬挂的定时器');
});

test('④ 单块超过桶容量 ⇒ 按容量记（不死等），且不按真实字节排队', async () => {
  const rate = 200 * 1024;
  const cap = useRate(rate);

  const clock = new FakeClock();
  const bucket = new TokenBucket(clock);
  // 请求 5×容量：need = min(bytes, cap) ⇒ 只等一个容量的时间
  const ms = await takeVirtual(clock, bucket, cap * 5);
  assert.ok(ms >= 320 && ms <= 321, `need 应被夹到容量 ⇒ 只等 320ms，实际 ${ms}ms`);

  // 紧随其后的小块仍要重新排队（说明上一步真的把桶扣空了，而不是白送）
  const clock2 = new FakeClock();
  const bucket2 = new TokenBucket(clock2);
  await takeVirtual(clock2, bucket2, cap);
  const t0 = clock2.now();
  const p = bucket2.take(1);
  await new Promise<void>((r) => setImmediate(r));
  assert.equal(clock2.pending, 1, '桶已空 ⇒ 哪怕 1 字节也要排队');
  await clock2.advance(4);
  assert.equal(await settledOf(p), false, '4ms 时还不该放行（下限 5ms）');
  await clock2.advance(1);
  await p;
  assert.equal(clock2.now() - t0, 5, '1 字节也要等满 5ms 下限');
});

test('⑤ 令牌按注入时间推进，但不超过容量（满桶不再累积）', async () => {
  const rate = 200 * 1024;
  const cap = useRate(rate);

  const clock = new FakeClock();
  const bucket = new TokenBucket(clock);
  // 先扣空一个容量
  await takeVirtual(clock, bucket, cap);
  // 空闲 10 秒：够补 2MB，但容量只有 64KB ⇒ 只能满桶
  await clock.advance(10_000);
  const t0 = clock.now();
  await bucket.take(cap);
  assert.equal(clock.now(), t0, '满桶取一个容量应零等待');
  // 桶确实只剩 0：再取 1 字节必须排队（证明没有攒下 10 秒的额度）
  const p = bucket.take(1);
  await new Promise<void>((r) => setImmediate(r));
  assert.equal(clock.pending, 1, '取了整桶之后再取 1 字节必须排队（容量上限生效）');
  await clock.advance(5);
  await p;
});

test('⑥ 取整方向：waitMs = max(5, ceil(miss / 速率 × 1000))', async () => {
  const tick = (): Promise<void> => new Promise<void>((r) => setImmediate(r));

  // ① 下限：307200 B/s 下 miss=1 ⇒ 0.0033ms ⇒ 必须抬到 5ms
  {
    const cap = useRate(307_200);
    assert.equal(cap, 76800, '307200/4 = 76800 ⇒ 高于 64KB 下限，按 1/4 取');
    const clock = new FakeClock();
    const bucket = new TokenBucket(clock);
    await takeVirtual(clock, bucket, cap); // 扣空
    const t0 = clock.now();
    const p = bucket.take(1);
    await tick();
    const nextA = clock.nextAt();
    assert.notEqual(nextA, null, 'miss=1 应排队（不该立即放行）');
    assert.equal(nextA! - clock.now(), 5, 'miss=1 应排 5ms（下限）');
    await clock.advance(5);
    await p;
    assert.equal(clock.now() - t0, 5, 'miss=1 应等满 5ms 下限');
  }

  // ② 向上取整：3000 B/s 下 miss=100 ⇒ 33.333ms ⇒ 必须排 34ms（floor 会排 33ms）
  {
    const cap = useRate(3_000); // 容量取 64KB 下限
    const clock = new FakeClock();
    const bucket = new TokenBucket(clock);
    await takeVirtual(clock, bucket, cap); // 扣空（这一等本身就是 ceil 的 21846ms）
    const p = bucket.take(100);
    await tick();
    const nextB = clock.nextAt();
    assert.notEqual(nextB, null, 'miss=100 应排队（不该立即放行）');
    const delay = nextB! - clock.now();
    assert.equal(delay, 34, `miss=100 @3000B/s 应排 34ms（向上取整），实际 ${delay}ms`);
    await clock.advance(delay);
    await p;
  }
});

test('⑦ 边界 0 / 满桶：新桶 0 令牌必须排队；满桶直接放行且余额 = 容量 − 取走量', async () => {
  const cap = useRate(200 * 1024);

  // 边界 0：刚构造的桶 tokens=0 ⇒ 第一块也要排队
  const clock = new FakeClock();
  const bucket = new TokenBucket(clock);
  const p = bucket.take(1024);
  await new Promise<void>((r) => setImmediate(r));
  assert.equal(clock.pending, 1, '新桶 0 令牌 ⇒ 必须先排队');
  await clock.advance(320);
  await p;

  // 满桶：先补满，再取 1/4 容量 ⇒ 立即放行，余额 3/4 容量仍在
  await clock.advance(10_000);
  const t0 = clock.now();
  await bucket.take(Math.floor(cap / 4));
  assert.equal(clock.now(), t0, '满桶取 1/4 容量应零等待');
  // 余额还在 ⇒ 再取 3/4 容量仍零等待；再取 1 字节才排队
  await bucket.take(Math.floor((cap * 3) / 4));
  assert.equal(clock.now(), t0, '余额 = 容量 − 取走量，取走 3/4 仍应零等待');
  const p2 = bucket.take(1);
  await new Promise<void>((r) => setImmediate(r));
  assert.equal(clock.pending, 1, '整桶取空后再取 1 字节必须排队');
  await clock.advance(5);
  await p2;
});

test('⑧ 默认时钟等价于现状：不传 clock ⇒ Date.now + 全局 setTimeout', async () => {
  // 生产路径的构造点（`const bucket = new TokenBucket()`）不带第二参 ⇒ 必须走真实时钟
  const before = Date.now();
  const t = realBucketClock.now();
  const after = Date.now();
  assert.ok(t >= before && t <= after, '默认 now() 必须就是 Date.now');

  // 默认 setTimeout 必须真的排到全局定时器上（注入缝默认值等价于现状）
  let fired = false;
  realBucketClock.setTimeout(() => { fired = true; }, 0);
  assert.equal(fired, false, '默认 setTimeout 不是同步执行');
  await new Promise<void>((r) => setTimeout(r, 5));
  assert.equal(fired, true, '默认 setTimeout 应真的在全局定时器上触发');
});
