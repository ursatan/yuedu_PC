/**
 * 第二批：RssParserByRule 规则引擎（离线测试，不依赖网络）
 *
 * 覆盖：
 *  - parseRssByRule：CSS 列表 / JSON 列表 / `-` 反转 / title 空丢弃 /
 *    link 相对 feedUrl 补全 / image 相对 sourceUrl 补全 / ruleNextPage（PAGE 与规则型）
 *  - buildFeedUrl：`<js>` 前缀先执行 → `::` 后段 → `{{page}}/{{key}}/{{java.*}}` 求值
 *  - 引擎集成：category 带 {{page}} 翻页、search 带 {{key}}、header 注入
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createTraceSink, createVariableStore, type EngineContext, type HttpClient, type HttpResponse } from '@yuedu/core';
import { RssEngine } from './engine';
import { makeRssEnv, buildFeedUrl } from './env';
import { parseRssByRule } from './parser/rss-rule';
import { compileRssSource } from './model/rss-source';
import type { RssSourceRaw } from './model/rss-source';

function makeCtx(http: HttpClient, variables = createVariableStore()): EngineContext {
  return {
    reqId: 't',
    sourceId: 'fake.test',
    signal: new AbortController().signal,
    http,
    sandbox: { async eval<T = unknown>() { return undefined as T; } },
    trace: createTraceSink(),
    variables,
    storage: { async get() { return null; }, async set() {}, async delete() {} },
    toastSink: [],
  } as unknown as EngineContext;
}

function makeHttp(pages: Record<string, string>, log: Array<{ url: string; headers: Record<string, string> }>): HttpClient {
  return {
    async request(url: string, opts?: { headers?: Record<string, string> }): Promise<HttpResponse> {
      log.push({ url, headers: opts?.headers ?? {} });
      const key = Object.keys(pages).find((k) => url.includes(k));
      return { status: 200, headers: {}, body: key ? pages[key]! : '', url };
    },
  };
}

const compile = (raw: Partial<RssSourceRaw>) => compileRssSource({ sourceUrl: 'https://api.test', sourceName: '测试源', ...raw } as RssSourceRaw);

const LIST_HTML = `
<div class="list">
  <li><a href="/a1" title="第一篇">第一篇</a><span class="date">2026-10-01</span><img src="img/1.jpg"></li>
  <li><a href="/a2" title="第二篇">第二篇</a><span class="date">2026-10-02</span></li>
  <li><a href="/a3" title=""></a></li>
</div>
<div class="next"><a href="/feed?page=2">下一页</a></div>`;

// ---------------------------------------------------------------------------
// parseRssByRule
// ---------------------------------------------------------------------------

test('parseRssByRule：CSS 列表 + title 空丢弃 + link 相对 feedUrl 补全 + image 相对 sourceUrl 补全', async () => {
  const rule = compile({
    ruleArticles: '.list li',
    ruleTitle: 'a@title',
    ruleLink: 'a@href',
    rulePubDate: '.date@text',
    ruleImage: 'img@src',
  });
  const ctx = makeCtx(makeHttp({}, []));
  const env = makeRssEnv(ctx, rule, 'https://api.test');
  const { articles, nextUrl } = await parseRssByRule(LIST_HTML, 'https://api.test/feed', rule, env, '订阅');
  // 第三篇 title 空 → 丢弃
  assert.equal(articles.length, 2);
  assert.equal(articles[0]!.title, '第一篇');
  assert.equal(articles[0]!.link, 'https://api.test/a1'); // 相对补全基准 = feedUrl 的源
  assert.equal(articles[0]!.pubDate, '2026-10-01');
  assert.equal(articles[0]!.image, 'https://api.test/img/1.jpg'); // 基准 = sourceUrl
  assert.equal(articles[0]!.origin, 'https://api.test');
  assert.equal(articles[0]!.sort, '订阅');
  assert.equal(articles[0]!.order, 0);
  assert.equal(nextUrl, null);
});

test('parseRssByRule：`-` 前缀反转列表', async () => {
  const rule = compile({ ruleArticles: '-.list li', ruleTitle: 'a@title', ruleLink: 'a@href' });
  const ctx = makeCtx(makeHttp({}, []));
  const env = makeRssEnv(ctx, rule, 'https://api.test');
  const { articles } = await parseRssByRule(LIST_HTML, 'https://api.test/feed', rule, env, '订阅');
  assert.deepEqual(articles.map((a) => a.title), ['第二篇', '第一篇']);
});

test('parseRssByRule：JSON 列表（$.data[*]）', async () => {
  const rule = compile({ ruleArticles: '$.data[*]', ruleTitle: '$.t', ruleLink: '$.u' });
  const ctx = makeCtx(makeHttp({}, []));
  const env = makeRssEnv(ctx, rule, 'https://api.test');
  const body = JSON.stringify({ data: [{ t: '甲', u: '/1' }, { t: '乙', u: '/2' }] });
  const { articles } = await parseRssByRule(body, 'https://api.test/feed', rule, env, '订阅');
  assert.equal(articles.length, 2);
  assert.equal(articles[0]!.title, '甲');
  assert.equal(articles[1]!.link, 'https://api.test/2');
});

test('parseRssByRule：ruleNextPage=PAGE → nextUrl=sortUrl；规则型 → 相对补全', async () => {
  const base = { ruleArticles: '.list li', ruleTitle: 'a@title', ruleLink: 'a@href' };
  const rulePage = compile({ ...base, ruleNextPage: 'PAGE' });
  const ctx1 = makeCtx(makeHttp({}, []));
  const r1 = await parseRssByRule(LIST_HTML, 'https://api.test/feed', rulePage, makeRssEnv(ctx1, rulePage, 'https://api.test'), '订阅');
  assert.equal(r1.nextUrl, 'https://api.test/feed');

  const ruleRule = compile({ ...base, ruleNextPage: '.next a@href' });
  const ctx2 = makeCtx(makeHttp({}, []));
  const r2 = await parseRssByRule(LIST_HTML, 'https://api.test/feed', ruleRule, makeRssEnv(ctx2, ruleRule, 'https://api.test'), '订阅');
  assert.equal(r2.nextUrl, 'https://api.test/feed?page=2');
});

// ---------------------------------------------------------------------------
// buildFeedUrl（RssViewModel.getSingleUrl + AnalyzeUrl 语义）
// ---------------------------------------------------------------------------

test('buildFeedUrl：`<js>` 前缀先执行（page 绑定）→ 结果替换', async () => {
  const rule = compile({ sortUrl: "<js>'https://x.com/list?page=' + (page - 1)</js>" });
  const ctx = makeCtx(makeHttp({}, []));
  const env = makeRssEnv(ctx, rule, rule.sourceUrl);
  const url = await buildFeedUrl(rule.sortUrl!, rule, env, { page: 2, stripSortPrefix: true });
  assert.equal(url, 'https://x.com/list?page=1');
});

test('buildFeedUrl：JS 失败显式报错（不打出 `<js>` 开头的垃圾 URL）', async () => {
  const rule = compile({ sortUrl: '<js>bad syntax +</js>' });
  const ctx = makeCtx(makeHttp({}, []));
  const env = makeRssEnv(ctx, rule, rule.sourceUrl);
  await assert.rejects(
    () => buildFeedUrl(rule.sortUrl!, rule, env, { page: 1, stripSortPrefix: true }),
    /sortUrl JS 执行失败/,
  );
});

test('buildFeedUrl：{{java.base64Encode}} 走 java 桩 + {{key}}', async () => {
  const rule = compile({ sortUrl: 'https://x.com/q={{key}}&t={{java.base64Encode("abc")}}' });
  const ctx = makeCtx(makeHttp({}, []));
  const env = makeRssEnv(ctx, rule, rule.sourceUrl);
  const url = await buildFeedUrl(rule.sortUrl!, rule, env, { page: 1, key: '词' });
  assert.equal(url, 'https://x.com/q=词&t=YWJj');
});

// ---------------------------------------------------------------------------
// 引擎集成（category / search / header 注入）
// ---------------------------------------------------------------------------

test('category：ruleArticles 源出列表 + {{page}} 翻页 hasMore', async () => {
  const rule = compile({
    sortUrl: 'https://api.test/feed?page={{page}}',
    ruleArticles: '.list li',
    ruleTitle: 'a@title',
    ruleLink: 'a@href',
    ruleNextPage: '.next a@href',
  });
  const log: Array<{ url: string; headers: Record<string, string> }> = [];
  const engine = new RssEngine();
  const r1 = await engine.category(rule, { action: 'category', page: 1 }, makeCtx(makeHttp({ '/feed': LIST_HTML }, log)));
  assert.equal(r1.items.length, 2);
  assert.equal(r1.page.hasMore, true);
  // 翻第 2 页：模板重放 page=2
  await engine.category(rule, { action: 'category', page: 2 }, makeCtx(makeHttp({ '/feed': LIST_HTML }, log)));
  assert.ok(log.some((e) => e.url === 'https://api.test/feed?page=2'));
});

test('category：URL 无 {{page}} 且靠 ruleNextPage 解析 → hasMore=false（不装能翻而翻不动）', async () => {
  const rule = compile({
    sortUrl: 'https://api.test/feed',
    ruleArticles: '.list li',
    ruleTitle: 'a@title',
    ruleLink: 'a@href',
    ruleNextPage: '.next a@href',
  });
  const engine = new RssEngine();
  const r = await engine.category(rule, { action: 'category', page: 1 }, makeCtx(makeHttp({ '/feed': LIST_HTML }, [])));
  assert.equal(r.page.hasMore, false);
  assert.equal(r.items.length, 2);
});

test('search：searchUrl 的 {{key}} 求值 + 规则解析', async () => {
  const rule = compile({
    searchUrl: 'https://api.test/search?q={{key}}',
    ruleArticles: '.list li',
    ruleTitle: 'a@title',
    ruleLink: 'a@href',
  });
  const log: Array<{ url: string; headers: Record<string, string> }> = [];
  const engine = new RssEngine();
  const r = await engine.search(rule, { action: 'search', keyword: '测试', page: 1 }, makeCtx(makeHttp({ '/search': LIST_HTML }, log)));
  assert.equal(r.items.length, 2);
  assert.ok(log.some((e) => e.url === 'https://api.test/search?q=测试'));
});

test('header：源级 JSON header 注入请求', async () => {
  const rule = compile({
    sortUrl: 'https://api.test/feed',
    header: '{"User-Agent":"XApp/1.0","X-Token":"abc"}',
  });
  const log: Array<{ url: string; headers: Record<string, string> }> = [];
  const engine = new RssEngine();
  await engine.category(rule, { action: 'category', page: 1 }, makeCtx(makeHttp({ '/feed': '<?xml version="1.0"?><rss><item><title>t</title></item></rss>' }, log)));
  const ua = log[0]!.headers['User-Agent'];
  assert.equal(ua, 'XApp/1.0');
  assert.equal(log[0]!.headers['X-Token'], 'abc');
});
