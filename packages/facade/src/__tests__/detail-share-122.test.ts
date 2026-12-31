/**
 * R122（F-26 二期①）**同书 `detail`：60s 短 TTL + 并发合并**。
 *
 * 要锁住的六件事（每一条都对应一个「很容易在重构里被改坏、而界面只表现为『又慢又卡』」的点）：
 *  ① 60s 内第二次打开同一本书 ⇒ **不再打源站**（引擎调用数不涨）；
 *  ② 不同的书 / 不同的 `extra` 不串（键必须带 id 与 extra）；
 *  ③ 并发两条同书请求 ⇒ **只跑一次引擎**，且**两个等待方都收到 `info` 分段帧**
 *    （只共享 owner 那一个回调 = 后到的请求详情头部永远空着）；
 *  ④ 失败**不缓存**（一次网络抖动不能把这本书钉住 60s）；
 *  ⑤ 共享任务因 **owner 自己的客户端断连**而失败 ⇒ 等待方**自跑一次**（不把别人的中断当结论）；
 *  ⑥ 两条显式绕行：`noCache`（规则工坊试跑必须真跑）与 `extra.refreshToc`（R119 目录回写要最新地址）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EngineHub, noopSandbox, type HubOptions } from '../index';
import type { RuleEngine, EngineContext, UnifiedDetail, UnifiedRequest } from '@yuedu/core';

type Impl = (call: number, ctx: EngineContext) => Promise<unknown>;

function makeDetailEngine(kind: string, impl: Impl): { engine: RuleEngine<unknown, unknown>; calls: () => number } {
  let calls = 0;
  const engine = {
    kind,
    version: '0.0.0',
    capabilities: ['detail'],
    detect: (raw: unknown) => (raw as Record<string, unknown>)?.['__kind'] === kind,
    compile: (raw: unknown) => ({ ok: true, rule: raw, issues: [] }),
    async detail(_rule: unknown, _req: UnifiedRequest, ctx: EngineContext): Promise<unknown> {
      calls += 1;
      return await impl(calls, ctx);
    },
  } as unknown as RuleEngine<unknown, unknown>;
  return { engine, calls: () => calls };
}

function makeHub(kind: string, engine: RuleEngine<unknown, unknown>): EngineHub {
  const hub = new EngineHub({ sandbox: noopSandbox } as unknown as HubOptions);
  hub.registerEngine(engine);
  hub.importSource({ __kind: kind, name: 'p' }, { id: `P-${kind}` });
  return hub;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const detailOf = (title: string, chapters = 2): UnifiedDetail =>
  ({ title, chapters: Array.from({ length: chapters }, (_, i) => ({ title: `第${i + 1}章`, payload: { i } })) }) as UnifiedDetail;

test('R122 ①：60s 内第二次同书 detail 命中内存（引擎只跑一次，响应 ≤50ms）', async () => {
  const kind = 'probe122ttl';
  const { engine, calls } = makeDetailEngine(kind, async () => detailOf('A'));
  const hub = makeHub(kind, engine);
  const req = { action: 'detail' as const, id: '{"bookId":"1"}' };

  const r1 = (await hub.run('detail', `P-${kind}`, req)) as UnifiedDetail;
  const t0 = Date.now();
  const r2 = (await hub.run('detail', `P-${kind}`, req)) as UnifiedDetail;
  const cost = Date.now() - t0;

  assert.equal(r1.title, 'A');
  assert.equal(r2.title, 'A');
  assert.equal(r2.chapters?.length, 2);
  assert.equal(calls(), 1, '60s 内第二次不应再打源站');
  assert.ok(cost < 50, `内存命中应为个位数毫秒级，实测 ${cost}ms`);
});

test('R122 ②：不同的书 / 不同的 extra 不串', async () => {
  const kind = 'probe122key';
  const { engine, calls } = makeDetailEngine(kind, async (n) => detailOf(`B${n}`));
  const hub = makeHub(kind, engine);

  await hub.run('detail', `P-${kind}`, { action: 'detail', id: '{"bookId":"1"}' });
  await hub.run('detail', `P-${kind}`, { action: 'detail', id: '{"bookId":"2"}' });
  await hub.run('detail', `P-${kind}`, { action: 'detail', id: '{"bookId":"1"}', extra: { v: 2 } });
  assert.equal(calls(), 3, 'id / extra 必须进键，否则会串书');

  // 回到第一个键：应命中第一轮的结果（B1），不能再跑引擎
  const again = (await hub.run('detail', `P-${kind}`, { action: 'detail', id: '{"bookId":"1"}' })) as UnifiedDetail;
  assert.equal(again.title, 'B1');
  assert.equal(calls(), 3);
});

test('R122 ③：并发同书只跑一次引擎，且两个等待方都收到 info 分段帧', async () => {
  const kind = 'probe122join';
  const { engine, calls } = makeDetailEngine(kind, async (_n, ctx) => {
    await sleep(30);
    ctx.onPartial?.({ title: 'A', chapters: [] } as unknown as UnifiedDetail);
    await sleep(10);
    return detailOf('A');
  });
  const hub = makeHub(kind, engine);
  const req = { action: 'detail' as const, id: '{"bookId":"1"}' };

  const first: string[] = [];
  const second: string[] = [];
  const p1 = hub.run('detail', `P-${kind}`, req, undefined, { onPartial: (d) => first.push(String(d.title)) });
  await sleep(5); // 让第一条先起飞
  const p2 = hub.run('detail', `P-${kind}`, req, undefined, { onPartial: (d) => second.push(String(d.title)) });
  const r1 = (await p1) as UnifiedDetail;
  const r2 = (await p2) as UnifiedDetail;

  assert.equal(calls(), 1, '并发同书应合并成一次引擎执行');
  assert.equal(r1.chapters?.length, 2);
  assert.equal(r2.chapters?.length, 2, '等待方必须拿到同一份结果');
  assert.deepEqual(first, ['A'], 'owner 应收到 info 帧');
  assert.deepEqual(second, ['A'], '等待方也必须收到 info 帧（否则详情头部一直空着）');
});

test('R122 ④：失败结果不缓存（第二次仍要真的重抓）', async () => {
  const kind = 'probe122fail';
  const { engine, calls } = makeDetailEngine(kind, async (n) => {
    if (n === 1) throw new Error('source down');
    return detailOf('C');
  });
  const hub = makeHub(kind, engine);
  const req = { action: 'detail' as const, id: '{"bookId":"1"}' };

  await assert.rejects(() => hub.run('detail', `P-${kind}`, req));
  const r2 = (await hub.run('detail', `P-${kind}`, req)) as UnifiedDetail;
  assert.equal(r2.title, 'C');
  assert.equal(calls(), 2, '失败被缓存住 ⇒ 一次抖动会把这本书钉 60s');
});

test('R122 ⑤：owner 被客户端断连带走 ⇒ 等待方自跑一次拿到结果', async () => {
  const kind = 'probe122abort';
  const { engine, calls } = makeDetailEngine(kind, async (n, ctx) => {
    if (n === 1) {
      // 模拟真实引擎：跟着 ctx.signal 中断（owner 的客户端断连）
      await new Promise((_, reject) => {
        const h = setTimeout(() => reject(new Error('should have been aborted')), 5_000);
        ctx.signal.addEventListener('abort', () => {
          clearTimeout(h);
          reject(new Error('aborted'));
        });
      });
    }
    return detailOf('D');
  });
  const hub = makeHub(kind, engine);
  const req = { action: 'detail' as const, id: '{"bookId":"1"}' };

  const ac = new AbortController();
  const pOwner = hub.run('detail', `P-${kind}`, req, undefined, { signal: ac.signal });
  await sleep(5);
  const pWaiter = hub.run('detail', `P-${kind}`, req); // 无 signal：不该被 owner 的中断连累
  await sleep(5);
  ac.abort();

  await assert.rejects(() => pOwner);
  const waited = (await pWaiter) as UnifiedDetail;
  assert.equal(waited.title, 'D', '等待方必须自己再跑一次，而不是把 owner 的中断当自己的结论');
  assert.equal(calls(), 2);
});

test('R122 ⑥：`noCache` 与 `extra.refreshToc` 都绕行（试跑要真跑 / 目录回写要最新地址）', async () => {
  const kind = 'probe122bypass';
  const { engine, calls } = makeDetailEngine(kind, async (n) => detailOf(`E${n}`));
  const hub = makeHub(kind, engine);
  const base = { action: 'detail' as const, id: '{"bookId":"1"}' };

  await hub.run('detail', `P-${kind}`, base); // 写缓存（calls=1）
  await hub.run('detail', `P-${kind}`, base, undefined, { noCache: true }); // 试跑：不吃缓存（calls=2）
  await hub.run('detail', `P-${kind}`, { ...base, extra: { refreshToc: true } }); // 目录回写：不吃也不写（calls=3）
  assert.equal(calls(), 3);
  // refreshToc 那次不该覆盖普通键的缓存
  const cached = (await hub.run('detail', `P-${kind}`, base)) as UnifiedDetail;
  assert.equal(cached.title, 'E1', 'refreshToc 不能污染普通缓存快照');
  assert.equal(calls(), 3);
});
