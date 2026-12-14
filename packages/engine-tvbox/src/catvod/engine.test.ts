/**
 * `#891` C4：catvod 在引擎层的接线
 *
 * 这里用真实 `TvBoxEngine` + 假 sandbox（Node `Function` 里跑生成的脚本），
 * 验证的是「编译 → 模块加载 → 动作映射 → 统一结果」这条链，不碰网络。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { EngineContext, JsSandboxPool } from '@yuedu/core';

import { TvBoxEngine } from '../engine';

function fakeCtx(): EngineContext {
  const java = {
    ajax(url: string) {
      const s = new String(`<html data-url="${url}">ok</html>`);
      return Object.assign(s, {
        body: () => String(s),
        code: () => 200,
        raw: () => ({ headersObj: () => ({}) }),
      });
    },
    post() {
      const s = new String('{}');
      return Object.assign(s, {
        body: () => String(s),
        code: () => 200,
        raw: () => ({ headersObj: () => ({}) }),
      });
    },
  };
  const sandbox: JsSandboxPool = {
    async eval<T>(opts: { code: string }): Promise<T> {
      const fn = new Function('java', `return (${opts.code})`) as (j: unknown) => Promise<T>;
      return fn(java);
    },
  };
  return {
    reqId: 'r1',
    sourceId: 's1',
    signal: new AbortController().signal,
    http: { request: async () => ({ status: 200, headers: {}, body: '{}', url: '' }) },
    sandbox,
    trace: { add() {} } as unknown as EngineContext['trace'],
    variables: { get: () => undefined, set: () => undefined } as unknown as EngineContext['variables'],
    storage: { get: () => undefined, set: () => undefined, delete: () => undefined } as unknown as EngineContext['storage'],
  };
}

const ENTRY = `
  import { helper } from './lib/cat.js';
  var base = 0;
  var spider = {
    init: function(cfg){ base = cfg.skey === 'k' ? 10 : 0; },
    home: function(){ return JSON.stringify({ class: [{ type_id: '1', type_name: '电影' }] }); },
    homeVod: function(){ return JSON.stringify({ list: [{ vod_id: 'v1', vod_name: helper('片'), vod_pic: 'p1.jpg' }] }); },
    category: function(tid, pg, filter, extend){ return JSON.stringify({ page: pg, pagecount: 9, total: 90, list: [{ vod_id: tid + '-' + pg + '-' + (extend.year || ''), vod_name: 'x' }] }); },
    // 央视 cntv/dxawi 的真实形态：detail 只回主键 + 播放串，片名/封面仅在列表项
    detail: function(id){ return JSON.stringify({ list: [{ vod_id: id, vod_play_from: '线1', vod_play_url: '第1集$https://v/1.m3u8' }] }); },
    search: function(wd, quick, pg){ return JSON.stringify({ list: [{ vod_id: wd + '-' + pg, vod_name: wd }] }); },
    play: function(flag, url){ return JSON.stringify({ parse: 0, url: url + '?from=' + flag }); },
  };
  export function __jsEvalReturn(){ return spider; }
`;

const DEP = `
  export function helper(s){ return s + '!'; }
`;

function setup() {
  const engine = new TvBoxEngine({
    catvodModuleLoader: ({ spec }) => (spec.endsWith('lib/cat.js') ? { text: DEP } : undefined),
  });
  const compiled = engine.compile({
    key: 'k',
    name: 'cat甲',
    type: 3,
    api: 'localjs://abc/main.js',
    _ruleText: ENTRY,
  });
  assert.equal(compiled.ok, true);
  return { engine, rule: compiled.rule!, ctx: fakeCtx() };
}

test('catvod home：分类转筛选条 + homeVod 列表合并', async () => {
  const { engine, rule, ctx } = setup();
  const res = await engine.home(rule, { action: 'home' }, ctx);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0]?.title, '片!');
  assert.equal(res.filters?.[0]?.key, 'tid');
  assert.equal(res.filters?.[0]?.options[0]?.value, '1');
});

test('catvod category：tid/page/extend 透传，分页信息保留', async () => {
  const { engine, rule, ctx } = setup();
  const res = await engine.category(rule, { action: 'category', page: 2, filters: { tid: '9', year: '2024' } }, ctx);
  assert.equal(res.items[0]?.id, '9-2-2024');
  assert.equal(res.page.page, 2);
  assert.equal(res.page.pageCount, 9);
});

test('catvod search / detail / play 都能走通', async () => {
  const { engine, rule, ctx } = setup();
  const s = await engine.search(rule, { action: 'search', keyword: '你好', page: 1 }, ctx);
  assert.equal(s.items[0]?.id, '你好-1');

  const d = await engine.detail(rule, { action: 'detail', id: JSON.stringify({ id: 'v9' }) }, ctx);
  assert.equal(d.id, 'v9');
  assert.equal(d.chapters?.length, 1);
  assert.equal((d.chapters?.[0]?.payload as { url?: string } | undefined)?.url, 'https://v/1.m3u8');

  const p = await engine.play(rule, { action: 'play', id: 'v9', extra: { flag: '线1', url: 'https://v/2.m3u8' } }, ctx);
  assert.equal(p.url, 'https://v/2.m3u8?from=线1');
  assert.equal(p.format, 'm3u8');
});

/**
 * `#915` 央视两个源（`cntv` / 远程 `dxawi` 同一份脚本）的真实断裂点：
 * 列表项有 `vod_name`/`vod_pic`，但 `detail(id)` 只回 `vod_id` + 播放串
 * ⇒ 详情页片名变成 32 位 hash、封面为空。必须用列表项补齐。
 */
test('★ 央视类源：detail 缺片名/封面时，用列表项补出「节目名 + 封面」', async () => {
  const { engine, rule, ctx } = setup();
  const home = await engine.home(rule, { action: 'home' }, ctx);
  const item = home.items[0]!;
  assert.equal(item.title, '片!');
  assert.equal(item.cover, 'p1.jpg');

  const d = await engine.detail(rule, { action: 'detail', id: JSON.stringify(item.payload) }, ctx);
  assert.equal(d.title, '片!', '不能用 vod_id/hash 当标题');
  assert.equal(d.cover, 'p1.jpg', '详情封面不能丢');
  assert.equal(d.chapters?.length, 1);
});

test('catvod 缺依赖模块：给明确 hint，不静默空列表', async () => {
  const engine = new TvBoxEngine(); // 无 loader
  const compiled = engine.compile({
    key: 'k', name: 'cat甲', type: 3, api: 'localjs://abc/main.js', _ruleText: ENTRY,
  });
  const res = await engine.home(compiled.rule!, { action: 'home' }, fakeCtx());
  assert.match(res.hint ?? '', /缺少模块/);
});

test('catvod 蜘蛛抛错：hint 带原始原因', async () => {
  const engine = new TvBoxEngine();
  const compiled = engine.compile({
    key: 'k', name: '坏源', type: 3, api: 'localjs://abc/bad.js',
    _ruleText: `export function __jsEvalReturn(){ return { homeVod: function(){ throw new Error('站点 418'); } }; }`,
  });
  const res = await engine.home(compiled.rule!, { action: 'home' }, fakeCtx());
  assert.match(res.hint ?? '', /站点 418/);
});
