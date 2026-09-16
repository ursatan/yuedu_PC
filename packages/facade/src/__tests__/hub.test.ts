/**
 * EngineHub 自测：用内置 mock 引擎验证「导入 / 状态强制 / 聚合搜索」。
 * 不依赖任何具体引擎包，保证 facade 的引擎无关性。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EngineHub,
  SourceStore,
  noopSandbox,
  type HubOptions,
} from '../index';
import type {
  RuleEngine,
  EngineContext,
  UnifiedRequest,
  UnifiedListResult,
  EngineAction,
  UnifiedItem,
} from '@yuedu/core';

// ---- mock 引擎：认领 kind=echo，search 返回源 id 拼关键字 ----
function makeEchoEngine(): RuleEngine<unknown, unknown> {
  const itemsFor = (sourceId: string, kw: string): UnifiedItem[] => [
    { id: `${sourceId}::1`, kind: 'book', title: `${kw}-A`, layout: 'grid-card', payload: {} },
    { id: `${sourceId}::2`, kind: 'book', title: `${kw}-B`, layout: 'grid-card', payload: {} },
  ];
  return {
    kind: 'echo',
    version: '0.0.0',
    capabilities: ['search', 'home', 'category'],
    detect: (raw: unknown) => (raw as Record<string, unknown>)?.['__kind'] === 'echo',
    compile: (raw: unknown) => ({ ok: true, rule: raw, issues: [] }),
    async search(_rule: unknown, req: UnifiedRequest, _ctx: EngineContext): Promise<UnifiedListResult> {
      const sourceId = _ctx.sourceId;
      return {
        items: itemsFor(sourceId, req.keyword ?? ''),
        page: { page: req.page ?? 1, pageCount: 1, total: 2, hasMore: false },
      };
    },
    async home(_rule: unknown, req: UnifiedRequest, _ctx: EngineContext): Promise<UnifiedListResult> {
      return { items: itemsFor(_ctx.sourceId, 'home'), page: { page: req.page ?? 1, pageCount: 1, total: 2, hasMore: false } };
    },
  };
}

function makeHub(opts: HubOptions = {}): EngineHub {
  const hub = new EngineHub({ sandbox: noopSandbox, ...opts });
  hub.registerEngine(makeEchoEngine());
  return hub;
}

const RAW_A = { __kind: 'echo', name: '源A' };
const RAW_B = { __kind: 'echo', name: '源B' };

test('importSource: 自动 detect + compile + 入库', () => {
  const hub = makeHub();
  const a = hub.importSource(RAW_A, { id: 'A' });
  assert.equal(a.kind, 'echo');
  assert.equal(a.id, 'A');
  assert.equal(hub.listSources().length, 1);
  assert.equal(hub.listSources({ kind: 'echo' }).length, 1);
});

test('SourceState: 禁用总开关后 search 抛 SOURCE_DISABLED', async () => {
  const hub = makeHub();
  hub.importSource(RAW_A, { id: 'A' });
  hub.setSourceState('A', { enabled: false });
  await assert.rejects(() => hub.search('A', 'x'), (e: Error) => e.message.includes('SOURCE_DISABLED'));
});

test('SourceState: 仅禁用搜索但启用发现，search 失败 / home 成功', async () => {
  const hub = makeHub();
  hub.importSource(RAW_A, { id: 'A' });
  hub.setSourceState('A', { searchEnabled: false });
  await assert.rejects(() => hub.search('A', 'x'), (e: Error) => e.message.includes('SOURCE_DISABLED'));
  const h = await hub.home('A');
  assert.equal(h.items.length, 2);
});

test('run: 不支持的 action 抛 UNSUPPORTED_ACTION', async () => {
  const hub = makeHub();
  hub.importSource(RAW_A, { id: 'A' });
  await assert.rejects(() => hub.run('play' as EngineAction, 'A', { action: 'play' }), (e: Error) =>
    e.message.includes('UNSUPPORTED_ACTION'),
  );
});

test('aggregateSearch: 并发遍历已启用源，逐源产出 items', async () => {
  const hub = makeHub();
  hub.importSource(RAW_A, { id: 'A' });
  hub.importSource(RAW_B, { id: 'B' });
  const events: string[] = [];
  let itemCount = 0;
  for await (const ev of hub.aggregateSearch('狼', { concurrency: 2 })) {
    events.push(ev.type);
    if (ev.type === 'items') itemCount += ev.items.length;
  }
  // 两个源都 done + 各自 items；item 总数 2*2
  assert.equal(itemCount, 4);
  assert.ok(events.filter((t) => t === 'done').length >= 2);
});

test('aggregateSearch: 禁用搜索的源不参与聚合', async () => {
  const hub = makeHub();
  hub.importSource(RAW_A, { id: 'A' });
  hub.importSource(RAW_B, { id: 'B', state: { searchEnabled: false } });
  let itemCount = 0;
  for await (const ev of hub.aggregateSearch('狼', { concurrency: 2 })) {
    if (ev.type === 'items') itemCount += ev.items.length;
  }
  assert.equal(itemCount, 2); // 仅 A 贡献
});

test('SourceStore: 缺省 state 归一为全 true', () => {
  const store = new SourceStore();
  const s = store.add({ id: 'x', kind: 'echo', raw: {}, rule: {} });
  assert.equal(s.state.enabled, true);
  assert.equal(s.state.searchEnabled, true);
  assert.equal(s.state.exploreEnabled, true);
  store.setState('x', { exploreEnabled: false });
  assert.equal(store.get('x')!.state.exploreEnabled, false);
  assert.equal(store.get('x')!.state.searchEnabled, true);
});

// ---- M5：源编辑 / 删除 / 批量校验 ----

test('replaceSource: 替换 raw 重新编译，id 与 state 保持', () => {
  const hub = makeHub();
  hub.importSource(RAW_A, { id: 'A' });
  hub.setSourceState('A', { searchEnabled: false });

  const r = hub.replaceSource('A', { __kind: 'echo', name: '源A改' });
  assert.equal(r.id, 'A');
  assert.equal(r.kind, 'echo');
  assert.equal(r.name, '源A改');
  // 开关保留
  assert.equal(hub.listSources()[0]!.state.searchEnabled, false);
  // raw 已替换
  assert.equal((hub.sources.get('A')!.raw as Record<string, unknown>)['name'], '源A改');
});

test('replaceSource: 不存在的 id 抛 SOURCE_NOT_FOUND', () => {
  const hub = makeHub();
  assert.throws(() => hub.replaceSource('nope', RAW_A), /SOURCE_NOT_FOUND/);
});

test('removeSource: 删除后列表减少、get 返回 undefined', () => {
  const hub = makeHub();
  hub.importSource(RAW_A, { id: 'A' });
  hub.importSource(RAW_B, { id: 'B' });
  assert.equal(hub.removeSource('A'), true);
  assert.equal(hub.removeSource('A'), false); // 幂等
  assert.equal(hub.sources.get('A'), undefined);
  assert.equal(hub.listSources().length, 1);
});

test('validateAll: 引擎未实现 validate 时视为通过', () => {
  const hub = makeHub(); // echo 引擎没有 validate
  hub.importSource(RAW_A, { id: 'A' });
  hub.importSource(RAW_B, { id: 'B', state: { enabled: false } });
  const r = hub.validateAll();
  assert.equal(r.total, 2);
  assert.equal(r.okCount, 2);
  assert.equal(r.failedCount, 0);
});

test('validateAll: 带 validate 的引擎按 issue.level 判定', () => {
  const hub = makeHub();
  // 给 echo 引擎补 validate：raw.name 为空时给 error
  const engine = hub.registry.get('echo')!;
  (engine as { validate?: unknown }).validate = (rule: unknown) =>
    (rule as Record<string, unknown>)['name'] ? [] : [{ level: 'error', path: 'name', message: '名称必填' }];
  hub.importSource(RAW_A, { id: 'A' }); // 有 name → ok
  hub.importSource({ __kind: 'echo' }, { id: 'C' }); // 无 name → error
  const r = hub.validateAll();
  assert.equal(r.total, 2);
  assert.equal(r.okCount, 1);
  assert.equal(r.failedCount, 1);
const failed = r.results.find((x) => x.id === 'C')!;
assert.equal(failed.ok, false);
});

// ---- 源校验（复刻 Legado CheckSourceService）----

function makeChainEngine(): RuleEngine<unknown, unknown> {
  return {
    kind: 'echo',
    version: '0.0.0',
    capabilities: ['search', 'detail', 'content'],
    detect: (raw: unknown) => (raw as Record<string, unknown>)?.['__kind'] === 'echo',
    compile: (raw: unknown) => ({ ok: true, rule: raw, issues: [] }),
    async search(_rule: unknown, req: UnifiedRequest, _ctx: EngineContext): Promise<UnifiedListResult> {
      const empty = (req.keyword ?? '') === '空源';
      return {
        items: empty ? [] : [{ id: '0', kind: 'book', title: '书A', layout: 'grid-card', payload: { bookUrl: '/book/a' } }],
        page: { page: 1, pageCount: 1, total: 1, hasMore: false },
      };
    },
    async detail(_rule: unknown, _req: UnifiedRequest, _ctx: EngineContext) {
      return {
        title: '书A', author: '作者', intro: '', cover: undefined, tocUrl: '/book/a',
        chapters: [{ title: '第1章', payload: { chapterUrl: '/book/a/1' } }],
      } as never;
    },
    async content(_rule: unknown, req: UnifiedRequest, _ctx: EngineContext) {
      const empty = String(req.id).includes('empty');
      return { paragraphs: empty ? [] : ['第一段', '第二段'], nextContentUrl: undefined } as never;
    },
  };
}

test('verifySource: 全链通过（搜索→详情→目录→正文）', async () => {
  const hub = new EngineHub({ sandbox: noopSandbox });
  hub.registerEngine(makeChainEngine());
  hub.importSource({ __kind: 'echo', name: '源A', searchUrl: '/s/{{key}}' }, { id: 'A' });
  const r = await hub.verifySource('A', { keyword: '测试' });
  assert.equal(r.ok, true);
  assert.equal(r.message, '校验成功');
  assert.equal(r.stages.search?.ok, true);
  assert.equal(r.stages.info?.ok, true);
  assert.equal(r.stages.toc?.ok, true);
  assert.equal(r.stages.content?.ok, true);
  assert.ok(r.respondTime >= 0);
});

test('verifySource: 搜索 0 条 → 搜索失效，后续阶段不跑', async () => {
  const hub = new EngineHub({ sandbox: noopSandbox });
  hub.registerEngine(makeChainEngine());
  hub.importSource({ __kind: 'echo', name: '源A', searchUrl: '/s/{{key}}' }, { id: 'A' });
  const r = await hub.verifySource('A', { keyword: '空源' });
  assert.equal(r.ok, false);
  assert.match(r.message, /搜索失效/);
  assert.equal(r.stages.info, undefined); // 详情未执行
});

test('verifySource: 正文为空 → 正文失效但目录通过', async () => {
  const hub = new EngineHub({ sandbox: noopSandbox });
  hub.registerEngine(makeChainEngine());
  hub.importSource({ __kind: 'echo', name: '源A', searchUrl: '/s/{{key}}' }, { id: 'A' });
  // 通过 content 的 id 注入空正文：detail 返回的 chapterUrl 含 'empty'
  const engine = hub.registry.get('echo')!;
  const origDetail = engine.detail?.bind(engine);
  (engine as { detail?: unknown }).detail = async (_rule: unknown, req: UnifiedRequest, ctx: EngineContext) => {
    const d = await origDetail?.(_rule, req, ctx);
    return { ...d, chapters: [{ title: '第1章', payload: { chapterUrl: '/book/a/empty' } }] } as never;
  };
  const r = await hub.verifySource('A', { keyword: '测试' });
  assert.equal(r.ok, false);
  assert.equal(r.stages.toc?.ok, true);
  assert.equal(r.stages.content?.ok, false);
  assert.match(r.message, /正文失效/);
});

test('verifySources: 批量并发，单源失败不影响其它', async () => {
  const hub = new EngineHub({ sandbox: noopSandbox });
  hub.registerEngine(makeChainEngine());
  hub.importSource({ __kind: 'echo', name: '源A', searchUrl: '/s/{{key}}' }, { id: 'A' });
  const r = await hub.verifySources(['A', '不存在的源'], { keyword: '测试', concurrency: 2 });
  assert.equal(r.length, 2);
  const byId = new Map(r.map((x) => [x.id, x.outcome]));
  assert.equal(byId.get('A')!.ok, true);
  assert.equal(byId.get('不存在的源')!.ok, false);
});

// ---------------------------------------------------------------------------
// 上下文存储必须跨请求存活（源变量 / 发现页 infoMap）——曾经每请求 new 一个内存 store
// ---------------------------------------------------------------------------

/** 会读写「源变量」的 mock 引擎：home 先读后写，用 storage + variables 模拟真实引擎行为 */
function makeVarEngine(): RuleEngine<unknown, unknown> {
  return {
    kind: 'varprobe',
    version: '0.0.0',
    capabilities: ['home', 'category', 'search'],
    detect: (raw: unknown) => (raw as Record<string, unknown>)?.['__kind'] === 'varprobe',
    compile: (raw: unknown) => ({ ok: true, rule: raw, issues: [] }),
    async home(_rule: unknown, _req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
      // 模拟引擎的 primeSourceVariable / persistSourceVariable
      const saved = (await ctx.storage.get(`source-var:${ctx.sourceId}`)) ?? '{}';
      ctx.variables.set('sourceVariable', saved);
      const n = Number((JSON.parse(saved) as Record<string, string>)['hits'] ?? '0') + 1;
      ctx.variables.set('sourceVariable', JSON.stringify({ hits: String(n) }));
      await ctx.storage.set(`source-var:${ctx.sourceId}`, String(ctx.variables.get('sourceVariable')));
      return {
        items: [{ id: 'x', kind: 'book', title: `hits=${n}`, layout: 'grid-card', payload: {} }],
        page: { page: 1, pageCount: 1, total: 1, hasMore: false },
      };
    },
    async search(_rule: unknown, _req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
      const saved = (await ctx.storage.get(`source-var:${ctx.sourceId}`)) ?? '(empty)';
      return {
        items: [{ id: 'x', kind: 'book', title: `read:${saved}`, layout: 'grid-card', payload: {} }],
        page: { page: 1, pageCount: 1, total: 1, hasMore: false },
      };
    },
  };
}

