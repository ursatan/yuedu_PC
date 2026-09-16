/**
 * Phase 0.1 关键回归：**用 jsoup 的脚本也必须进 worker**（而不是被推回 L1）。
 *
 * 背景（本轮实测定位的真因）：
 *   旧版 `createHybridJsEvaluator` 只要代码里出现 DOM API（`.select(` 等）就无条件回 L1，
 *   而 L1 的 `java.ajax` 用 `execFileSync('curl')` **同步阻塞事件循环**。
 *   Legado 源最主流的写法恰恰是 `org.jsoup.Jsoup.parse(java.ajax(u)).select(s)...`
 *   → 语料里 62 个含 java.ajax 的源中 **25 个（40%）**因此被推回 L1。
 *   实测：3 并发 home 墙钟 19.8s，其中 curl 阻塞 18.8s。
 *
 * 修法：worker 也提供 `org.jsoup`（`__yueduJsoup`）—— `select` 经 RPC 回宿主调
 *   `jsoupSelect`（与 L1 **同一份实现**），产出本就是可序列化 POJO，回传无损失。
 *   于是这类脚本进 worker：java.ajax 走异步 RPC，宿主事件循环不再被 curl 卡住。
 *
 * 本测试同时断言「结果正确」与「没有发生 curl 阻塞」——两者缺一不可：
 * 只断言结果的话，路由回 L1 也能过（那正是要防的回归）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHybridJsEvaluator } from '../selector/js';
import { createWorkerSandboxPool } from '../sandbox/worker-pool';
import { blockSamples, resetBlocks } from '../diag/block-stats';
import { createVariableStore } from '../store';

/** 含「类别列表」JSON 的页面（模拟 51漫画 /category 的真实结构：标记文本在 script 里） */
const PAGE =
  '<html><body><div>hi</div>' +
  '<script id="__dt" type="application/ld+json">{"类别列表":true,"itemListElement":[{"name":"热血","url":"/browser/comic?c=1&page=1"}]}</script>' +
  '</body></html>';

/** 真实语料里的典型写法（来自 51漫画 exploreUrl） */
const CODE = [
  "var html = java.ajax('https://s.test/category');",
  "var list = org.jsoup.Jsoup.parse(html).select('script').toArray();",
  "var hit = list.find(function (e) { return String(e).includes('类别列表'); });",
  'JSON.stringify(JSON.parse(hit.html()).itemListElement);',
].join('\n');

test('jsoup + java.ajax：路由进 worker，结果正确且不发生 curl 阻塞', async () => {
  const pool = createWorkerSandboxPool({ size: 1 });
  const httpCalls: string[] = [];
  const ev = createHybridJsEvaluator({
    variables: createVariableStore(),
    pool,
    http: async (r) => {
      httpCalls.push(r.url);
      return { status: 200, headers: {}, body: PAGE };
    },
  }) as (code: string, bindings: Record<string, unknown>) => unknown | Promise<unknown>;

  resetBlocks();
  const out = String(await Promise.resolve(ev(CODE, { baseUrl: 'https://s.test' })));

  // ① 结果正确：jsoup 链式（parse/select/toArray/find/String(e)/html）全通
  assert.ok(out.includes('热血'), `jsoup 链应取出分类：${out}`);
  assert.ok(out.includes('/browser/comic'), `应保留 url 字段：${out}`);

  // ② 走的是宿主注入的 HTTP（异步），不是 L1 的 curl
  assert.deepEqual(httpCalls, ['https://s.test/category'], '宿主 HTTP 应被调用一次');

  // ③ 关键断言：全程没有 curl 阻塞（这是本修复的核心目标）
  const curls = blockSamples().filter((s) => s.kind === 'curl');
  assert.equal(curls.length, 0, `不应发生 curl 阻塞，实际：${JSON.stringify(curls)}`);
  const l1Http = blockSamples().filter((s) => s.kind === 'l1-eval' && s.detail.startsWith('HTTP'));
  assert.equal(l1Http.length, 0, `L1 不应执行含 HTTP 的求值，实际：${JSON.stringify(l1Http)}`);

  await (pool as unknown as { destroy?: () => Promise<void> }).destroy?.();
});

test('jsoup：select 链式与 attr/text 语义与 L1 一致', async () => {
  const pool = createWorkerSandboxPool({ size: 1 });
  const ev = createHybridJsEvaluator({
    variables: createVariableStore(),
    pool,
    http: async () => ({ status: 200, headers: {}, body: '' }),
  }) as (code: string, bindings: Record<string, unknown>) => unknown | Promise<unknown>;

  const code = [
    "var doc = org.jsoup.Jsoup.parse('<div class=\"box\"><a href=\"/x\">甲</a><a href=\"/y\">乙</a></div>');",
    "var as = doc.select('a');",
    "JSON.stringify({ n: as.size(), first: as.first().text(), href: as.attr('href'), all: as.toArray().map(function (e) { return e.text(); }), inner: doc.select('div').first().html() });",
  ].join('\n');

  const out = String(await Promise.resolve(ev(code, { baseUrl: 'https://s.test' })));
  const v = JSON.parse(out) as { n: number; first: string; href: string; all: string[]; inner: string };
  assert.equal(v.n, 2, `size 应为 2：${out}`);
  assert.equal(v.first, '甲', `first().text()：${out}`);
  assert.equal(v.href, '/x', `attr('href')：${out}`);
  assert.deepEqual(v.all, ['甲', '乙'], `toArray().map(text)：${out}`);
  assert.ok(v.inner.includes('<a href="/x">甲</a>'), `innerHTML 应含子元素：${out}`);

  await (pool as unknown as { destroy?: () => Promise<void> }).destroy?.();
});

test('宿主 DOM 绑定上的 DOM 调用仍留在 L1（不可克隆，语义不能丢）', async () => {
  const pool = createWorkerSandboxPool({ size: 1 });
  const calls: string[] = [];
  const ev = createHybridJsEvaluator({
    variables: createVariableStore(),
    pool,
    http: async () => ({ status: 200, headers: {}, body: '' }),
  }) as (code: string, bindings: Record<string, unknown>) => unknown | Promise<unknown>;

  // `$` 是「String 包装 + 挂载 jsoup 方法」——脚本在它上调 select()，必须走 L1（worker 拿不到该对象）
  const hostStr = new String('<a href="/a">A</a>') as string & Record<string, unknown>;
  hostStr['select'] = (sel: unknown) => { calls.push(String(sel)); return []; };

  resetBlocks();
  await Promise.resolve(ev("$.select('a'); 'done';", { $: hostStr }));
  assert.deepEqual(calls, ['a'], '宿主 DOM 绑定上的 select 应在 L1 被真正调用');
  // L1 会记录 l1-eval（但不含 HTTP，因为这里没发请求）
  const l1 = blockSamples().filter((s) => s.kind === 'l1-eval');
  assert.equal(l1.length, 1, `应走 L1 一次：${JSON.stringify(l1)}`);

  await (pool as unknown as { destroy?: () => Promise<void> }).destroy?.();
});
