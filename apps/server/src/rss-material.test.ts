/**
 * `#1028` RSS 试跑物料取页链的回归锁。
 *
 * 这几条判据直接决定「工坊里点一下自动取页，取到的是不是那一页」：
 *  · 列表页取的是**能用**的那个分类（首分类失效要往后试，用户 2026-12-12 实测反馈）；
 *  · `{{page}}` 与 `,{"method":"post"}` 尾巴要被算掉/切开（否则请求一个含占位符的假地址，
 *    拿到 404 会被误读成「站点挂了」）；
 *  · 文章页取的是**能打开**的那一篇（首选不可达要换候选），全失败要说清下一步，
 *    而不是把列表页冒充文章页；
 *  · 4xx/挑战页**不能当物料**（错误页冒充页面是最坏的静默）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveRssMaterial, type RssMaterialPage } from './rss-material';

/** 假网络：按地址返回预设页面，并记下每次请求（含 method/body） */
function fakeFetch(pages: Record<string, RssMaterialPage>): {
  fetch: (url: string, init?: { method?: 'GET' | 'POST'; body?: string }) => Promise<RssMaterialPage>;
  calls: Array<{ url: string; method?: string; body?: string }>;
} {
  const calls: Array<{ url: string; method?: string; body?: string }> = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, ...(init?.method ? { method: init.method } : {}), ...(init?.body ? { body: init.body } : {}) });
      return pages[url] ?? { error: 'ENOTFOUND' };
    },
  };
}

test('#1028 列表页：取首个可用分类首页，{{page}} 算成 1，相对地址按源地址绝对化', async () => {
  const net = fakeFetch({ 'https://site.com/list/1': { content: '<ul><li>文章一</li></ul>', status: 200 } });
  const r = await resolveRssMaterial({
    target: 'list',
    sourceUrl: 'https://site.com',
    categories: [
      { name: '全部', url: '/list/{{page}}' },
      { name: '分类二', url: '/list2' },
    ],
    fetch: net.fetch,
  });
  assert.equal(r.ok, true);
  assert.equal(r.url, 'https://site.com/list/1');
  assert.deepEqual(net.calls.map((c) => c.url), ['https://site.com/list/1']);
  assert.equal(r.chain.some((s) => s.step === 'category' && s.rule === '/list/{{page}}'), true);
});

test('#1028 列表页：**首分类失效就往后试**（占位分类 / 404 / 挑战页都不算成功）', async () => {
  const net = fakeFetch({
    'https://site.com/bad': { content: '404 page not found', status: 404 },
    'https://site.com/cf': {
      content: '<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>',
      status: 403,
    },
    'https://site.com/good': { content: '<ul><li>能用的列表</li></ul>', status: 200 },
  });
  const r = await resolveRssMaterial({
    target: 'list',
    sourceUrl: 'https://site.com',
    categories: [
      { name: '#qqs（占位）', url: '/bad' },
      { name: '要过盾', url: '/cf' },
      { name: '能用', url: '/good' },
    ],
    fetch: net.fetch,
  });
  assert.equal(r.ok, true);
  assert.equal(r.url, 'https://site.com/good');
  assert.equal(net.calls.length, 3, '前两个是真去试了才换的，不是跳过');
  assert.equal(r.chain.some((s) => s.step === 'fallback' && /前 2 个入口不可用/.test(String(s.detail))), true);
  assert.match(r.errors.join('\n'), /HTTP 404/);
  assert.match(r.errors.join('\n'), /挑战\/校验页/);
});

test('#1028 列表页：sortUrl 尾巴的 method/body 要真的发出去（POST 列表源）', async () => {
  const net = fakeFetch({
    'https://site.com/api/list': { content: '{"items":[{"t":"a"}]}', status: 200 },
  });
  const r = await resolveRssMaterial({
    target: 'list',
    sourceUrl: 'https://site.com',
    categories: [{ name: '', url: '/api/list,{"method":"post","body":"page=1&size=20"}' }],
    fetch: net.fetch,
  });
  assert.equal(r.ok, true);
  assert.equal(net.calls[0]?.url, 'https://site.com/api/list');
  assert.equal(net.calls[0]?.method, 'POST');
  assert.equal(net.calls[0]?.body, 'page=1&size=20');
});

test('#1028 列表页：分类表为空时退回 searchUrl（关键词进 {{key}}）', async () => {
  const net = fakeFetch({ 'https://site.com/s?q=%E7%9A%84': { content: '<div>结果</div>', status: 200 } });
  const r = await resolveRssMaterial({
    target: 'list',
    sourceUrl: 'https://site.com',
    categories: [],
    searchUrl: '/s?q={{key}}',
    fetch: net.fetch,
  });
  assert.equal(r.ok, true);
  assert.equal(r.url, 'https://site.com/s?q=%E7%9A%84');
  assert.equal(r.chain.some((s) => s.step === 'search'), true);
});

test('#1028 列表页：既没分类也没搜索 ⇒ 不编地址，只报原因', async () => {
  const net = fakeFetch({});
  const r = await resolveRssMaterial({ target: 'list', sourceUrl: 'https://site.com', categories: [], fetch: net.fetch });
  assert.equal(r.ok, false);
  assert.equal(net.calls.length, 0);
  assert.match(r.errors.join('\n'), /没有配置分类表/);
});

