/**
 * 分诊用例。
 *
 * 这是「一个源能不能跑」的唯一结论来源，判据错一条，用户就会在源管理页看到
 * 一个点了必报错的入口（或者反过来，一个明明能跑的源被标成不支持）。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { countTriage, triageSite } from './triage';

test('type 0 → CMS/XML，可直接跑（复用 maccms 引擎）', () => {
  const t = triageSite({ type: 0, api: 'https://a.com/api.php/provide/vod/' });
  assert.equal(t.runtime, 'cms');
  assert.equal(t.cmsFormat, 'xml');
  assert.equal(t.status, 'ready');
});

test('type 1 → CMS/JSON，可直接跑', () => {
  const t = triageSite({ type: 1, api: 'https://a.com/api.php/provide/vod/' });
  assert.equal(t.runtime, 'cms');
  assert.equal(t.cmsFormat, 'json');
  assert.equal(t.status, 'ready');
});

test('api 以 .js 结尾 → js（哪怕 type 写的是 3）', () => {
  const t = triageSite({ type: 3, api: 'https://a.com/spider/x.js' });
  assert.equal(t.runtime, 'js');
  assert.equal(t.status, 'planned');
});

test('api 带 .js? 查询串 → 仍然是 js', () => {
  assert.equal(triageSite({ type: 3, api: 'https://a.com/x.js?v=2' }).runtime, 'js');
});

test('api 含 .py → py', () => {
  assert.equal(triageSite({ type: 3, api: 'https://a.com/py/光速影视.py' }).runtime, 'py');
});

test('api 是裸类名 csp_Xxx → jar，并给出类名提示', () => {
  const t = triageSite({ type: 3, api: 'csp_XYQHiker' });
  assert.equal(t.runtime, 'jar');
  assert.equal(t.classHint, 'XYQHiker');
  assert.equal(t.status, 'planned');
});

test('api 是 jar 地址 → jar', () => {
  const t = triageSite({ type: 3, api: 'https://a.com/spider.jar' });
  assert.equal(t.runtime, 'jar');
  assert.equal(t.needsJar, true);
});

test('★ type=3 但 api 是可直连 HTTP CMS → cms（不能因为 type 就要求 jar）', () => {
  const t = triageSite({ type: 3, api: 'https://a.com/api.php/provide/vod/' });
  assert.equal(t.runtime, 'cms');
  assert.equal(t.status, 'ready');
  assert.equal(t.cmsFormat, 'json');
  assert.notEqual(t.needsJar, true);
  assert.match(t.reason, /无需 jar/);
});

test('type=4 的 HTTP 接口同样直连；地址带 xml/videolist 时按 XML', () => {
  assert.equal(triageSite({ type: 4, api: 'https://a.com/api.php/provide/vod/' }).runtime, 'cms');
  const xml = triageSite({ type: 4, api: 'https://a.com/api.php/provide/vod/?ac=videolist' });
  assert.equal(xml.runtime, 'cms');
  assert.equal(xml.cmsFormat, 'xml');
});

test('`#941` csp_*Guard → blocked：ARM 加固、PC 不支持（不再说成缺 jar）', () => {
  const t = triageSite({ type: 3, api: 'csp_DemoGuard' });
  assert.equal(t.runtime, 'jar');
  assert.equal(t.needsJar, true);
  assert.equal(t.status, 'blocked');
  assert.match(t.reason, /ARM 加固实现.*PC 不支持/);
  assert.doesNotMatch(t.reason, /需要 jar 但未提供|没有数据|该分类没有内容/);
});

test('clan:// / assets: 这类本地资源 → blocked（桌面端没有内置资源）', () => {
  const t = triageSite({ type: 3, api: 'clan://localhost/spider.jar' });
  assert.equal(t.runtime, 'local');
  assert.equal(t.status, 'blocked');
  assert.match(t.reason, /本地包/);
  // .js 例外：本地包内的 JS 规则能跑（C1/C2），不能和 jar 一起 blocked
  assert.equal(triageSite({ type: 3, api: 'assets://js/x.js' }).runtime, 'js');
});

test('★ clan:// 的 drpy 站点不再被误判 local（语料 433 个站点靠这条）', () => {
  const t = triageSite({
    type: 3,
    api: 'clan://TVBox/JS/lib/drpy2.min.js',
    ext: 'clan://TVBox/JS/js/虎牙直播.js',
  });
  assert.equal(t.runtime, 'js');
  assert.equal(t.flavor, 'drpy');
  assert.notEqual(t.status, 'blocked');

  // 但 clan:// 的 jar 仍然 blocked（没有 JVM 运行时）
  const j = triageSite({ type: 3, api: 'clan://localhost/spider.jar' });
  assert.equal(j.runtime, 'local');
  assert.equal(j.status, 'blocked');
});

test('api 为空 → blocked，且原因点名「api 为空」', () => {
  const t = triageSite({ type: 3, api: '  ' });
  assert.equal(t.status, 'blocked');
  assert.match(t.reason, /api 为空/);
});

test('type 0/1 但 api 不是 http → blocked 且带上类型，别让人以为是 jar 问题', () => {
  const t = triageSite({ type: 1, api: 'csp_Weird' });
  assert.equal(t.status, 'blocked');
  assert.match(t.reason, /type=1/);
});

test('本仓本地资产协议：localpy/localjar/localjs 各归各的运行时（都不算 blocked）', () => {
  const py = triageSite({ type: 3, api: 'localpy://a1b2c3/光速影视.py' });
  assert.equal(py.runtime, 'py');
  assert.equal(py.status, 'planned', '用户导入的本地文件是合法源，只是运行时未接');
  assert.match(py.reason, /本地/);

  assert.equal(triageSite({ type: 3, api: 'localjar://a1b2c3/spider.jar' }).runtime, 'jar');
  assert.equal(triageSite({ type: 3, api: 'localjs://a1b2c3/rule.js' }).runtime, 'js');
  // 本地资产不能被当成「别人的本地包」blocked 掉
  assert.notEqual(triageSite({ type: 3, api: 'localpy://h/x.py' }).status, 'blocked');
});

test('未知 type → blocked', () => {
  const t = triageSite({ type: 9, api: 'https://a.com/x' });
  assert.equal(t.runtime, 'unknown');
  assert.equal(t.status, 'blocked');
});

test('countTriage：计数相加等于总数，ready 只算 ready', () => {
  const c = countTriage([
    { type: 1, api: 'https://a/api.php/provide/vod/' },
    { type: 0, api: 'https://b/api.php/provide/vod/' },
    { type: 3, api: 'csp_A' },
    { type: 3, api: 'https://c/x.js' },
    { type: 3, api: 'https://d/x.py' },
    { type: 3, api: 'clan://localhost/x.jar' },
    { type: 7, api: 'https://e/x' },
  ]);
  assert.equal(c.total, 7);
  assert.equal(c.cms, 2);
  assert.equal(c.jar, 1);
  assert.equal(c.js, 1);
  assert.equal(c.py, 1);
  assert.equal(c.local, 1);
  assert.equal(c.unknown, 1);
  assert.equal(c.ready, 2, '只有两条 CMS 是 ready');
  const sum = c.cms + c.js + c.py + c.jar + c.local + c.unknown;
  assert.equal(sum, c.total, '各类相加必须等于总数（导入预览的计数口径）');
});
