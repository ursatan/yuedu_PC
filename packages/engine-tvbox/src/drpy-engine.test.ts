/**
 * TVBox 引擎 drpy 取数用例（`#891` C1）。
 *
 * 这里验证的是「端到端闭环」：一条带 `_ruleText` 的本地 JS 源，
 * 经 compile → home/category → 用注入的 http 取页 → 返回 UnifiedItem 列表。
 * 关注两个诚实边界：没有规则原文时给明确 hint；取页失败时不静默空列表。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { EngineContext, UnifiedRequest } from '@yuedu/core';
import { TvBoxEngine, classNameOf, type JarRuntime } from './engine';
import { parseCatvodDetail } from './jar/detail';

const RULE_TEXT = `
muban.测试.二级.tabs = '.list li';
muban.测试.二级.desc = '.t&&Text;;;.p&&Text;.i&&Text';
var rule = {
  title:'测试规则',
  模板:'测试',
  host:'https://x.test',
  url:'/list/{fyclass}/{fypage}.html',
  searchUrl:'/search/**----------fypage---.html',
  class_parse:'ul.nav li;a&&Text;a&&href'
};
`;

const LIST_HTML = `<html><body>
<ul class="list">
  <li><span class="t">电影甲</span><span class="p">https://img/a.jpg</span><span class="i">/v/1.html</span></li>
  <li><span class="t">电影乙</span><span class="p">https://img/b.jpg</span><span class="i">/v/2.html</span></li>
</ul></body></html>`;

function makeCtx(html: string, calls: string[] = []): EngineContext {
  return {
    reqId: 'test',
    sourceId: 'localjs:test',
    signal: new AbortController().signal,
    http: {
      request: async (url: string) => {
        calls.push(url);
        return { ok: true, status: 200, body: html, headers: {} };
      },
    },
    trace: { push: () => undefined } as unknown as EngineContext['trace'],
    variables: { get: () => undefined, set: () => undefined } as unknown as EngineContext['variables'],
    storage: { get: () => undefined, set: () => undefined } as unknown as EngineContext['storage'],
  } as unknown as EngineContext;
}

const HOME_REQ: UnifiedRequest = { action: 'home', page: 1 };

test('capabilities：C3 声明 home/category/search/play，没跑通的 detail/content 不声明', () => {
  const e = new TvBoxEngine();
  assert.deepEqual(e.capabilities.sort(), ['category', 'detail', 'home', 'play', 'search']);
  const view = e as unknown as Record<string, unknown>;
  for (const m of ['content'] as const) {
    assert.equal(view[m], undefined, `不应实现 ${m}`);
  }
});

test('本地 drpy 源：home 端到端取到 2 条列表', async () => {
  const e = new TvBoxEngine();
  const compiled = e.compile({
    key: 'k', name: '本地规则', type: 3, api: 'localjs://abc/rule.js', ext: 'localjs://abc/rule.js',
    _ruleText: RULE_TEXT,
  });
  assert.equal(compiled.ok, true, JSON.stringify(compiled.issues));
  assert.ok(compiled.rule);

  const calls: string[] = [];
  const res = await e.home(compiled.rule, HOME_REQ, makeCtx(LIST_HTML, calls));
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0]?.title, '电影甲');
  assert.equal(res.items[0]?.cover, 'https://img/a.jpg');
  assert.equal(res.items[0]?.kind, 'video');
  assert.equal(res.items[0]?.layout, 'grid-card');
  assert.deepEqual(calls, ['https://x.test/list//1.html'], '相对 url 要按 host 补全，占位要展开');
});

test('category：tid 与页码进入 url 模板', async () => {
  const e = new TvBoxEngine();
  const compiled = e.compile({
    key: 'k', type: 3, api: 'localjs://abc/rule.js', ext: 'localjs://abc/rule.js', _ruleText: RULE_TEXT,
  });
  assert.ok(compiled.rule);
  const calls: string[] = [];
  const req: UnifiedRequest = { action: 'category', page: 3, extra: { tid: '动作' } };
  const res = await e.category(compiled.rule, req, makeCtx(LIST_HTML, calls));
  assert.equal(res.items.length, 2);
  assert.deepEqual(calls, ['https://x.test/list/动作/3.html']);
});

test('没有 _ruleText：给明确 hint，不静默返回空列表', async () => {
  const e = new TvBoxEngine();
  const compiled = e.compile({ key: 'k', type: 3, api: 'https://x/a.js', ext: './js/a.js' });
  assert.ok(compiled.rule);
  const res = await e.home(compiled.rule, HOME_REQ, makeCtx(LIST_HTML));
  assert.equal(res.items.length, 0);
  assert.match(res.hint ?? '', /_ruleText/);
});

test('取页失败：hint 带原因，不是白屏', async () => {
  const e = new TvBoxEngine();
  const compiled = e.compile({
    key: 'k', type: 3, api: 'localjs://abc/rule.js', ext: 'localjs://abc/rule.js', _ruleText: RULE_TEXT,
  });
  assert.ok(compiled.rule);
  const ctx = {
    ...makeCtx(''),
    http: { request: async () => { throw new Error('连接被拒'); } },
  } as unknown as EngineContext;
  const res = await e.home(compiled.rule, HOME_REQ, ctx);
  assert.equal(res.items.length, 0);
  assert.match(res.hint ?? '', /连接被拒/);
});

test('jar 源：明确说缺 JVM 侧车（不能让用户以为源坏了）', async () => {
  const e = new TvBoxEngine();
  const compiled = e.compile({ key: 'k', type: 3, api: 'csp_Demo' });
  assert.ok(compiled.rule);
  const res = await e.home(compiled.rule, HOME_REQ, makeCtx(LIST_HTML));
  assert.equal(res.items.length, 0);
  assert.match(res.hint ?? '', /JVM 侧车/);
});

test('规则原文会被 compile 保留（不丢字段）', () => {
  const e = new TvBoxEngine();
  const compiled = e.compile({ key: 'k', type: 3, api: 'localjs://h/a.js', _ruleText: RULE_TEXT });
  assert.equal(compiled.rule?.ruleText, RULE_TEXT);
});


test('search：** 占位替换为关键词（encodeURIComponent），结果取到列表', async () => {
  const e = new TvBoxEngine();
  const compiled = e.compile({
    key: 'k', type: 3, api: 'localjs://abc/rule.js', ext: 'localjs://abc/rule.js', _ruleText: RULE_TEXT,
  });
  assert.ok(compiled.rule);
  const calls: string[] = [];
  const res = await e.search(compiled.rule, { action: 'search', keyword: '电 影', page: 2 }, makeCtx(LIST_HTML, calls));
  assert.equal(res.items.length, 2);
  assert.deepEqual(calls, ['https://x.test/search/%E7%94%B5%20%E5%BD%B1----------2---.html']);
});

test('search：规则没有 searchUrl 时给明确 hint', async () => {
  const e = new TvBoxEngine();
  const compiled = e.compile({ key: 'k', type: 3, api: 'https://x/a.js', ext: './js/a.js', _ruleText: 'var rule={title:"x",url:"/"};' });
  assert.ok(compiled.rule);
  const res = await e.search(compiled.rule, { action: 'search', keyword: 'x' }, makeCtx(LIST_HTML));
  assert.equal(res.items.length, 0);
  assert.match(res.hint ?? '', /searchUrl/);
});

test('play：lazy 脚本把播放页变成 m3u8 直链（注入同步 request）', async () => {
  const lazyRule = `
muban.T.二级.tabs = '.list li';
muban.T.二级.desc = '.t&&Text;.i&&Text';
var rule = {
  title:'播放测试', 模板:'T', host:'https://x.test',
  url:'/v/{fyid}.html',
  lazy:'js:var m=request(input).match(/PLAY=(.*)/); input=m?m[1]:"";'
};
`;
  const e = new TvBoxEngine({ lazyRequest: () => 'PLAY=https://cdn/a.m3u8' });
  const compiled = e.compile({
    key: 'k', type: 3, api: 'localjs://abc/rule.js', ext: 'localjs://abc/rule.js', _ruleText: lazyRule,
  });
  assert.ok(compiled.rule);
  const play = await e.play(compiled.rule, { action: 'play', id: '/v/1.html' }, makeCtx(''));
  assert.equal(play.url, 'https://cdn/a.m3u8');
  assert.equal(play.format, 'm3u8');
});

test('play：jx>0 需要外部解析 → 明确拒绝（合规：不内置 parse 接口）', async () => {
  const lazyRule = `
var rule = { title:'x', host:'https://x.test',
  lazy:'js:input={jx:1,url:"https://jx/?url=x",parse:1};' };
`;
  const e = new TvBoxEngine({ lazyRequest: () => '' });
  const compiled = e.compile({ key: 'k', type: 3, api: 'localjs://h/a.js', _ruleText: lazyRule });
  assert.ok(compiled.rule);
  await assert.rejects(
    e.play(compiled.rule, { action: 'play', id: '/v/1' }, makeCtx('')),
    (e: unknown) => String((e as { detail?: { input?: unknown } }).detail?.input ?? '').includes('外部解析接口'),
  );
});

test('play：没有 lazy 脚本时明确报错，不静默返回空 url', async () => {
  const e = new TvBoxEngine({ lazyRequest: () => '' });
  const compiled = e.compile({ key: 'k', type: 3, api: 'localjs://h/a.js', _ruleText: 'var rule={title:"x"};' });
  assert.ok(compiled.rule);
  await assert.rejects(
    e.play(compiled.rule, { action: 'play', id: '/v/1' }, makeCtx('')),
    (e: unknown) => String((e as { detail?: { input?: unknown } }).detail?.input ?? '').includes('lazy'),
  );
});

/* ---------------- S6：jar 源取数（注入假 JarRuntime，不碰真进程） ---------------- */