function makeVarHub(opts: HubOptions = {}): EngineHub {
  const hub = new EngineHub({ sandbox: noopSandbox, ...opts });
  hub.registerEngine(makeVarEngine());
  const { id } = hub.importSource({ __kind: 'varprobe', name: '变量源' });
  return Object.assign(hub, { __id: id }) as EngineHub & { __id: string };
}

test('storage 跨请求存活：源变量写入后下次请求可读到（七猫分组场景）', async () => {
  const hub = makeVarHub();
  const id = (hub as unknown as { __id: string }).__id;
  const first = (await hub.run('home', id, { action: 'home' })) as UnifiedListResult;
  assert.equal(first.items[0]?.title, 'hits=1');
  const second = (await hub.run('home', id, { action: 'home' })) as UnifiedListResult;
  assert.equal(second.items[0]?.title, 'hits=2', '第二次请求读到上次写入的源变量');
  const third = (await hub.run('search', id, { action: 'search' })) as UnifiedListResult;
  assert.equal(third.items[0]?.title, 'read:{"hits":"2"}', '无关 action 也能读到持久值');
});

test('storage 按源隔离：不同源互不影响', async () => {
  const hub = makeVarHub();
  const idA = (hub as unknown as { __id: string }).__id;
  const { id: idB } = hub.importSource({ __kind: 'varprobe', name: '变量源2', bookSourceUrl: 'https://b.test' });
  await hub.run('home', idA, { action: 'home' });
  await hub.run('home', idA, { action: 'home' });
  const b1 = (await hub.run('home', idB, { action: 'home' })) as UnifiedListResult;
  assert.equal(b1.items[0]?.title, 'hits=1', 'B 源有自己的计数，不受 A 源影响');
});

test('sourceVariable 写回：引擎在 variables 里改的源变量会同步回 hub', async () => {
  const hub = makeVarHub();
  const id = (hub as unknown as { __id: string }).__id;
  await hub.run('home', id, { action: 'home' });
  await hub.run('home', id, { action: 'home' });
  assert.equal(hub.getSourceVariable(id), '{"hits":"2"}', 'hub.getSourceVariable 与引擎写入一致');
});
