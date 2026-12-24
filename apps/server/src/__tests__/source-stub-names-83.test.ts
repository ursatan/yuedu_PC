/**
 * `R83` **源桩方法名契约锁**（D8）—— `bindings["source"]` 的面必须「改名/加名 = 一次评审」。
 *
 * ## 为什么需要它
 * 源脚本（Legado 书源 / RSS 订阅源）看到的是 `source.xxx`。这个名字面**不是内部 API**：
 *  · 它一旦少一个方法，源脚本就在那行崩（`source.getLoginInfoMap is not a function`）——
 *    `#314` 的真实事故：rss 引擎整块缺登录族，聚合源分类脚本全崩、分类退化成「整源」；
 *  · 它一旦多/改一个名字，等于**给所有源新增了可见 API**，却没有评审。
 *
 * 但今天没有任何东西能回答「源桩到底暴露了哪些名字」——只能读两个实现文件。
 * 本用例把这份面**冻成表**：谁加/删/改名，这里立刻红，并强制同步 §差异登记。
 *
 * ## 口径
 *  · 表 = **实测真值**（`Object.keys` + `typeof === 'function'`），不是手写清单的「理想面」；
 *  · 只锁**名字与类型**（方法 / getter），行为语义仍归各自引擎的用例（本文件只锁 3 条最容易漂的语义）；
 *  · `legado-only` 的名字必须逐条登记理由（书源 JavaBean getter 面 / App 端动作 / 表单式登录），
 *    否则「rss 少了一堆方法」与「legado 多了一堆方法」看起来一模一样。
 *
 * 落点说明：本文件要**同时**拿到 `@yuedu/core` 的 `makeSourceStub` 与 `@yuedu/engine-rss` 的 rss 桩，
 * 只有 `apps/server` 同时依赖两者（与 R82 契约测试同一处），rss 包本身看不到 core 的桩实现。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { makeSourceLoginStub, makeSourceStub } from '@yuedu/core';
import { compileRssSource, makeRssEnv, type RssSourceRaw } from '@yuedu/engine-rss';
import { createEngineCtx } from '@yuedu/testkit';

// ---------------------------------------------------------------------------
// 冻结表（改它 = 改「源脚本可见 API」，必须同步 docs/ref/R83-source-stub-names.md）
// ---------------------------------------------------------------------------

/** `makeSourceStub`（书源 / 探针共用）的方法名 —— 29 个 */
const LEGADO_METHODS = [
  'get',
  'getBookSourceComment',
  'getBookSourceGroup',
  'getBookSourceName',
  'getBookSourceType',
  'getBookSourceUrl',
  'getComment',
  'getHeader',
  'getHeaderMap',
  'getJsLib',
  'getKey',
  'getLoginHeader',
  'getLoginHeaderMap',
  'getLoginInfo',
  'getLoginInfoMap',
  'getLoginUrl',
  'getVariable',
  'hasLogin',
  'put',
  'putConcurrent',
  'putLoginHeader',
  'putLoginInfo',
  'putLoginInfoMap',
  'putVariable',
  'refreshExplore',
  'refreshJSLib',
  'removeLoginHeader',
  'removeLoginInfo',
  'setVariable',
];

/** `makeRssSourceStub`（订阅源）的方法名 —— 18 个 */
const RSS_METHODS = [
  'get',
  'getComment',
  'getHeaderMap',
  'getKey',
  'getLoginHeader',
  'getLoginHeaderMap',
  'getLoginInfo',
  'getLoginInfoMap',
  'getVariable',
  'hasLogin',
  'put',
  'putConcurrent',
  'putLoginHeader',
  'putLoginInfo',
  'putVariable',
  'removeLoginHeader',
  'removeLoginInfo',
  'setVariable',
];

/**
 * 只出现在书源桩上的方法 —— **每条都要有理由**（否则下一个人会以为是 rss 漏了）。
 *
 * 三类，都不是「rss 该有但没写」：
 *  · `getBookSource*` / `getHeader` / `getJsLib` / `getLoginUrl`：上游 `BookSource` 的 JavaBean
 *    getter 面（`#682`），订阅源的字段名是 `sourceUrl` / `sourceName`，没有 `bookSource*`；
 *  · `refreshExplore` / `refreshJSLib`：App 端 UI 动作（清缓存 / 重下 jsLib），订阅源无此语义；
 *  · `putLoginInfoMap`：书源表单式登录写入（`BookSource.putLoginInfoMap(Map)`），rss 登录走 `putLoginInfo`。
 */
const LEGADO_ONLY = [
  'getBookSourceComment',
  'getBookSourceGroup',
  'getBookSourceName',
  'getBookSourceType',
  'getBookSourceUrl',
  'getHeader',
  'getJsLib',
  'getLoginUrl',
  'putLoginInfoMap',
  'refreshExplore',
  'refreshJSLib',
];

/** 只出现在订阅源桩上的方法 —— 当前应为空（rss 的每个方法书源都有） */
const RSS_ONLY: string[] = [];

// ---------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------

function legadoStub(): Record<string, unknown> {
  const stub = makeSourceStub(createEngineCtx({ sourceId: 'r83-legado' }), {
    bookSourceUrl: 'https://l.test',
    bookSourceName: '书源甲',
    bookSourceGroup: '组甲',
    loginUrl: 'https://l.test/login',
    ruleSearch: { bookList: '.item' },
  });
  assert.ok(stub, 'makeSourceStub 必须返回桩对象（rule 非空时）');
  return stub;
}

