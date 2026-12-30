/**
 * 模型归一化的用例。
 *
 * 重点：「识别判据必须排他」——`engine-maccms` 的 `detectCmsSource` 只要看到非空 `api`
 * 就认领（`cms-source.ts:206-220`），所以 tvbox 的判据必须**自己排除**别家主键，
 * 否则导入时一条 TVBox 站点会被 CMS 引擎抢走。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isTvBoxConfig, isTvBoxSite, normalizeConfig, normalizeSite } from './model';

test('isTvBoxConfig：sites 或 urls 都算，且要排除别家方言', () => {
  assert.equal(isTvBoxConfig({ sites: [] }), true);
  assert.equal(isTvBoxConfig({ urls: [{ url: 'a', name: 'A' }] }), true);
  assert.equal(isTvBoxConfig({ lives: [{ name: '直播', url: 'https://x/live.m3u' }] }), true, '`#914` lives-only 配置也算');
  assert.equal(isTvBoxConfig({ bookSourceUrl: 'x', sites: [] }), false, '含 Legado 主键不算');
  assert.equal(isTvBoxConfig({ feedUrl: 'x', sites: [] }), false, '含 RSS 主键不算');
  assert.equal(isTvBoxConfig({ apiUrl: 'x', sites: [] }), false, '含 CMS 主键不算');
  assert.equal(isTvBoxConfig({ foo: 1 }), false);
  assert.equal(isTvBoxConfig(null), false);
});

test('isTvBoxSite：必须有 type + 非空 api，且不含别家主键', () => {
  assert.equal(isTvBoxSite({ key: 'a', type: 3, api: 'csp_X' }), true);
  assert.equal(isTvBoxSite({ key: 'a', type: '1', api: 'https://x/api.php/provide/vod/' }), true);

  // 这才是关键：CMS 源也有 api，但它是「一份源」不是「一个站点」，不能被 tvbox 抢
  assert.equal(isTvBoxSite({ apiUrl: 'https://x/api.php/provide/vod/' }), false);
  assert.equal(isTvBoxSite({ api: 'https://x/y', type: 1 }), true, '有 type 才算站点');
  assert.equal(isTvBoxSite({ api: 'https://x/y' }), false, '缺 type 不算站点');
  assert.equal(isTvBoxSite({ type: 3, api: '' }), false, 'api 为空不算');
  assert.equal(isTvBoxSite({ bookSourceUrl: 'x', type: 3, api: 'a' }), false);
});

test('type 字符串要归一成数字（真实配置两种写法都有）', () => {
  const s = normalizeSite({ key: 'k', type: '1', api: 'https://a/api.php/provide/vod/' });
  assert.equal(s?.type, 1);
});

test('ext 是对象时必须序列化回字符串（spider 签名是 init(Context, String)）', () => {
  const s = normalizeSite({ key: 'k', type: 3, api: 'csp_X', ext: { site: 'https://a', n: 1 } });
  assert.equal(s?.ext, '{"site":"https://a","n":1}');
  // 字符串原样保留（可能根本不是 JSON，不能动）
  const s2 = normalizeSite({ key: 'k2', type: 3, api: 'csp_X', ext: 'weird:flag;1' });
  assert.equal(s2?.ext, 'weird:flag;1');
});

test('开关字段：0/1 与 "1"/"" 都要认，缺省按默认值', () => {
  const s = normalizeSite({ key: 'k', type: 3, api: 'a', searchable: 0, quickSearch: '1', hide: '0' });
  assert.equal(s?.searchable, false);
  assert.equal(s?.quickSearch, true);
  assert.equal(s?.hide, false);
  const d = normalizeSite({ key: 'k', type: 3, api: 'a' });
  assert.equal(d?.searchable, true, '缺省 searchable=true');
  assert.equal(d?.filterable, false, '缺省 filterable=false');
  assert.equal(d?.playerType, -1, '上游缺省 -1');
});

test('normalizeSite：既无 key 也无 api 直接不成形', () => {
  assert.equal(normalizeSite({ name: '只有名字' }), undefined);
  assert.equal(normalizeSite('not an object'), undefined);
  // 只有 key 也行（key 能当标识，api 后续分诊为 blocked）
  assert.equal(normalizeSite({ key: 'only-key' })?.key, 'only-key');
});

test('normalizeConfig：重复 key 以先出现者为准，且计数正确', () => {
  const cfg = normalizeConfig({
    name: '示例仓',
    notice: '仅供测试',
    version: '7.0',
    sites: [
      { key: 'a', name: 'A1', type: 1, api: 'https://a/api.php/provide/vod/' },
      { key: 'a', name: 'A2', type: 1, api: 'https://a/api.php/provide/vod/' },
      { key: 'b', name: 'B', type: 3, api: 'csp_B' },
    ],
    lives: ['http://x/live.txt', { name: '备用', type: '0', url: 'http://x/l2.txt', epg: 'http://x/epg' }],
    parses: [{ name: 'P', type: 1, url: 'https://jx/?url=' }],
    flags: ['qq', 'youku'],
    headers: [{ host: 'a.com', header: { Referer: 'https://a.com/' } }],
  });
  assert.equal(cfg.name, '示例仓');
  assert.equal(cfg.notice, '仅供测试');
  assert.equal(cfg.version, '7.0');
  assert.equal(cfg.sites.length, 2);
  assert.equal(cfg.sites[0]?.name, 'A1');
  assert.equal(cfg.lives.length, 2);
  assert.equal(cfg.lives[0]?.name, '直播源', '纯字符串要补默认名');
  assert.equal(cfg.lives[1]?.epg, 'http://x/epg');  assert.equal(cfg.parses[0]?.type, 1);
  assert.deepEqual(cfg.flags, ['qq', 'youku']);
  assert.equal(cfg.headers[0]?.header['Referer'], 'https://a.com/');
});

test('normalizeConfig：lives 保留 ua / logo / epg（`#914` 不再只留 url）', () => {
  const cfg = normalizeConfig({
    lives: [
      {
        name: '央视',
        type: '0',
        url: 'https://x/live.m3u',
        ua: 'okhttp/3.12.0',
        epg: 'https://x/epg.xml',
        logo: 'https://x/logo.png',
        warehouse: '某线路',
      },
    ],
  });
  assert.equal(cfg.lives.length, 1);
  assert.equal(cfg.lives[0]?.ua, 'okhttp/3.12.0');
  assert.equal(cfg.lives[0]?.logo, 'https://x/logo.png');
  assert.equal(cfg.lives[0]?.epg, 'https://x/epg.xml');
  assert.equal(cfg.lives[0]?.warehouse, '某线路', '合并后的配置再归一化时 warehouse 不能丢');
});

test('normalizeConfig：lives 的 EPG 兼容 epgUrl / epgurl，epg 优先（`#914`）', () => {
  const cfg = normalizeConfig({
    lives: [
      { name: 'A', url: 'https://x/a.m3u', epgUrl: 'https://x/a.xml' },
      { name: 'B', url: 'https://x/b.m3u', epgurl: 'https://x/b.xml' },
      { name: 'C', url: 'https://x/c.m3u', epg: 'https://x/c.xml', epgUrl: 'https://x/c2.xml' },
    ],
  });
  assert.equal(cfg.lives[0]?.epg, 'https://x/a.xml');
  assert.equal(cfg.lives[1]?.epg, 'https://x/b.xml');
  assert.equal(cfg.lives[2]?.epg, 'https://x/c.xml', '同时存在时 epg 优先');
});

test('normalizeConfig：sites 缺失时不炸，返回空站点的配置', () => {
  const cfg = normalizeConfig({ urls: [{ url: 'a', name: 'A' }] });
  assert.equal(cfg.sites.length, 0);
  assert.equal(cfg.name, '未命名配置');
});

test('warehouse 会写到派生站点上（多仓展开后的分组依据）', () => {
  const s = normalizeSite({ key: 'k', type: 1, api: 'https://a/' }, '无忧总线路');
  assert.equal(s?.warehouse, '无忧总线路');
});

/* ---------------- 全局 spider 继承（#891） ---------------- */

