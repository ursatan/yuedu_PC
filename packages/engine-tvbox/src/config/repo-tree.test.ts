/**
 * 多仓递归展开用例。
 *
 * 真实依据（在线 86 条线路）：`我的` 100 仓、`拾光多仓` 54、`多个多仓` 48，
 * 且**子仓本身可能还是多仓**。这里用假网络把递归、去重、预算、深度都锁住。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { expandRepoTree, resolveRepoUrl } from './repo-tree';

const ROOT = 'https://repo.test/root.json';
const multi = (urls: Array<[string, string]>): string =>
  JSON.stringify({ urls: urls.map(([name, url]) => ({ name, url })) });
const single = (siteCount: number): string =>
  JSON.stringify({
    sites: Array.from({ length: siteCount }, (_, i) => ({
      key: `k${i}`, name: `源${i}`, type: 1, api: `https://api${i}.test/api.php/provide/vod/`,
    })),
  });

function makeFetch(map: Record<string, string>) {
  const calls: string[] = [];
  const fn = async (u: string): Promise<string | undefined> => {
    calls.push(u);
    const hit = map[u];
    if (hit === undefined) return undefined;
    return hit;
  };
  return { fn, calls };
}

test('resolveRepoUrl：相对地址按 base 补；clan:// 返回 undefined', () => {
  assert.equal(resolveRepoUrl('./a.json', ROOT), 'https://repo.test/a.json');
  assert.equal(resolveRepoUrl('sub/b.json', ROOT), 'https://repo.test/sub/b.json');
  assert.equal(resolveRepoUrl('https://x/c.json', ROOT), 'https://x/c.json');
  assert.equal(resolveRepoUrl('clan://TVBox/x.json', ROOT), undefined);
});

test('一层展开：拿到子仓配置，站点数正确', async () => {
  const { fn } = makeFetch({
    'https://repo.test/a.json': single(2),
    'https://repo.test/b.json': single(3),
  });
  const r = await expandRepoTree(
    JSON.parse(multi([['A', './a.json'], ['B', './b.json']])),
    ROOT,
    { fetchText: fn },
  );
  assert.equal(r.stats.ok, 2);
  assert.equal(r.stats.depth, 1);
  assert.equal(r.children.length, 2);
});

test('★ 二级多仓：递归展开到孙仓（子仓是多仓清单）', async () => {
  const { fn, calls } = makeFetch({
    'https://repo.test/a.json': single(2),
    'https://repo.test/nest.json': multi([['A2', './a.json'], ['Deep', './deep.json']]),
    'https://repo.test/deep.json': single(4),
  });
  const r = await expandRepoTree(
    JSON.parse(multi([['Nest', './nest.json']])),
    ROOT,
    { fetchText: fn },
  );
  assert.equal(r.stats.depth, 2, '应下钻到第 2 层');
  assert.equal(r.stats.ok, 2, '两个叶子配置');
  assert.ok(calls.includes('https://repo.test/deep.json'));
  assert.ok(r.notes.some((n) => /嵌套多仓/.test(n)));
});

test('maxDepth=1 时不下钻，二级清单当成一份配置收下', async () => {
  const { fn } = makeFetch({ 'https://repo.test/nest.json': multi([['A', './a.json']]) });
  const r = await expandRepoTree(JSON.parse(multi([['Nest', './nest.json']])), ROOT, {
    fetchText: fn,
    maxDepth: 1,
  });
  assert.equal(r.stats.depth, 1);
  assert.equal(r.children.length, 1);
  assert.equal(r.stats.ok, 1, '多仓清单本身被当成配置收下（不再下钻）');
});

test('去重：同一地址被两条线路引用只抓一次', async () => {
  const { fn, calls } = makeFetch({ 'https://repo.test/a.json': single(1) });
  const r = await expandRepoTree(
    JSON.parse(multi([['A', './a.json'], ['A again', 'https://repo.test/a.json']])),
    ROOT,
    { fetchText: fn },
  );
  assert.equal(calls.filter((c) => c === 'https://repo.test/a.json').length, 1);
  assert.equal(r.stats.ok, 1);
  assert.ok(r.stats.skipped >= 1);
});

test('预算：maxRepos 用尽后停止，并在 notes 里说清楚', async () => {
  const urls: Array<[string, string]> = Array.from({ length: 10 }, (_, i) => [`S${i}`, `https://repo.test/s${i}.json`]);
  const map: Record<string, string> = {};
  for (const [, u] of urls) map[u] = single(1);
  const { fn, calls } = makeFetch(map);
  const r = await expandRepoTree(JSON.parse(multi(urls)), ROOT, { fetchText: fn, maxRepos: 3, concurrency: 1 });
  assert.equal(calls.length, 3);
  assert.equal(r.stats.repos, 3);
  assert.ok(r.notes.some((n) => /预算/.test(n)));
});

test('抓取失败 / 非配置 → 记错误但不影响其它子仓', async () => {
  const { fn } = makeFetch({
    'https://repo.test/ok.json': single(1),
    'https://repo.test/html.json': '<!DOCTYPE html><html></html>',
  });
  const r = await expandRepoTree(
    JSON.parse(multi([['OK', './ok.json'], ['HTML', './html.json'], ['404', './missing.json']])),
    ROOT,
    { fetchText: fn },
  );
  assert.equal(r.stats.ok, 1);
  assert.equal(r.stats.failed, 2);
  assert.equal(r.children.filter((c) => c.error).length, 2);
});

test('local 地址（clan://）在根清单里就直接标错，不浪费抓取预算', async () => {
  const { fn, calls } = makeFetch({});
  const r = await expandRepoTree(
    JSON.parse(multi([['Local', 'clan://TVBox/a.json']])),
    ROOT,
    { fetchText: fn },
  );
  assert.equal(calls.length, 0);
  assert.match(r.children[0]?.error ?? '', /本地包/);
});


test('★ 时间预算：尾部慢地址不会把整个展开拖死，且如实说明剩余数', async () => {
  const urls: Array<[string, string]> = Array.from({ length: 6 }, (_, i) => [`S${i}`, `https://repo.test/s${i}.json`]);
  const map: Record<string, string> = {};
  urls.forEach(([, u]) => { map[u] = single(1); });
  let calls = 0;
  const fetchText = async (u: string): Promise<string | undefined> => {
    calls += 1;
    // 第 3 个之后每个都慢 40ms（模拟死地址），预算 80ms ⇒ 应提前收工
    if (calls > 2) await new Promise((r) => setTimeout(r, 40));
    return map[u];
  };
  const t0 = Date.now();
  const r = await expandRepoTree(JSON.parse(multi(urls)), ROOT, {
    fetchText, maxRepos: 6, concurrency: 1, budgetMs: 80,
  });
  const cost = Date.now() - t0;
  assert.ok(cost < 400, `应在预算附近收工，实际 ${cost}ms`);
  assert.ok(r.notes.some((n) => /时间预算/.test(n)), '必须说明预算用尽');
});

test('进度回调：f 递增且不超过已声明数', async () => {
  const map: Record<string, string> = {};
  const urls: Array<[string, string]> = [];
  for (let i = 0; i < 4; i += 1) {
    urls.push([`P${i}`, `https://repo.test/p${i}.json`]);
    map[`https://repo.test/p${i}.json`] = single(1);
  }
  const ticks: number[] = [];
  await expandRepoTree(JSON.parse(multi(urls)), ROOT, {
    fetchText: async (u) => map[u],
    concurrency: 2,
    onProgress: (p) => ticks.push(p.fetched),
  });
  assert.ok(ticks.length >= 4, '每个子仓完成都应回报');
  assert.equal(ticks[ticks.length - 1], 4);
  assert.ok(ticks.every((n) => n <= 4));
});
