/**
 * `#891` E：Python 站点的引擎级路由用例（不碰真进程，只锁 prepare/call 契约）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { EngineContext, UnifiedRequest } from '@yuedu/core';
import { TvBoxEngine, type PyRuntime } from './engine';

function fakePy(replies: Record<string, unknown>): PyRuntime & { calls: Array<{ method: string; args: unknown[] }> } {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  return {
    calls,
    async prepare(site) {
      assert.match(String(site.api), /localpy:\/\//);
      return { scriptPath: '/tmp/demo.py', className: 'Spider' };
    },
    async call(_prepared, method, args) {
      calls.push({ method, args });
      const r = replies[method];
      if (typeof r === 'string') return r;
      return JSON.stringify(r ?? {});
    },
  };
}

const ctx = {
  sourceId: 's1',
  signal: new AbortController().signal,
  http: { request: async () => ({ status: 200, headers: {}, body: '' }) },
} as unknown as EngineContext;

function req(extra: Partial<UnifiedRequest> = {}): UnifiedRequest {
  return { id: '', kind: 'video', page: 1, ...extra } as UnifiedRequest;
}

const SITE = { key: 'py', name: 'Python 源', type: 3, api: 'localpy://0123456789abcdef/demo.py' };

function ruleOf(engine: TvBoxEngine, site: Record<string, unknown>) {
  const c = engine.compile(site);
  if (!c.ok || !c.rule) throw new Error('compile failed');
  return c.rule;
}

test('py home：分类转筛选条 + 列表映射；ext 透传给运行时', async () => {
  const rt = fakePy({
    homeContent: {
      class: [{ type_id: '1', type_name: '电影' }],
      list: [{ vod_id: 'v1', vod_name: '片名', vod_pic: 'https://x/p.jpg' }],
    },
  });
  const engine = new TvBoxEngine({ pyRuntime: rt });
  const rule = ruleOf(engine, { ...SITE, ext: { site: 'x' } });

  const r = await engine.home(rule, req(), ctx);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0]?.title, '片名');
  assert.equal(r.filters?.[0]?.key, 'tid');
  assert.equal(r.filters?.[0]?.options[0]?.value, '1');
  assert.equal(rt.calls[0]?.method, 'homeContent');
});

test('py category：4 参（tid/pg/filter/extend）', async () => {
  const rt = fakePy({
    categoryContent: { page: '2', pagecount: 5, list: [{ vod_id: 'c2', vod_name: 'C2' }] },
  });
  const engine = new TvBoxEngine({ pyRuntime: rt });
  const rule = ruleOf(engine, SITE);

  const r = await engine.category(rule, req({ page: 2, filters: { tid: '1', year: '2024' } }), ctx);
  assert.equal(r.items[0]?.title, 'C2');
  assert.equal(r.page.page, 2);
  assert.deepEqual(rt.calls[0]?.args, ['1', '2', true, { year: '2024' }]);
});

test('py detail/play：catvod 契约解析（多集 + 直链）', async () => {
  const rt = fakePy({
    detailContent: {
      list: [{
        vod_name: '片名', vod_play_from: '线路A',
        vod_play_url: '第1集$https://x/a.m3u8#第2集$https://x/b.m3u8',
      }],
    },
    playerContent: { parse: 0, url: 'https://x/a.m3u8', header: { Referer: 'https://x/' } },
  });
  const engine = new TvBoxEngine({ pyRuntime: rt });
  const rule = ruleOf(engine, SITE);

  const d = await engine.detail(rule, req({ id: 'v1' }), ctx);
  assert.equal(d.title, '片名');
  assert.equal(d.chapters?.length, 2);
  assert.deepEqual(d.chapters?.[0]?.payload, { flag: '线路A', url: 'https://x/a.m3u8' });

  const p = await engine.play(rule, req({
    id: 'https://x/a.m3u8', extra: { flag: '线路A', url: 'https://x/a.m3u8' },
  }), ctx);
  assert.equal(p.url, 'https://x/a.m3u8');
  assert.equal(p.format, 'm3u8');
  assert.equal(rt.calls.at(-1)?.method, 'playerContent');
});

test('py search：关键词与分页透传', async () => {
  const rt = fakePy({ searchContent: { list: [{ vod_id: 's1', vod_name: '关键词' }], page: '2' } });
  const engine = new TvBoxEngine({ pyRuntime: rt });
  const rule = ruleOf(engine, SITE);

  const r = await engine.search(rule, req({ keyword: '关键词', page: 2 }), ctx);
  assert.equal(r.items[0]?.title, '关键词');
  assert.deepEqual(rt.calls[0]?.args, ['关键词', false, '2']);
});

test('未注入 pyRuntime：如实报「需要 CPython 侧车」，不假装空成功', async () => {
  const engine = new TvBoxEngine();
  const rule = ruleOf(engine, SITE);
  const r = await engine.home(rule, req(), ctx);
  assert.match(r.hint ?? '', /CPython 侧车/);
});