test('#1028 文章页：取候选里**能打开**的那一篇（首篇不可达就换）', async () => {
  const net = fakeFetch({
    'https://site.com/post/1': { error: 'ECONNREFUSED' },
    'https://site.com/post/2': { content: '<article>正文</article>', status: 200 },
  });
  const r = await resolveRssMaterial({
    target: 'article',
    sourceUrl: 'https://site.com',
    categories: [{ name: '全部', url: '/list/{{page}}' }],
    articleCandidates: async (raw, from) => {
      assert.equal(from, 'category');
      assert.equal(raw, '/list/{{page}}', '要把**原文**交给引擎，让引擎自己求值');
      return [
        { url: 'https://site.com/post/1', title: '第一篇' },
        { url: 'https://site.com/post/2', title: '第二篇' },
      ];
    },
    fetch: net.fetch,
  });
  assert.equal(r.ok, true);
  assert.equal(r.url, 'https://site.com/post/2');
  assert.equal(net.calls.length, 2);
  assert.equal(r.chain.some((s) => s.step === 'fallback' && /前 1 篇取不到/.test(String(s.detail))), true);
  assert.match(r.errors.join('\n'), /ECONNREFUSED/);
});

test('#1028 文章页：首个分类解不出文章时，换下一个分类试', async () => {
  const net = fakeFetch({ 'https://site.com/post/9': { content: '<article>九</article>', status: 200 } });
  const seen: string[] = [];
  const r = await resolveRssMaterial({
    target: 'article',
    sourceUrl: 'https://site.com',
    categories: [
      { name: '坏分类', url: '/bad' },
      { name: '好分类', url: '/good' },
    ],
    articleCandidates: async (raw) => {
      seen.push(raw);
      return raw === '/bad' ? [] : [{ url: 'https://site.com/post/9', title: '九' }];
    },
    fetch: net.fetch,
  });
  assert.equal(r.ok, true);
  assert.equal(r.url, 'https://site.com/post/9');
  assert.deepEqual(seen, ['/bad', '/good']);
  assert.match(r.errors.join('\n'), /分类「坏分类」没解出任何文章/);
});

test('#1028 文章页：singleUrl 源 = 入口页就是文章页', async () => {
  const net = fakeFetch({ 'https://site.com/one': { content: '<article>单篇</article>', status: 200 } });
  const r = await resolveRssMaterial({
    target: 'article',
    sourceUrl: 'https://site.com',
    singleUrlOnly: true,
    categories: [{ name: '', url: '/one' }],
    fetch: net.fetch,
  });
  assert.equal(r.ok, true);
  assert.equal(r.url, 'https://site.com/one');
  assert.equal(r.chain.some((s) => s.step === 'singleUrl'), true);
});

test('#1028 文章页：全解不出 ⇒ 报「先在列表 tab 看 ruleArticles」，不退回列表页冒充', async () => {
  const net = fakeFetch({ 'https://site.com/list/1': { content: '<ul/>', status: 200 } });
  const r = await resolveRssMaterial({
    target: 'article',
    sourceUrl: 'https://site.com',
    categories: [{ name: '', url: '/list/{{page}}' }],
    articleCandidates: async () => [],
    fetch: net.fetch,
  });
  assert.equal(r.ok, false);
  assert.equal(r.url, '');
  assert.equal(net.calls.length, 0, '列表页不该被取来当文章页');
  assert.match(r.errors.join('\n'), /列表页没解出任何文章/);
});

test('#1028 文章页：候选都取不到（要登录/过盾）⇒ 说「试过 N 篇」，并给两条出路', async () => {
  const net = fakeFetch({});
  const r = await resolveRssMaterial({
    target: 'article',
    sourceUrl: 'https://site.com',
    categories: [{ name: '全部', url: '/l' }],
    articleCandidates: async () => [
      { url: 'https://site.com/a' },
      { url: 'https://site.com/b' },
    ],
    fetch: net.fetch,
  });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /试过 2 篇文章都取不到可用页面/);
  assert.match(r.errors.join('\n'), /粘一篇能打开的/);
});

test('#1031 文章页：用户直接给了地址 ⇒ 不依赖引擎候选（写源向导/草稿源走这条）', async () => {
  const net = fakeFetch({ 'https://site.com/post/1': { content: '<article>正文</article>', status: 200 } });
  const r = await resolveRssMaterial({
    target: 'article',
    sourceUrl: 'https://site.com',
    url: 'https://site.com/post/1',
    fetch: net.fetch,
  });
  assert.equal(r.ok, true);
  assert.equal(r.url, 'https://site.com/post/1');
  assert.deepEqual(net.calls.map((c) => c.url), ['https://site.com/post/1']);
  assert.match(r.chain.map((s) => s.step).join(','), /entry/);
});

test('#1028 错误页/挑战页不能当物料：4xx 与挑战页都只报错', async () => {  const net = fakeFetch({
    'https://site.com/404': { content: '404 page not found', status: 404 },
    'https://site.com/cf': {
      content: '<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>',
      status: 403,
    },
  });
  const a = await resolveRssMaterial({ target: 'list', sourceUrl: 'https://site.com', url: 'https://site.com/404', fetch: net.fetch });
  assert.equal(a.ok, false);
  assert.match(a.errors.join('\n'), /HTTP 404/);

  const b = await resolveRssMaterial({ target: 'list', sourceUrl: 'https://site.com', url: 'https://site.com/cf', fetch: net.fetch });
  assert.equal(b.ok, false);
  assert.match(b.errors.join('\n'), /挑战\/校验页/);
});