function jarSource(api = 'csp_Demo', jar = 'https://cdn.test/spider.jar') {
  return { key: 'j', name: 'jar源', type: 3, api, jar } as Record<string, unknown>;
}

/** 假运行时：记录调用、按方法返回真实形状的 JSON */
function fakeRuntime(opts: {
  home?: string; category?: string; detail?: string; play?: string; search?: string; throwOnPrepare?: string;
}): JarRuntime & { calls: Array<{ method: string; args: unknown[]; className: string }> } {
  const calls: Array<{ method: string; args: unknown[]; className: string }> = [];
  const byMethod: Record<string, string | undefined> = {
    homeContent: opts.home, categoryContent: opts.category, detailContent: opts.detail,
    playerContent: opts.play, searchContent: opts.search,
  };
  return {
    calls,
    async prepare(site) {
      if (opts.throwOnPrepare) throw new Error(opts.throwOnPrepare);
      return { jarPath: '/tmp/classes.jar', className: classNameOf(site.api) };
    },
    async call(className, method, args) {
      calls.push({ className, method, args });
      return byMethod[method] ?? '{}';
    },
  };
}

test('classNameOf：csp_ 前缀补成 com.github.catvod.spider，全限定名原样', () => {
  assert.equal(classNameOf('csp_Demo'), 'com.github.catvod.spider.Demo');
  assert.equal(classNameOf('Demo'), 'com.github.catvod.spider.Demo');
  assert.equal(classNameOf('com.x.Y'), 'com.x.Y');
  assert.equal(classNameOf(''), '');
});

