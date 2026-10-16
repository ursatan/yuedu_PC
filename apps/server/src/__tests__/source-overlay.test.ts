/**
 * `#303`（D9 方案 A）覆盖层分块 + `.bak` 备份机制：
 *  ① 小库（≤1000）走单文件，且每次落盘前把旧内容复制成 `.bak`；
 *  ② 大库（>1000）自动分块到 `imported-sources-<i>.json`，主文件只留元数据；
 *  ③ 读回（新实例）按序扫块合并，与写数一致（Map 按 id 去重）；
 *  ④ 库缩回阈值内 → 旧分块文件被清掉、回到单文件；
 *  ⑤ kv 文件存储 flush 前同样留 `.bak`（防抖窗口被杀也不丢上一版，#238 教训）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineHub } from '@yuedu/facade';
import { SourceOverlay } from '../source-overlay';
import { createFileKeyValueStore } from '@yuedu/core';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 造一个带 n 个「用户源」的 hub 桩（SourceOverlay 只用到 sources.get/has、removeSource、importSource、setSourceState） */
function makeHub(n: number): { hub: EngineHub; map: Map<string, Record<string, unknown>> } {
  const map = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < n; i++) {
    const id = `user-src-${i}`;
    map.set(id, {
      id,
      kind: 'legado',
      name: `源${i}`,
      raw: { i },
      state: { enabled: true, searchEnabled: true, exploreEnabled: true },
      addedAt: 1,
    });
  }
  const hub = {
    sources: { get: (id: string) => map.get(id), has: (id: string) => map.has(id) },
    removeSource: (id: string) => map.delete(id),
    importSource: () => undefined,
    setSourceState: () => true,
  } as unknown as EngineHub;
  return { hub, map };
}

test('#303 小库：单文件落盘，第二次起产生 .bak', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu303a-'));
  const file = join(dir, 'imported-sources.json');
  const { hub, map } = makeHub(3);
  const ov = new SourceOverlay(file, hub, () => false);
  for (const id of map.keys()) ov.remember(id);

  ov.persist();
  await ov.whenIdle();
  assert.ok(existsSync(file));
  assert.ok(!existsSync(file + '.bak'), '首次写没有旧内容，不应有 .bak');

  const j1 = JSON.parse(readFileSync(file, 'utf-8'));
  assert.equal(j1.sources.length, 3);
  assert.ok(!j1.chunked, '小库不分块');

  ov.persist();
  await ov.whenIdle();
  assert.ok(existsSync(file + '.bak'), '第二次写必须留 .bak');
  const bak = JSON.parse(readFileSync(file + '.bak', 'utf-8'));
  assert.equal(bak.sources.length, 3, '.bak 是上一版内容');
});

test('#303 大库（1200）：自动分块，主文件只留元数据', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu303b-'));
  const file = join(dir, 'imported-sources.json');
  const { hub, map } = makeHub(1200);
  const ov = new SourceOverlay(file, hub, () => false);
  for (const id of map.keys()) ov.remember(id);

  ov.persist();
  await ov.whenIdle();

  const main = JSON.parse(readFileSync(file, 'utf-8'));
  assert.equal(main.chunked.count, 2, '1200 条 ⇒ 2 块');
  assert.equal(main.chunked.size, 1000);
  assert.equal(main.sources.length, 0, '主文件不再内联 sources');
  const c1 = JSON.parse(readFileSync(join(dir, 'imported-sources-1.json'), 'utf-8'));
  const c2 = JSON.parse(readFileSync(join(dir, 'imported-sources-2.json'), 'utf-8'));
  assert.equal(c1.sources.length, 1000);
  assert.equal(c2.sources.length, 200);

  // 读回：重启后 hub 里没有用户源（它们只活在 overlay）⇒ 全部重新 import
  const { hub: hub2 } = makeHub(0);
  const ov2 = new SourceOverlay(file, hub2, () => false);
  const restored = ov2.apply();
  assert.equal(restored.restored, 1200);
});

