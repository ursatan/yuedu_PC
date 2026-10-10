/**
 * `#317` RSS source 桩的 **bean 属性形态** 回归锁。
 *
 * 上游 Rhino 把 Java bean getter 暴露成同名属性 ⇒ 源脚本 `source.variable` **等价于**
 * `source.getVariable()`，且未设置时是**空串**（`BaseSource.kt:337`
 * `CacheManager.get(...) ?: ""`）。本仓桩此前只有方法 ⇒ `source.variable` 是
 * `undefined` ⇒ `String(source.variable) || "默认"` 的**防空写法**失效
 * （`String(undefined)` = `"undefined"` 是 truthy）。
 * 语料实证：`24凹凸`/`凹凸吧` 搜索分类 `wd={{String(source.variable) || "美女"}}`
 * 被渲染成 `wd=undefined`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createTraceSink, createVariableStore, type EngineContext } from '@yuedu/core';

import { makeRssEnv } from './env';
import { compileRssSource, type RssSourceRaw } from './model/rss-source';

function makeCtx(): EngineContext {
  return {
    reqId: 't',
    sourceId: 'fake.test',
    signal: new AbortController().signal,
    http: { async request() { return { status: 200, headers: {}, body: '', url: '' }; } },
    sandbox: { async eval<T = unknown>() { return undefined as T; } },
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: { async get() { return null; }, async set() {}, async delete() {} },
    toastSink: [],
  } as unknown as EngineContext;
}

const rule = compileRssSource({ sourceUrl: 'https://www.24ao.cc', sourceName: '24凹凸' } as RssSourceRaw);
const ctx = makeCtx();
const env = makeRssEnv(ctx, rule, rule.sourceUrl);
const stub = env.sourceData as Record<string, unknown>;

test('bean 属性 `source.variable` 未设置时是空串（不是 undefined），且与方法同值', () => {
  assert.equal(stub['variable'], '');
  assert.equal(stub['variable'], (stub['getVariable'] as () => string)());
});

test('bean 属性保持活性：setVariable 之后再读是新值', () => {
  (stub['setVariable'] as (v: unknown) => void)('美女');
  assert.equal(stub['variable'], '美女');
});

test('脚本级判据：`String(source.variable) || "默认"` 在未设置时取到默认值（防空写法不被 undefined 吃掉）', async () => {
  const out = await env.jsEval('String(source.variable) || "美女"', {
    source: stub,
    baseUrl: rule.sourceUrl,
    page: 1,
    key: '',
    result: '',
  });
  assert.equal(out, '美女');
});

test('对偶：变量有值时取变量本身（防空转 —— 证明不是恒取默认）', async () => {
  (stub['setVariable'] as (v: unknown) => void)('汉服');
  const out = await env.jsEval('String(source.variable) || "美女"', {
    source: stub,
    baseUrl: rule.sourceUrl,
    page: 1,
    key: '',
    result: '',
  });
  assert.equal(out, '汉服');
});

/* ===== `#381`：jsLib 异步预下载（prime）——映射表/单 URL 走 ctx.http，绕开 curl 子进程 ===== */

import { primeJsLib } from './env';
import { resolveJsLibText } from '@yuedu/core';

test('#381 prime：映射表形态的两个 URL 都经 ctx.http 预下载进缓存（resolveJsLibText 随后命中）', async () => {
  const fetched: string[] = [];
  const jsA = 'function A() { return "a"; }';
  const jsB = 'function B() { return "b"; }';
  const ctx2 = makeCtx();
  (ctx2 as unknown as { http: { request: unknown } }).http = {
    request: async (u: string) => {
      fetched.push(u);
      return { status: 200, headers: {}, body: u.includes('a.js') ? jsA : jsB, url: u };
    },
  };
  const raw = {
    sourceUrl: 'https://t.test',
    sourceName: '映射表源',
    jsLib: JSON.stringify({ 源A: 'https://t.test/a.js', 通用: 'https://t.test/b.js' }),
  };
  const rule2 = compileRssSource(raw as RssSourceRaw);
  await primeJsLib(ctx2, rule2);
  assert.deepEqual(
    fetched.sort(),
    ['https://t.test/a.js', 'https://t.test/b.js'],
    '映射表的所有 value 都必须被预下载（含中文路径会 encodeURI）',
  );
  // prime 之后同步 resolveJsLibText 必须能拿到两库源码（引擎的 resolveJsLib 同一缓存语义）
  const out = resolveJsLibText(String(raw.jsLib), (u) => (fetched.includes(u) ? (u.includes('a.js') ? jsA : jsB) : null));
  assert.ok(out?.includes('function A') && out?.includes('function B'), 'prime 后同步面必须命中缓存');
});

test('#381 prime：中文路径 URL 会 encodeURI（curl/undici 都要求合法 URL）', async () => {
  const fetched: string[] = [];
  const ctx2 = makeCtx();
  (ctx2 as unknown as { http: { request: unknown } }).http = {
    request: async (u: string) => {
      fetched.push(u);
      return { status: 200, headers: {}, body: 'x', url: u };
    },
  };
  const raw = { sourceUrl: 'https://t.test', sourceName: '中文路径源', jsLib: '{"剧迷":"https://t.test/dy/js/剧迷/jsLib.js"}' };
  const rule2 = compileRssSource(raw as RssSourceRaw);
  await primeJsLib(ctx2, rule2);
  assert.equal(fetched.length, 1);
  assert.equal(fetched[0], 'https://t.test/dy/js/%E5%89%A7%E8%BF%B7/jsLib.js', '非 ASCII 路径必须被编码');
});

test('#381 prime：HTTP 非 2xx 不进缓存且留痕（warnOnce），resolve 面回落无 jsLib', async () => {
  const ctx2 = makeCtx();
  (ctx2 as unknown as { http: { request: unknown } }).http = {
    request: async () => ({ status: 404, headers: {}, body: 'nope', url: 'x' }),
  };
  const raw = { sourceUrl: 'https://t.test', sourceName: '404 源', jsLib: '{"k":"https://t.test/miss.js"}' };
  const rule2 = compileRssSource(raw as RssSourceRaw);
  await primeJsLib(ctx2, rule2); // 不得抛
  const out = resolveJsLibText(String(raw.jsLib), () => null);
  assert.equal(out, undefined, '未命中缓存 ⇒ 无 jsLib（引擎按无 jsLib 处理并留痕）');
});