test('缺 jar 的 spider 站点继承配置顶层 spider', () => {
  const cfg = normalizeConfig({
    spider: 'https://cdn.test/main.jar;md5;abc',
    sites: [
      { key: 'a', name: 'A', type: 3, api: 'csp_One' },
      { key: 'b', name: 'B', type: 3, api: 'csp_Two', jar: 'https://cdn.test/b.jar' },
    ],
  });
  assert.equal(cfg.spider, 'https://cdn.test/main.jar;md5;abc');
  assert.equal(cfg.sites[0]?.jar, 'https://cdn.test/main.jar;md5;abc');
  assert.equal(cfg.sites[1]?.jar, 'https://cdn.test/b.jar', '自带 jar 不能被覆盖');
});

test('脚本运行时（.js/.py）不塞 jar', () => {
  const cfg = normalizeConfig({
    spider: 'https://cdn.test/main.jar',
    sites: [
      { key: 'js', name: 'JS', type: 3, api: './lib/drpy.min.js' },
      { key: 'py', name: 'PY', type: 3, api: './py/a.py' },
    ],
  });
  assert.equal(cfg.sites[0]?.jar, undefined);
  assert.equal(cfg.sites[1]?.jar, undefined);
});

test('非 type=3（CMS 源）不继承 spider', () => {
  const cfg = normalizeConfig({
    spider: 'https://cdn.test/main.jar',
    sites: [{ key: 'c', name: 'C', type: 1, api: 'https://cms.test/api.php/provide/vod/' }],
  });
  assert.equal(cfg.sites[0]?.jar, undefined);
});

test('没有全局 spider 时行为不变', () => {
  const cfg = normalizeConfig({ sites: [{ key: 'a', name: 'A', type: 3, api: 'csp_One' }] });
  assert.equal(cfg.spider, undefined);
  assert.equal(cfg.sites[0]?.jar, undefined);
});