function rssStub(): Record<string, unknown> {
  const ctx = createEngineCtx({ sourceId: 'r83-rss' });
  const rule = compileRssSource({
    sourceUrl: 'https://r.test/feed',
    sourceName: '订阅甲',
    sortUrl: '最新::https://r.test/feed',
  } as RssSourceRaw);
  const env = makeRssEnv(ctx, rule, 'https://r.test/feed');
  const stub = env.sourceData as Record<string, unknown> | undefined;
  assert.ok(stub, 'rss 的 makeRssEnv 必须给出 sourceData（源脚本的 bindings["source"]）');
  return stub;
}

/** 从一个桩里取其方法名（升序） */
const methodsOf = (o: Record<string, unknown>): string[] =>
  Object.keys(o)
    .filter((k) => typeof o[k] === 'function')
    .sort();

// ---------------------------------------------------------------------------
// ① / ② 名字面冻结
// ---------------------------------------------------------------------------

test('R83 契约①：书源桩的方法名面冻结（29 个；增删改必须同步本表与评审文档）', () => {
  assert.deepEqual(methodsOf(legadoStub()), LEGADO_METHODS);
});

test('R83 契约②：订阅源桩的方法名面冻结（18 个）', () => {
  assert.deepEqual(methodsOf(rssStub()), RSS_METHODS);
});

// ---------------------------------------------------------------------------
// ③ 差集登记（防「看起来一样少了一堆」）
// ---------------------------------------------------------------------------

test('R83 契约③：两侧差集与登记表逐条对齐（书源多 11 个、订阅源多 0 个）', () => {
  const l = new Set(methodsOf(legadoStub()));
  const r = new Set(methodsOf(rssStub()));
  const legadoOnly = [...l].filter((k) => !r.has(k)).sort();
  const rssOnly = [...r].filter((k) => !l.has(k)).sort();
  assert.deepEqual(legadoOnly, LEGADO_ONLY);
  assert.deepEqual(rssOnly, RSS_ONLY);
});

// ---------------------------------------------------------------------------
// ④ 共享登录族必须两侧都在（#314 事故的回归锁）
// ---------------------------------------------------------------------------

test('R83 契约④：登录族（makeSourceLoginStub 的全部方法）两侧都必须有', () => {
  const shared = methodsOf(makeSourceLoginStub(createEngineCtx({ sourceId: 'r83-login' })));
  assert.ok(shared.length >= 8, `login 族至少 8 个方法，实测 ${shared.join('/')}`);
  for (const [label, stub] of [
    ['legado', legadoStub()],
    ['rss', rssStub()],
  ] as const) {
    for (const m of shared) {
      assert.equal(typeof stub[m], 'function', `${label} 缺 ${m}（源脚本调用 source.${m}() 会 TypeError）`);
    }
  }
});

// ---------------------------------------------------------------------------
// ⑤ `variable` 必须是 getter（#317 的 bean 属性形态）
// ---------------------------------------------------------------------------

test('R83 契约⑤：`variable` 两侧都是**活的 getter**（不是固定值、不是方法）', () => {
  for (const [label, stub] of [
    ['legado', legadoStub()],
    ['rss', rssStub()],
  ] as const) {
    const desc = Object.getOwnPropertyDescriptor(stub, 'variable');
    assert.ok(desc && typeof desc.get === 'function', `${label}: variable 必须是 getter（源脚本写 source.variable 不是 source.variable()）`);
    (stub['setVariable'] as (v: unknown) => void)('新值');
    assert.equal(stub['variable'], '新值', `${label}: setVariable 之后 variable 必须读到新值（getter 要活）`);
  }
});

// ---------------------------------------------------------------------------
// ⑥ 三条最容易漂的语义（只锁边界，不锁实现）
// ---------------------------------------------------------------------------

test('R83 契约⑥：`getVariable()` 未设置给空串、`get()` 未命中给空串（两侧一致）', () => {
  for (const [label, stub] of [
    ['legado', legadoStub()],
    ['rss', rssStub()],
  ] as const) {
    assert.equal((stub['getVariable'] as () => string)(), '', `${label}: 未设置时必须空串（'{}' 会让源脚本的 catch 初始化分支永不触发）`);
    assert.equal((stub['get'] as (k: string) => string)('没有这个键'), '', `${label}: get 未命中给空串（不是 undefined）`);
  }
});

test('R83 已登记差异（债）：`put()` 的返回值两侧不一致 —— 书源回值、订阅源回 undefined', () => {
  /**
   * 上游 `BaseSource.put(key, value)` 返回 `value`（语料 `return source.put(...)` 依赖）。
   * 书源桩照做；**rss 桩没回值** ⇒ 订阅源里 `return source.put(...)` 得到 `undefined`。
   *
   * 本轮（D8）只做**名字契约**，不改行为；这条把差异钉在表上，等 rss 侧修完把断言反过来。
   */
  const l = legadoStub();
  assert.equal((l['put'] as (k: string, v: unknown) => unknown)('k', 'v'), 'v', 'legado: put 回值（对齐 BaseSource）');
  const r = rssStub();
  assert.equal((r['put'] as (k: string, v: unknown) => unknown)('k', 'v'), undefined, 'rss: put 目前不回值（已登记差异）');
  assert.equal((r['get'] as (k: string) => string)('k'), 'v', 'rss: 值确实写进去了（只差返回值）');
});