test('jar 首页：走 homeContent(true)，映射成统一条目', async () => {
  const rt = fakeRuntime({
    home: JSON.stringify({ list: [{ vod_id: '1', vod_name: '甲', vod_pic: 'https://i/a.jpg' }] }),
  });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.home(compiled.rule, HOME_REQ, makeCtx(''));
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0]?.title, '甲');
  assert.equal(rt.calls[0]?.method, 'homeContent');
  assert.deepEqual(rt.calls[0]?.args, [true]);
  assert.equal(rt.calls[0]?.className, 'com.github.catvod.spider.Demo');
});

test('jar 分类：走 4 参 categoryContent（tid, pg, filter, extend），带出分页信息', async () => {
  const rt = fakeRuntime({
    category: JSON.stringify({ page: 2, pagecount: 5, total: 150, list: [{ vod_id: 'x', vod_name: '乙' }] }),
  });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.category(compiled.rule, { action: 'category', page: 2, extra: { tid: '7' } }, makeCtx(''));
  assert.equal(res.items.length, 1);
  assert.deepEqual(rt.calls[0]?.args, ['7', '2', false, {}]);
  assert.equal(res.page.page, 2);
  assert.equal(res.page.pageCount, 5);
  assert.equal(res.page.hasMore, true);
});

test('jar 源没有运行时：明确提示「需 JVM 侧车」', async () => {
  const e = new TvBoxEngine();
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.home(compiled.rule, HOME_REQ, makeCtx(''));
  assert.equal(res.items.length, 0);
  assert.match(res.hint ?? '', /JVM 侧车/);
});

