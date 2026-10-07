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
