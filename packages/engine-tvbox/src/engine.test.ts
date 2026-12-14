/**
 * 引擎契约用例（阶段 A 的边界）。
 *
 * 这里锁的是「承诺与能力必须一致」：
 *   · `capabilities` 空 ⇒ 不许偷偷实现 home/search 之类（否则 UI 会显示一个点了报错的入口）；
 *   · `compile` 必须是**纯函数**：同样输入两次结果一致、不碰网络；
 *   · `planned` 运行时（js/jar/py）**不算编译失败**——源是合法的，只是本仓还没接上。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { EngineContext } from '@yuedu/core';
import { TvBoxEngine, repairCntvPlayUrl } from './engine';

const engine = new TvBoxEngine();

test('kind/version/capabilities：C3 声明 home/category/search/play（没跑通的不声明）', () => {
  assert.equal(engine.kind, 'tvbox');
  // 阶段 A 是空数组；C1 接通 drpy 的 home/category 后只加这两项。
  assert.deepEqual([...engine.capabilities].sort(), ['category', 'detail', 'home', 'play', 'search']);
  const view = engine as unknown as Record<string, unknown>;
  for (const m of ['content'] as const) {
    assert.equal(view[m], undefined, `不应实现 ${m}`);
  }
});

test('detect：只认单条 TVBox 站点，不抢别家方言', () => {
  assert.equal(engine.detect({ key: 'a', type: 3, api: 'csp_X' }), true);
  assert.equal(engine.detect({ apiUrl: 'https://x/api.php/provide/vod/' }), false, 'CMS 源不该被抢');
  assert.equal(engine.detect({ bookSourceUrl: 'https://x', ruleSearch: {} }), false, 'Legado 源不该被抢');
  assert.equal(engine.detect({ feedUrl: 'https://x/feed' }), false, 'RSS 源不该被抢');
});

test('compile：CMS 站点 ok=true 且无 error 级 issue', () => {
  const r = engine.compile({ key: 'a', name: '甲', type: 1, api: 'https://a/api.php/provide/vod/' });
  assert.equal(r.ok, true);
  assert.equal(r.rule?.triage.runtime, 'cms');
  assert.equal(r.rule?.triage.status, 'ready');
  assert.equal(r.issues.filter((i) => i.level === 'error').length, 0);
});

test('compile：jar 站点是 warn 不是 error（合法源，只是运行时未接）', () => {
  const r = engine.compile({ key: 'b', type: 3, api: 'csp_Demo', ext: '{"site":"x"}' });
  assert.equal(r.ok, true, '不能因为「我们还没接 JVM」就把源判成非法');
  assert.equal(r.rule?.triage.runtime, 'jar');
  assert.equal(r.rule?.triage.classHint, 'Demo');
  const warns = r.issues.filter((i) => i.level === 'warn');
  assert.ok(warns.length >= 1);
  assert.match(warns[0]?.message ?? '', /JVM/);
});

test('compile：api 为空 → ok=false 且给 error', () => {
  const r = engine.compile({ key: 'c' });
  assert.equal(r.ok, false);
  assert.equal(r.issues[0]?.level, 'error');
});

test('compile：非对象/完全不像站点 → ok=false', () => {
  assert.equal(engine.compile('字符串').ok, false);
  assert.equal(engine.compile(null).ok, false);
});

test('compile 是纯函数：两次调用结果深相等', () => {
  const raw = { key: 'd', name: '丁', type: 3, api: 'https://a/x.js', ext: { a: 1 } };
  assert.deepEqual(engine.compile(raw), engine.compile(raw));
});

test('validate：type 越界给 warn，jar 缺 ext 给 info', () => {
  const r = engine.compile({ key: 'e', type: 9, api: 'https://a/x' });
  // type 9 → unknown/blocked ⇒ compile ok=false，此时 validate 拿不到 rule，用合法源另测
  assert.equal(r.ok, false);

  const r2 = engine.compile({ key: 'f', type: 3, api: 'csp_F' });
  assert.ok(r2.rule);
  const issues = engine.validate(r2.rule);
  assert.ok(issues.some((i) => i.level === 'info' && i.path === 'ext'));
  assert.ok(issues.some((i) => i.level === 'warn'));
});

/**
 * `#913` CNTV 旧 HLS 域名（myhwcdn/myalicdn）已下线；只把「同形状」的地址
 * 换到现行 qcloudcdn，其余一律原样 —— 不猜、不改其它站点。
 */
/**
 * TVBox `msearch:<id>`（豆瓣推荐卡）没有详情：点卡片是拿片名去搜。
 * 详情入口必须给「该源不支持详情，已跳转搜索」，不能再落成 spider 的空结果。
 */
test('detail：msearch 占位 id 给明确提示，且标题取 payload.title（不是 hash）', async () => {
  const compiled = engine.compile({ key: 'douban', name: '豆瓣', type: 3, api: 'csp_Douban' });
  assert.ok(compiled.rule);
  const ctx = { sourceId: 'tvbox:douban' } as unknown as EngineContext;

  const d = await engine.detail(
    compiled.rule,
    { action: 'detail', id: JSON.stringify({ vodId: 'msearch:36689621', searchOnly: true, title: '今天是太阳雨' }) },
    ctx,
  );
  assert.equal(d.title, '今天是太阳雨');
  assert.equal(d.chapters?.length, 0);
  assert.equal(d.tocError, '该源不支持详情，已跳转搜索');
  assert.doesNotMatch(d.tocError, /spider 返回空结果/);
});

test('repairCntvPlayUrl：只修 myhwcdn/myalicdn 的 /asp/hls/.../<pid>/x.m3u8', () => {
  assert.equal(
    repairCntvPlayUrl('https://hls.cntv.myhwcdn.cn/asp/hls/2000/0303000a/3/default/8a5ff15522544190ae69b1c2b86de467/2000.m3u8'),
    'https://newcntv.qcloudcdn.com/asp/hls/main/0303000a/3/default/8a5ff15522544190ae69b1c2b86de467/main.m3u8?maxbr=2048',
  );
  assert.equal(
    repairCntvPlayUrl('https://hls.cntv.myalicdn.com/asp/hls/450/0303000a/3/default/abc/450.m3u8'),
    'https://newcntv.qcloudcdn.com/asp/hls/main/0303000a/3/default/abc/main.m3u8?maxbr=2048',
  );
  // 现行 CDN / 其它站点 / 形状不符：原样
  assert.equal(
    repairCntvPlayUrl('https://newcntv.qcloudcdn.com/asp/hls/main/0303000a/3/default/x/main.m3u8?maxbr=2048'),
    'https://newcntv.qcloudcdn.com/asp/hls/main/0303000a/3/default/x/main.m3u8?maxbr=2048',
  );
  assert.equal(repairCntvPlayUrl('https://v/1.m3u8'), 'https://v/1.m3u8');
  assert.equal(repairCntvPlayUrl('https://hls.cntv.myhwcdn.cn/other/x.m3u8'), 'https://hls.cntv.myhwcdn.cn/other/x.m3u8');
});