test('jar 源没有 jar 字段：明确提示，不去下载', async () => {
  const rt = fakeRuntime({});
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile({ key: 'j', name: 'n', type: 3, api: 'csp_Demo' });
  assert.ok(compiled.rule);
  const res = await e.home(compiled.rule, HOME_REQ, makeCtx(''));
  assert.equal(res.items.length, 0);
  assert.match(res.hint ?? '', /jar 字段/);
  assert.equal(rt.calls.length, 0);
});

test('jar 运行时抛错：把原因带给用户（不是 500、不是空列表装没事）', async () => {
  const rt = fakeRuntime({ throwOnPrepare: 'md5 不匹配（期望 a，实际 b）' });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.home(compiled.rule, HOME_REQ, makeCtx(''));
  assert.equal(res.items.length, 0);
  assert.match(res.hint ?? '', /md5 不匹配/);
});

test('spider 只给分类不给列表：分类转筛选条（前端 autoPickFirst 接手）', async () => {
  const rt = fakeRuntime({ home: JSON.stringify({ class: [{ type_id: '1', type_name: '电影' }], list: [] }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.home(compiled.rule, HOME_REQ, makeCtx(''));
  assert.equal(res.items.length, 0);
  assert.equal(res.filters?.[0]?.key, 'tid');
  assert.equal(res.filters?.[0]?.options[0]?.name, '电影');
});

test('jar 详情：detailContent([id]) → 展开成 chapters', async () => {
  const rt = fakeRuntime({
    detail: JSON.stringify({ list: [{ vod_id: 'x', vod_name: '甲', vod_pic: 'http://i/a.jpg',
      vod_content: '简介', vod_play_from: 'L1', vod_play_url: '第1集$http://cdn/1.m3u8#第2集$http://cdn/2.m3u8' }] }),
  });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const d = await e.detail(compiled.rule, { action: 'detail', id: 'x' }, makeCtx(''));
  assert.equal(d.title, '甲');
  assert.equal(d.summary, '简介');
  assert.equal(d.chapters?.length, 2);
  assert.equal(rt.calls[0]?.method, 'detailContent');
  assert.deepEqual(rt.calls[0]?.args, [['x']]);
});

test('jar 详情：非 jar 源给明确提示而不是空详情', async () => {
  const e = new TvBoxEngine();
  const compiled = e.compile({ key: 'c', name: 'cms', type: 1, api: 'https://a.test/api.php/provide/vod/' });
  assert.ok(compiled.rule);
  const d = await e.detail(compiled.rule, { action: 'detail', id: '1' }, makeCtx(''));
  assert.match(d.tocError ?? '', /不是 jar 运行时/);
});

test('jar 播放：playerContent(flag, url, []) → 直链', async () => {
  const rt = fakeRuntime({ play: JSON.stringify({ parse: 0, url: 'http://cdn/x.m3u8' }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const p = await e.play(compiled.rule, { action: 'play', id: 'ignored', extra: { flag: 'L1', url: 'http://cdn/page' } }, makeCtx(''));
  assert.equal(p.url, 'http://cdn/x.m3u8');
  assert.equal(p.format, 'm3u8');
  assert.equal(rt.calls[0]?.method, 'playerContent');
  assert.deepEqual(rt.calls[0]?.args, ['L1', 'http://cdn/page', []]);
});

test('jar 播放：parse>0 明确拒绝（合规：不内置外部解析接口）', async () => {
  const rt = fakeRuntime({ play: JSON.stringify({ parse: 1, playUrl: 'http://jx/?url=x' }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  await assert.rejects(
    e.play(compiled.rule, { action: 'play', id: 'u', extra: { url: 'http://cdn/page' } }, makeCtx('')),
    (err: unknown) => String((err as { detail?: { input?: unknown } }).detail?.input ?? '').includes('外部解析接口'),
  );
});

/* ---------------- 客户端 payload 契约（影院页融合） ---------------- */

test('★ detail 收到 JSON.stringify(payload) 也能取出 vod_id（客户端既有契约）', async () => {
  const rt = fakeRuntime({ detail: JSON.stringify({ list: [{ vod_id: 'v1', vod_name: '片名' }] }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  // VDetailOverlay 就是这么传的：`const id = JSON.stringify(s.payload ?? {})`
  const d = await e.detail(compiled.rule, { action: 'detail', id: '{"vodId":"v1"}' }, makeCtx(''));
  assert.equal(d.title, '片名', '取不到 vodId 会退回整串 JSON，详情就空了');
  assert.deepEqual(rt.calls[0]?.args, [['v1']]);
});

test('play 收到 JSON.stringify(chapter.payload) 也能取出 flag/url', async () => {
  const rt = fakeRuntime({ play: JSON.stringify({ parse: 0, url: 'http://cdn/1.mp4' }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const p = await e.play(
    compiled.rule,
    { action: 'play', id: '{"flag":"L1","url":"http://cdn/page"}' },
    makeCtx(''),
  );
  assert.equal(p.url, 'http://cdn/1.mp4');
  assert.deepEqual(rt.calls[0]?.args, ['L1', 'http://cdn/page', []]);
});

test('detail 的裸 id（非 JSON）照样能用', async () => {
  const rt = fakeRuntime({ detail: JSON.stringify({ list: [{ vod_id: 'x', vod_name: 'X' }] }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const d = await e.detail(compiled.rule, { action: 'detail', id: 'x' }, makeCtx(''));
  assert.equal(d.title, 'X');
});

/* ---------------- parse>0 与用户自备解析（#891） ---------------- */

test('★ parse>0 且用户配了解析接口 → 走用户的模板，不报错', async () => {
  const rt = fakeRuntime({ play: JSON.stringify({ parse: 1, url: 'https://cdn.test/v.m3u8' }) });
  const calls: string[] = [];
  const e = new TvBoxEngine({
    jarRuntime: rt,
    resolveParse: (t) => { calls.push(t); return `https://jx.test/?url=${encodeURIComponent(t)}`; },
  });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const p = await e.play(compiled.rule, { action: 'play', id: 'u', extra: { url: 'http://cdn/page' } }, makeCtx(''));
  assert.ok(p.url.startsWith('https://jx.test/?url='), `实际 ${p.url}`);
  assert.deepEqual(calls, ['https://cdn.test/v.m3u8'], '应把 spider 给的真实地址交给用户模板');
});

test('parse>0 且没配解析 → 报错里指向设置页（不是一句"不支持"）', async () => {
  const rt = fakeRuntime({ play: JSON.stringify({ parse: 1, url: 'https://cdn.test/v.m3u8' }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  await assert.rejects(
    e.play(compiled.rule, { action: 'play', id: 'u', extra: { url: 'http://cdn/page' } }, makeCtx('')),
    (err: unknown) => String((err as { detail?: { input?: unknown } }).detail?.input ?? '').includes('外部解析'),
  );
});

/* ---------------- TVBox 分类/筛选协议（#892，对齐上游 Spider ABI） ---------------- */

test('home 同时返回 class 与 list：分类转筛选条 + 内容照常（此前 class 被丢）', async () => {
  const rt = fakeRuntime({
    home: JSON.stringify({
      class: [{ type_id: '1', type_name: '电影' }, { type_id: '2', type_name: '剧集' }],
      list: [{ vod_id: 'v1', vod_name: '片子' }],
    }),
  });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.home(compiled.rule, HOME_REQ, makeCtx(''));
  assert.equal(res.items.length, 1, '内容卡片照常');
  assert.equal(res.filters?.length, 1);
  assert.equal(res.filters?.[0]?.key, 'tid');
  assert.equal(res.filters?.[0]?.options.length, 2);
  assert.equal(res.filters?.[0]?.options[0]?.name, '电影');
});

test('home 返回 spider 二级筛选（filters）→ 追加成筛选组', async () => {
  const rt = fakeRuntime({
    home: JSON.stringify({
      class: [{ type_id: '1', type_name: '电影' }],
      filters: { '1': [{ key: 'year', name: '年份', value: [{ n: '全部', v: '' }, { n: '2024', v: '2024' }] }] },
      list: [{ vod_id: 'v1', vod_name: '片子' }],
    }),
  });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.home(compiled.rule, HOME_REQ, makeCtx(''));
  assert.equal(res.filters?.length, 2, '分类组 + 年份组');
  assert.equal(res.filters?.[1]?.key, 'year');
  assert.equal(res.filters?.[1]?.options[1]?.value, '2024');
});

test('★ category 走 4 参数（tid, pg, filter, extend），extend 含筛选值', async () => {
  const rt = fakeRuntime({ category: JSON.stringify({ list: [{ vod_id: 'x', vod_name: '乙' }] }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.category(
    compiled.rule,
    { action: 'category', page: 1, filters: { tid: '7', year: '2024' } },
    makeCtx(''),
  );
  assert.equal(res.items.length, 1);
  assert.equal(rt.calls[0]?.method, 'categoryContent');
  assert.deepEqual(rt.calls[0]?.args, ['7', '1', true, { year: '2024' }]);
});

test('category 无筛选值时 filter=false、extend 为空对象（签名仍是 4 参）', async () => {
  const rt = fakeRuntime({ category: JSON.stringify({ list: [] }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  await e.category(compiled.rule, { action: 'category', page: 1, filters: { tid: '3' } }, makeCtx(''));
  assert.deepEqual(rt.calls[0]?.args, ['3', '1', false, {}]);
});

test('list 为空但 filters 有分类：影院页 autoPickFirst 可直接接手（不再发分类卡片）', async () => {
  const rt = fakeRuntime({
    home: JSON.stringify({ class: [{ type_id: '1', type_name: '电影' }], list: [] }),
  });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.home(compiled.rule, HOME_REQ, makeCtx(''));
  assert.equal(res.items.length, 0);
  assert.equal(res.filters?.[0]?.key, 'tid', '分类走筛选条，由前端自动选第一个并拉取');
});

/* ---------------- jar 搜索（#892 收尾：门控放行后引擎必须真的能搜） ---------------- */

test('jar 搜索：第 1 页走 2 参 searchContent(key, quick)', async () => {
  const rt = fakeRuntime({ search: JSON.stringify({ list: [{ vod_id: 's1', vod_name: '搜索结果' }] }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.search(compiled.rule, { action: 'search', keyword: '关键词', page: 1 }, makeCtx(''));
  assert.equal(res.items.length, 1);
  assert.equal(rt.calls[0]?.method, 'searchContent');
  assert.deepEqual(rt.calls[0]?.args, ['关键词', false]);
});

test('jar 搜索：翻页先试 3 参（pg），NoSuchMethod 回落 2 参', async () => {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const rt: JarRuntime & { calls: typeof calls } = {
    calls,
    async prepare(site) { return { jarPath: '/tmp/j', className: classNameOf(site.api) }; },
    async call(_className, method, args) {
      calls.push({ method, args });
      if (method === 'searchContent' && args.length === 3) throw new Error('NoSuchMethodException: searchContent');
      return JSON.stringify({ list: [{ vod_id: 's1', vod_name: 'R' }] });
    },
  };
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.search(compiled.rule, { action: 'search', keyword: 'kw', page: 2 }, makeCtx(''));
  assert.equal(res.items.length, 1);
  assert.equal(calls[0]?.args.length, 3, '先试 3 参');
  assert.equal(calls[1]?.args.length, 2, '回落 2 参');
});

test('jar 搜索：空关键词 / 缺 jar / 缺运行时都给明确 hint', async () => {
  const e = new TvBoxEngine({ jarRuntime: fakeRuntime({}) });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const r1 = await e.search(compiled.rule, { action: 'search', keyword: '', page: 1 }, makeCtx(''));
  assert.match(r1.hint ?? '', /关键词/);
  const noJar = new TvBoxEngine();
  const c2 = noJar.compile(jarSource());
  assert.ok(c2.rule);
  const r2 = await noJar.search(c2.rule, { action: 'search', keyword: 'x', page: 1 }, makeCtx(''));
  assert.match(r2.hint ?? '', /JVM 侧车/);
});

/* ---------------- #893b/#893c：msg 透传与分类级筛选 ---------------- */

test('detail 列表空但带 msg：msg 进 reason（网盘源提示直达用户）', () => {
  const d = parseCatvodDetail(JSON.stringify({
    list: [], msg: '该资源暂无可用网盘链接（需夸克/UC/百度）',
  }));
  assert.match(d.reason ?? '', /网盘链接/);
});

test('category 响应带该分类的筛选定义（不同分类筛选项不同）', async () => {
  const rt = fakeRuntime({
    category: JSON.stringify({
      list: [{ vod_id: 'v', vod_name: '片' }],
      filters: { '3': [{ key: 'year', name: '年份', value: [{ n: '2024', v: '2024' }] }] },
    }),
  });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const res = await e.category(compiled.rule, { action: 'category', page: 1, filters: { tid: '3' } }, makeCtx(''));
  assert.equal(res.filters?.[0]?.key, 'year', 'category 也要带当前分类的筛选条');
});

test('B 站 CDN 直链自动补 Referer（反盗链 403 的兜底）', async () => {
  const rt = fakeRuntime({ play: JSON.stringify({ parse: 0, url: 'https://upos-sz-mirrorcos.bilivideo.com/x/1.m4s' }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const p = await e.play(compiled.rule, { action: 'play', id: 'u', extra: { url: 'http://page' } }, makeCtx(''));
  assert.equal(p.headers?.['Referer'], 'https://www.bilibili.com');
});

test('spider 自带 Referer 时不覆盖', async () => {
  const rt = fakeRuntime({ play: JSON.stringify({ parse: 0, url: 'https://x.bilivideo.com/1.m4s', header: { Referer: 'https://www.bilibili.com/video/x' } }) });
  const e = new TvBoxEngine({ jarRuntime: rt });
  const compiled = e.compile(jarSource());
  assert.ok(compiled.rule);
  const p = await e.play(compiled.rule, { action: 'play', id: 'u', extra: { url: 'http://page' } }, makeCtx(''));
  assert.equal(p.headers?.['Referer'], 'https://www.bilibili.com/video/x');
});

/* ---------------- #891 C5：drpy detail / 直链播放 ---------------- */

const DRPY_DETAIL_RULE = `
var rule = {
  title:'测试详情', host:'https://x.test',
  detailUrl:'/detail/fyid.html',
  二级: {
    title:'h1&&Text', content:'.intro&&Text',
    tabs:'.tabs li', lists:'.play#id li'
  }
};
`;

const DRPY_DETAIL_HTML = `
  <h1>片名</h1><div class="intro">简介</div>
  <ul class="tabs"><li>线路A</li><li>线路B</li></ul>
  <ul class="play0"><li><a href="/p/1.html">第1集</a></li></ul>
  <ul class="play1"><li><a href="/q/1.html">第1集</a></li></ul>
`;

test('本地 drpy 源：detail 走真实取页 → 多线路 chapters', async () => {
  const e = new TvBoxEngine();
  const compiled = e.compile({
    key: 'k', name: '本地规则', type: 3, api: 'localjs://abc/rule.js', ext: 'localjs://abc/rule.js',
    _ruleText: DRPY_DETAIL_RULE,
  });
  assert.equal(compiled.ok, true, JSON.stringify(compiled.issues));
  assert.ok(compiled.rule);

  const calls: string[] = [];
  const d = await e.detail(compiled.rule, { action: 'detail', id: '123' }, makeCtx(DRPY_DETAIL_HTML, calls));
  assert.deepEqual(calls, ['https://x.test/detail/123.html'], 'detailUrl 的 fyid 要展开');
  assert.equal(d.title, '片名');
  assert.equal(d.summary, '简介');
  assert.equal(d.tocError, undefined);
  const chapters = d.chapters ?? [];
  assert.equal(chapters.filter((c) => c.isVolume).length, 2, '两条线路各一个卷标题');
  assert.equal(chapters.filter((c) => !c.isVolume).length, 2);
  assert.deepEqual(chapters[1]?.payload, { flag: '线路A', url: 'https://x.test/p/1.html' });
});

test('本地 drpy 源：没有 lazy 但地址是媒体直链时直接起播', async () => {
  const e = new TvBoxEngine();
  const compiled = e.compile({
    key: 'k', name: '本地规则', type: 3, api: 'localjs://abc/rule.js', ext: 'localjs://abc/rule.js',
    _ruleText: `var rule = { title:'直链', host:'https://x.test' };`,
  });
  assert.ok(compiled.rule);
  const p = await e.play(compiled.rule, { action: 'play', id: '/v/1.m3u8', extra: { url: '/v/1.m3u8' } }, makeCtx(''));
  assert.equal(p.url, 'https://x.test/v/1.m3u8');
  assert.equal(p.format, 'm3u8');
});
