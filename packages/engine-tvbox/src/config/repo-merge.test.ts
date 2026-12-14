/**
 * 多仓合并用例。
 *
 * 真实背景（语料实测）：98 份配置 / 6775 条站点条目，去重后只有 654 个 —— **跨仓库重复 90.3%**。
 * 所以这里最关键的断言是「同一个站点在 3 个仓库里出现，合并后只剩 1 条」；
 * 同时要守住反面：「同 api 不同 key」是两条不同线路名，**不能**合并。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mergeRepoConfigs } from './repo-merge';

const A = {
  name: '甲仓',
  sites: [
    { key: 'k1', name: '甲-1', type: 1, api: 'https://a/api.php/provide/vod/' },
    { key: 'k2', name: '甲-2', type: 3, api: 'csp_X' },
  ],
  lives: [{ name: '央视', type: 0, url: 'http://a/live.txt' }],
  parses: [{ name: 'P1', type: 1, url: 'https://p/?url=' }],
  flags: ['qq'],
  headers: [{ host: 'a.com', header: { Referer: 'https://a.com/' } }],
};

const B = {
  name: '乙仓',
  sites: [
    // 与甲仓完全同一条（跨仓重复的典型形态）
    { key: 'k1', name: '甲-1（乙仓转载）', type: 1, api: 'https://a/api.php/provide/vod/' },
    { key: 'k3', name: '乙-3', type: 3, api: 'csp_Y' },
  ],
  lives: [{ name: '央视', type: 0, url: 'http://a/live.txt' }],
  parses: [{ name: 'P1', type: 1, url: 'https://p/?url=' }],
  flags: ['qq', 'youku'],
};

test('跨仓库重复的站点只留一条，且保留先出现的那个', () => {
  const r = mergeRepoConfigs([
    { name: '甲仓', config: A },
    { name: '乙仓', config: B },
  ]);
  assert.equal(r.stats.sites, 4);
  assert.equal(r.stats.unique, 3);
  assert.equal(r.stats.dup, 1);
  assert.equal(r.config.sites.length, 3);
  assert.equal(r.config.sites.find((s) => s.key === 'k1')?.warehouse, '甲仓', '保留先出现的那条');
});

test('同 api 不同 key 的两条都保留（不同线路名不能合并）', () => {
  const r = mergeRepoConfigs([
    {
      name: '仓',
      config: {
        sites: [
          { key: 'line-a', name: 'A 线', type: 1, api: 'https://a/api.php/provide/vod/' },
          { key: 'line-b', name: 'B 线', type: 1, api: 'https://a/api.php/provide/vod/' },
        ],
      },
    },
  ]);
  assert.equal(r.stats.unique, 2);
});

test('每个站点都打上 warehouse（源管理按仓库折叠要用）', () => {
  const r = mergeRepoConfigs([
    { name: '甲仓', config: A },
    { name: '乙仓', config: B },
  ]);
  assert.deepEqual(
    r.config.sites.map((s) => s.warehouse),
    ['甲仓', '甲仓', '乙仓'],
  );
});

test('lives / parses / flags / headers 去重后合并', () => {
  const r = mergeRepoConfigs([
    { name: '甲仓', config: A },
    { name: '乙仓', config: B },
  ]);
  assert.equal(r.config.lives.length, 1, '同一条直播源只留一条');
  assert.equal(r.config.parses.length, 1);
  assert.deepEqual(r.config.flags.sort(), ['qq', 'youku']);
  assert.equal(r.config.headers.length, 1);
});

test('子仓库失败不影响其它仓合并（12 个挂 1 个是常态）', () => {
  const r = mergeRepoConfigs([
    { name: '坏仓', error: 'HTTP 404' },
    { name: '空仓', config: { sites: [] } },
    { name: '甲仓', config: A },
  ]);
  assert.equal(r.stats.repos, 3);
  assert.equal(r.stats.ok, 1);
  assert.equal(r.stats.failed, 2);
  assert.equal(r.config.sites.length, 2);
  assert.equal(r.failed[0]?.name, '坏仓');
  assert.match(r.failed[1]?.error ?? '', /没有解析出任何站点/);
});

test('全部失败时返回空配置而不是抛错（上层据此给 note）', () => {
  const r = mergeRepoConfigs([{ name: '坏仓', error: '超时' }]);
  assert.equal(r.config.sites.length, 0);
  assert.equal(r.stats.ok, 0);
  assert.equal(r.stats.failed, 1);
  assert.equal(r.config.name, '多仓合并');
});

test('合并后的配置能直接 stringify 再归一（导入链路复用）', () => {
  const r = mergeRepoConfigs([{ name: '甲仓', config: A }]);
  const round = JSON.parse(JSON.stringify(r.config)) as { sites: Array<{ key: string }> };
  assert.equal(round.sites.length, 2);
});