test('#303 库缩回阈值内：旧分块被清、回到单文件', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu303c-'));
  const file = join(dir, 'imported-sources.json');
  const { hub, map } = makeHub(1200);
  const ov = new SourceOverlay(file, hub, () => false);
  for (const id of map.keys()) ov.remember(id);
  ov.persist();
  await ov.whenIdle();
  assert.ok(existsSync(join(dir, 'imported-sources-2.json')));

  // 模拟删源：hub 里只剩 600 个（persist 只保留 hub 里还活着的）
  let n = 0;
  for (const id of [...map.keys()]) {
    if (++n > 600) map.delete(id);
  }
  ov.persist();
  await ov.whenIdle();

  assert.ok(!existsSync(join(dir, 'imported-sources-1.json')), '缩回单文件后分块全清');
  assert.ok(!existsSync(join(dir, 'imported-sources-2.json')));
  const main = JSON.parse(readFileSync(file, 'utf-8'));
  assert.equal(main.sources.length, 600);
  assert.ok(!main.chunked);
});

test('#303 分块 + 墓碑共存：删掉的文件源重启后仍被压住、用户源全部恢复', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu303d-'));
  const file = join(dir, 'imported-sources.json');
  // 1100 个用户源（user-src-*）+ 100 个文件源（fb-src-*）；isFileBacked 按 id 前缀区分
  const map = new Map<string, Record<string, unknown>>();
  const mkSrc = (id: string): Record<string, unknown> => ({
    id,
    kind: 'legado',
    name: id,
    raw: { id },
    state: { enabled: true, searchEnabled: true, exploreEnabled: true },
    addedAt: 1,
  });
  for (let i = 0; i < 1100; i++) map.set(`user-src-${i}`, mkSrc(`user-src-${i}`));
  for (let i = 0; i < 100; i++) map.set(`fb-src-${i}`, mkSrc(`fb-src-${i}`));
  const isFb = (id: string): boolean => id.startsWith('fb-src-');
  const mkHub = (m: Map<string, Record<string, unknown>>): EngineHub =>
    ({
      sources: { get: (id: string) => m.get(id), has: (id: string) => m.has(id) },
      removeSource: (id: string) => m.delete(id),
      importSource: () => undefined,
      setSourceState: () => true,
    }) as unknown as EngineHub;

  const ov = new SourceOverlay(file, mkHub(map), isFb);
  for (const id of map.keys()) ov.remember(id);
  // 删掉全部 100 个文件源：forget 对文件源记墓碑（用户源才是直接移出）
  for (let i = 0; i < 100; i++) {
    const id = `fb-src-${i}`;
    map.delete(id);
    ov.forget(id);
  }
  ov.persist();
  await ov.whenIdle();

  // 重启：loadDir 把 100 个文件源拉回来（用户源不在 hub —— 只活在 overlay）
  const map2 = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < 100; i++) map2.set(`fb-src-${i}`, mkSrc(`fb-src-${i}`));
  const ov2 = new SourceOverlay(file, mkHub(map2), isFb);
  const restored = ov2.apply();
  assert.equal(restored.tombstoned, 100, '墓碑把 100 个已删文件源压掉');
  assert.equal(restored.restored, 1100, '1100 个用户源全部恢复（文件源不进 overlay）');
});

test('#303 kv 文件存储 flush 前留 .bak', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu303e-'));
  const file = join(dir, 'kv.json');
  const store = createFileKeyValueStore(file);
  await store.set('k', 'v1');
  await sleep(450); // 过防抖窗口（300ms）
  assert.ok(existsSync(file));
  assert.ok(!existsSync(file + '.bak'), '首次 flush 无旧文件');

  await store.set('k', 'v2');
  await sleep(450);
  assert.equal(JSON.parse(readFileSync(file + '.bak', 'utf-8')).k, 'v1', '.bak 是上一版');
  assert.equal(JSON.parse(readFileSync(file, 'utf-8')).k, 'v2');
});
