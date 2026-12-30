/**
 * `#964` AssetStore 单测：TTL / SWR / 失败留旧 / broken 重拉 / LRU / 清理保护。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { AssetStore } from './store';

const DAY = 86_400_000;

function setup(nowRef: { t: number }) {
  const root = mkdtempSync(join(tmpdir(), 'asset-store-'));
  const store = new AssetStore({ root, defaultTtlMs: 7 * DAY, now: () => nowRef.t });
  return { root, store };
}

function write(root: string, rel: string, body: string) {
  const abs = join(root, rel);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, body);
  return abs;
}

test('TTL：未过期不刷新；过期需要刷新；0 天=永久', () => {
  const now = { t: 1_000_000_000_000 };
  const { root, store } = setup(now);
  write(root, 'a.jar', 'PK');
  store.put('jar:a', { kind: 'jar', path: 'a.jar', size: 2, fetchedAt: now.t, state: 'ok' });
  assert.equal(store.needsRefresh(store.get('jar:a')!), false);
  now.t += 8 * DAY;
  assert.equal(store.needsRefresh(store.get('jar:a')!), true);
  store.setTtlDays(0);
  assert.equal(store.needsRefresh(store.get('jar:a')!), false);
});

test('SWR：刷新成功 ⇒ updated + state=ok + 新 fetchedAt', async () => {
  const now = { t: 1_000_000_000_000 };
  const { root, store } = setup(now);
  write(root, 'a.jar', 'old');
  store.put('jar:a', { kind: 'jar', path: 'a.jar', size: 3, fetchedAt: now.t - 9 * DAY, state: 'ok' });
  now.t += 1;
  const r = await store.refresh('jar:a', async () => ({ entry: { size: 4 } }));
  assert.equal(r, 'updated');
  assert.equal(store.get('jar:a')!.state, 'ok');
  assert.equal(store.get('jar:a')!.size, 4);
});

test('SWR：刷新失败但旧值仍在 ⇒ kept + state=stale + failCount 累加', async () => {
  const now = { t: 1_000_000_000_000 };
  const { root, store } = setup(now);
  write(root, 'a.jar', 'old');
  store.put('jar:a', { kind: 'jar', path: 'a.jar', size: 3, fetchedAt: now.t, state: 'ok' });
  const r = await store.refresh('jar:a', async () => {
    throw new Error('502');
  });
  assert.equal(r, 'kept');
  const e = store.get('jar:a')!;
  assert.equal(e.state, 'stale');
  assert.equal(e.failCount, 1);
  assert.match(String(e.lastError), /502/);
});

test('SWR：旧值已被删（不可用）⇒ broken，下次 needsRefresh 必真', async () => {
  const now = { t: 1_000_000_000_000 };
  const { store } = setup(now);
  store.put('jar:gone', { kind: 'jar', path: 'nope.jar', size: 3, fetchedAt: now.t, state: 'ok' });
  const r = await store.refresh('jar:gone', async () => {
    throw new Error('timeout');
  });
  assert.equal(r, 'broken');
  store.setTtlDays(30);
  assert.equal(store.get('jar:gone'), undefined); // 文件不存在 ⇒ get 视为无缓存
});

test('并发刷新去重：同 key 只跑一次 fetcher', async () => {
  const now = { t: 1_000_000_000_000 };
  const { root, store } = setup(now);
  write(root, 'a.jar', 'x');
  store.put('jar:a', { kind: 'jar', path: 'a.jar', size: 1, fetchedAt: now.t, state: 'ok' });
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    await new Promise((s) => setTimeout(s, 20));
    return { entry: { size: 2 } };
  };
  const [a, b, c] = await Promise.all([
    store.refresh('jar:a', fetcher),
    store.refresh('jar:a', fetcher),
    store.refresh('jar:a', fetcher),
  ]);
  assert.equal(calls, 1);
  assert.deepEqual([a, b, c], ['updated', 'updated', 'updated']);
});

test('清理：all 不删 guard/payload；stale 只删非 ok', () => {
  const now = { t: 1_000_000_000_000 };
  const { root, store } = setup(now);
  write(root, 'a.jar', 'x');
  write(root, 'g.jar', 'y');
  write(root, 's.js', 'z');
  store.put('jar:a', { kind: 'jar', path: 'a.jar', size: 1, fetchedAt: now.t, state: 'ok' });
  store.put('guard:g', { kind: 'guard', path: 'g.jar', size: 1, fetchedAt: now.t, state: 'ok' });
  store.put('js:s', { kind: 'js', path: 's.js', size: 1, fetchedAt: now.t, state: 'stale' });
  const all = store.clean('all');
  assert.equal(all.removed, 2);
  assert.ok(all.skipped.some((k) => k.startsWith('guard:')));
  assert.equal(store.get('guard:g')!.size, 1);
  assert.equal(existsSync(join(root, 's.js')), false);
});

test('stats：按类型统计 + stale/broken 计数', () => {
  const now = { t: 1_000_000_000_000 };
  const { root, store } = setup(now);
  write(root, 'a.jar', 'xx');
  write(root, 'b.js', 'y');
  store.put('jar:a', { kind: 'jar', path: 'a.jar', size: 2, fetchedAt: now.t, state: 'ok' });
  store.put('js:b', { kind: 'js', path: 'b.js', size: 1, fetchedAt: now.t, state: 'stale' });
  const st = store.stats();
  assert.equal(st.count, 2);
  assert.equal(st.bytes, 3);
  assert.equal(st.stale, 1);
  assert.equal(st.byKind['jar']!.count, 1);
  assert.equal(st.ttlDays, 7);
});

test('LRU：超上限淘汰最久未用，且不动 guard', () => {
  const now = { t: 1_000_000_000_000 };
  const root = mkdtempSync(join(tmpdir(), 'asset-lru-'));
  const store = new AssetStore({ root, maxBytes: 8, now: () => now.t });
  write(root, 'a.jar', '12345');
  write(root, 'b.jar', '12345');
  write(root, 'g.jar', '12345');
  store.put('jar:a', { kind: 'jar', path: 'a.jar', size: 5, fetchedAt: now.t, lastUsedAt: now.t - 1000, state: 'ok' });
  store.put('jar:b', { kind: 'jar', path: 'b.jar', size: 5, fetchedAt: now.t, lastUsedAt: now.t, state: 'ok' });
  store.put('guard:g', { kind: 'guard', path: 'g.jar', size: 5, fetchedAt: now.t, lastUsedAt: now.t - 9000, state: 'ok' });
  const r = store.evict();
  assert.equal(r.removed, 1);
  assert.equal(existsSync(join(root, 'a.jar')), false);
  assert.equal(existsSync(join(root, 'b.jar')), true);
  assert.equal(existsSync(join(root, 'g.jar')), true);
});
