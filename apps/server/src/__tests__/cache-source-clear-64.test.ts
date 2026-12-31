/**
 * R64（B4 **定点失效**）回归锁：改源 / 删源只清**该源**的图片缓存。
 *
 * 判据不是「给索引加一个 `sourceId` 字段」，而是**复用 key 的既有形状**
 * （`<sourceId>|<原始图片 URL>`，见 `routes/proxy/get.ts` 与 `sourceCacheKeyPrefix`）——
 * 加字段会出现「key 说 A、字段说 B」的双真相，这条用例就是防那件事。
 *
 * 三条：
 *  ① 只清该源：`s1` 的两条被清，`s2` 的一条还在，返回的 items/bytes 对得上；
 *  ② 前缀不误伤：`s1` 不能把 `s1x` 的缓存一起清（子串匹配是这里的经典坑）；
 *  ③ 清完要落盘：重开同一个目录，被清的不会「复活」，没被清的照常命中。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createCacheStore, sourceCacheKeyPrefix } from '../cache-store';

function tmpRoot(prefix: string): { root: string; dir: string; cfg: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return { root, dir: path.join(root, 'cache'), cfg: path.join(root, 'cache-config.json') };
}

/** 清理失败不判红（Windows 句柄）：与 `helpers/ctx` 同一口径 */
function cleanup(root: string): void {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {
    /* 交给系统临时目录回收 */
  }
}

test('R64 定点失效：只清该源的图片缓存，别的源一条不动', async () => {
  const { root, dir, cfg } = tmpRoot('yuedu-r64-cache-a-');
  try {
    const store = createCacheStore({ dir, configFile: cfg, persistDebounceMs: 0 });
    const p1 = sourceCacheKeyPrefix('s1');
    const p2 = sourceCacheKeyPrefix('s2');
    assert.equal(await store.put('cover', `${p1}http://x/1.jpg`, Buffer.from('aaa'), 'image/jpeg'), true);
    assert.equal(await store.put('image', `${p1}http://x/2.jpg`, Buffer.from('bbb'), 'image/jpeg'), true);
    assert.equal(await store.put('cover', `${p2}http://x/1.jpg`, Buffer.from('cccc'), 'image/jpeg'), true);

    const cleared = await store.clearSource('s1');
    assert.deepEqual(cleared, { items: 2, bytes: 6 }, '应清掉 s1 的两条（3 + 3 字节）');

    const stats = await store.stats();
    const cover = stats.categories.find((c) => c.key === 'cover');
    const image = stats.categories.find((c) => c.key === 'image');
    assert.equal(cover?.items, 1, 's2 的封面必须还在');
    assert.equal(image?.items, 0, 's1 的图片必须已清');
    await store.dispose();
  } finally {
    cleanup(root);
  }
});

test('R64 定点失效：前缀按「源 id + 竖线」精确匹配，不误伤 s1x', async () => {
  const { root, dir, cfg } = tmpRoot('yuedu-r64-cache-b-');
  try {
    const store = createCacheStore({ dir, configFile: cfg, persistDebounceMs: 0 });
    await store.put('cover', `${sourceCacheKeyPrefix('s1')}http://x/a.jpg`, Buffer.from('a'), 'image/jpeg');
    await store.put('cover', `${sourceCacheKeyPrefix('s1x')}http://x/a.jpg`, Buffer.from('bb'), 'image/jpeg');

    const cleared = await store.clearSource('s1');
    assert.deepEqual(cleared, { items: 1, bytes: 1 });

    const stats = await store.stats();
    assert.equal(stats.categories.find((c) => c.key === 'cover')?.items, 1, 's1x 的缓存不能被 s1 带走');
    await store.dispose();
  } finally {
    cleanup(root);
  }
});

test('R64 定点失效：清完立即落盘，重开目录不会「复活」', async () => {
  const { root, dir, cfg } = tmpRoot('yuedu-r64-cache-c-');
  try {
    const p1 = sourceCacheKeyPrefix('s1');
    const p2 = sourceCacheKeyPrefix('s2');
    const a = createCacheStore({ dir, configFile: cfg, persistDebounceMs: 0 });
    await a.put('cover', `${p1}k`, Buffer.from('gone'), 'image/jpeg');
    await a.put('cover', `${p2}k`, Buffer.from('keep'), 'image/jpeg');
    await a.clearSource('s1');
    await a.dispose();

    const b = createCacheStore({ dir, configFile: cfg, persistDebounceMs: 0 });
    await b.init();
    assert.equal(await b.get('cover', `${p1}k`), null, '被清的条目重启后不许复活');
    const hit = await b.get('cover', `${p2}k`);
    assert.equal(hit?.buf.toString(), 'keep', '没被清的条目重启后仍要命中');
    await b.dispose();
  } finally {
    cleanup(root);
  }
});
