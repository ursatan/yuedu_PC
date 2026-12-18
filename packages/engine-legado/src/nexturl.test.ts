/**
 * `C-11` 列表 URL 型翻页（`ruleSearch.nextUrl` / `ruleExplore.nextUrl`）回归锁。
 *
 * 判据（写死，允许「没有下一页」，不允许「空串冒充」）：
 *  · 配了规则且解析出 URL ⇒ 结果 `page.nextUrl` 是该 URL（相对地址按**当前页**绝对化）；
 *  · 未配置 / 求值为空 / 字面量 `null` / 求值抛错 ⇒ **`page` 上不出现 `nextUrl` 键**；
 *  · 调用方把 `nextUrl` 原样回传 ⇒ 引擎**直接请求它**（不走 `page+1` 重放模板）；
 *  · 搜索页与发现页的 `nextUrl` 各读各的规则，互不影响（RSS 的 `ruleNextPage` 跨页通道
 *    是另一套实现，回归由 `packages/engine-rss` 套件覆盖）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createTraceSink,
  createVariableStore,
  type EngineContext,
  type HttpClient,
  type HttpResponse,
} from '@yuedu/core';
import { LegadoEngine, type CompiledBookSource } from './index';

const PAGE1 = `<!DOCTYPE html><html><body>
  <div class="item"><a class="name" href="/b/1.html">书一</a></div>
  <div class="item"><a class="name" href="/b/2.html">书二</a></div>
  <a class="next" href="/next-page-2">下一页</a>
</body></html>`;

const PAGE2 = `<!DOCTYPE html><html><body>
  <div class="item"><a class="name" href="/b/3.html">书三</a></div>
</body></html>`;

/** 记录每次请求 URL 的 mock HTTP：`next-page-2` 给第 2 页，其余给第 1 页。 */
function makeHttp(): { http: HttpClient; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    http: {
      async request(url: string): Promise<HttpResponse> {
        calls.push(url);
        return { status: 200, headers: {}, body: url.includes('next-page-2') ? PAGE2 : PAGE1, url };
      },
    },
  };
}

function makeCtx(http: HttpClient): EngineContext {
  return {
    reqId: 't',
    sourceId: 'fake.test',
    signal: new AbortController().signal,
    http,
    sandbox: { async eval<T = unknown>() { return undefined as T; } },
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: { async get() { return null; }, async set() {}, async delete() {} },
  };
}

function base(ruleSearch: CompiledBookSource['ruleSearch']): CompiledBookSource {
  return {
    bookSourceName: '翻页测试源',
    bookSourceUrl: 'http://fake.test',
    searchUrl: 'http://fake.test/search?q={{key}}&page={{page}}',
    ruleSearch: { bookList: '.item', name: '.name', bookUrl: '.name@href', ...ruleSearch },
  };
}

/** 页面里有没有 `nextUrl` 这个键（`''`/`null` 也算有 ⇒ 判据要求「不产出」） */
function hasNextUrl(page: { nextUrl?: string }): boolean {
  return Object.prototype.hasOwnProperty.call(page, 'nextUrl');
}

test('C-11 ① 配了 nextUrl：第 1 页带绝对化 URL，第 2 页按回传 URL 请求', async () => {
  const engine = new LegadoEngine();
  const rule = engine.compile(base({ nextUrl: '.next@href' })).rule!;
  const { http, calls } = makeHttp();
  const ctx = makeCtx(http);

  const r1 = await engine.search(rule, { action: 'search', keyword: 'x', page: 1 }, ctx);
  assert.equal(r1.items.length, 2);
  assert.equal(r1.page.nextUrl, 'http://fake.test/next-page-2', '相对地址必须按当前页绝对化');
  assert.equal(r1.page.hasMore, true, '有下一页 URL ⇒ hasMore 必须为真');

  // 前端回传上一页的 nextUrl ⇒ 引擎直接请求它（不是 page+1 重放模板）
  const r2 = await engine.search(rule, { action: 'search', keyword: 'x', page: 2, nextUrl: r1.page.nextUrl }, ctx);
  assert.equal(calls.at(-1), 'http://fake.test/next-page-2', `第 2 页请求 URL 不对：${JSON.stringify(calls)}`);
  assert.equal(r2.items.length, 1);
  assert.equal(r2.items[0]!.title, '书三');
  assert.equal(hasNextUrl(r2.page), false, '第 2 页没有下一页链接 ⇒ 不得产出 nextUrl');
});

test('C-11 ② 未配 nextUrl：字段不存在（不是空串/null 冒充），其余行为不变', async () => {
  const engine = new LegadoEngine();
  const rule = engine.compile(base({})).rule!;
  const { http } = makeHttp();
  const r = await engine.search(rule, { action: 'search', keyword: 'x', page: 1 }, makeCtx(http));
  assert.equal(r.items.length, 2, '条目解析不受影响');
  assert.equal(hasNextUrl(r.page), false, `未配置时不得产出 nextUrl：${JSON.stringify(r.page)}`);
  assert.ok(!JSON.stringify(r).includes('nextUrl'), '序列化后也不该出现该键');
});

test('C-11 ③ 解析失败/求值为空：不崩、不带 nextUrl', async () => {
  const engine = new LegadoEngine();
  const { http } = makeHttp();
  const ctx = makeCtx(http);

  const throwing = engine.compile(base({ nextUrl: '@js:throw new Error("boom")' })).rule!;
  const r1 = await engine.search(throwing, { action: 'search', keyword: 'x', page: 1 }, ctx);
  assert.equal(r1.items.length, 2, 'nextUrl 求值失败不得影响本页条目');
  assert.equal(hasNextUrl(r1.page), false, '解析失败不得产出 nextUrl');

  const empty = engine.compile(base({ nextUrl: '.no-such-node@href' })).rule!;
  const r2 = await engine.search(empty, { action: 'search', keyword: 'x', page: 1 }, makeCtx(http));
  assert.equal(hasNextUrl(r2.page), false, '求值为空不得产出 nextUrl');
});

test('C-11 ④ 发现页 nextUrl 与搜索页互不影响', async () => {
  const engine = new LegadoEngine();
  const source: CompiledBookSource = {
    bookSourceName: '发现翻页源',
    bookSourceUrl: 'http://fake.test',
    exploreUrl: 'http://fake.test/list?page={{page}}',
    searchUrl: 'http://fake.test/search?q={{key}}&page={{page}}',
    ruleExplore: { bookList: '.item', name: '.name', bookUrl: '.name@href', nextUrl: '.next@href' },
    // 搜索侧**故意不配** nextUrl
    ruleSearch: { bookList: '.item', name: '.name', bookUrl: '.name@href' },
  };
  const rule = engine.compile(source).rule!;
  const { http, calls } = makeHttp();
  const ctx = makeCtx(http);

  const home = await engine.category(
    rule,
    { action: 'category', page: 1, filters: { explore: 'http://fake.test/list?page=1' } },
    ctx,
  );
  assert.equal(home.page.nextUrl, 'http://fake.test/next-page-2', '发现页应读 ruleExplore.nextUrl');
  assert.ok(calls.includes('http://fake.test/list?page=1'), `发现页请求不对：${JSON.stringify(calls)}`);

  const search = await engine.search(rule, { action: 'search', keyword: 'x', page: 1 }, ctx);
  assert.equal(hasNextUrl(search.page), false, '搜索侧没配 nextUrl ⇒ 不得借用发现页的规则');
});
