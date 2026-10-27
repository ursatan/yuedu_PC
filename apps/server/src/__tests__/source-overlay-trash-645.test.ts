/**
 * `#645` 源回收站：**两种源删除后都必须可恢复**。
 *
 * 用户实测（2026-10-27）：「从源管理删除的源没有进回收站？恢复入口也没有了」。
 * 旧实现 `forget()` 对用户源是 `entries.delete(id)` —— 界面导入的源盘上没有文件，
 * raw 一丢就真的没了；且 `removed` 恒空 ⇒ 前端 `v-if` 把恢复入口整个藏起来。
 *
 * 本文件锁死四条语义：
 *  ① 用户源删除 → 进回收站（带 raw），重启（apply）不复活，`restoreSome` 用 raw 重新入库；
 *  ② 文件源删除 → 进回收站（fileBacked），重启压住，出栈后 loadDir 能拉回来；
 *  ③ `purgeSome` 才是真删：用户源 raw 丢弃、文件源进 `purged` 且不再出现在回收站；
 *  ④ 旧版文件（只有 `removed` 裸墓碑）读入后自动迁移成回收站条目。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EngineHub } from '@yuedu/facade';
import { SourceOverlay } from '../source-overlay';

/** hub 桩：`importSource` 会**真的**把源放进 map（旧 #303 桩是空操作，这里要验证恢复路径） */
function makeHub(): { hub: EngineHub; map: Map<string, Record<string, unknown>>; imported: string[] } {
  const map = new Map<string, Record<string, unknown>>();
  const imported: string[] = [];
  const mk = (id: string, raw: unknown): Record<string, unknown> => ({
    id, kind: 'legado', name: `名-${id}`, raw,
    state: { enabled: true, searchEnabled: true, exploreEnabled: true }, addedAt: 7,
  });
  const hub = {
    sources: {
      get: (id: string) => map.get(id),
      has: (id: string) => map.has(id),
    },
    removeSource: (id: string) => map.delete(id),
    importSource: (raw: unknown, opts: { id?: string } = {}) => {
      const id = opts.id ?? `derived-${JSON.stringify(raw).length}`;
      map.set(id, mk(id, raw));
      imported.push(id);
      return { id, kind: 'legado', state: { enabled: true, searchEnabled: true, exploreEnabled: true } };
    },
    setSourceState: () => true,
  } as unknown as EngineHub;
  return { hub, map, imported };
}

const RAW = { bookSourceUrl: 'https://t.example', bookSourceName: '测试源', ruleSearch: {} };

test('#645 ①：用户源删除 → 回收站（带 raw）→ 重启不复活 → 恢复后重新入库', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu645a-'));
  const file = join(dir, 'imported-sources.json');
  const { hub, map } = makeHub();
  const ov = new SourceOverlay(file, hub, () => false); // 无文件源
  hub.importSource(RAW, { id: 'user-a' });
  ov.remember('user-a');
  assert.ok(map.has('user-a'));

  // 删除：先 removeSource（index.ts 的真实顺序），再 forget
  map.delete('user-a');
  ov.forget('user-a', { kind: 'legado', name: '名-user-a', raw: RAW, addedAt: 7 });
  ov.persist();
  await ov.whenIdle();
  assert.ok(existsSync(file));

  const j = JSON.parse(readFileSync(file, 'utf-8')) as { trash?: Array<{ id: string; raw?: unknown }> };
  assert.equal(j.trash?.length, 1, 'trash 已落盘');
  assert.equal(j.trash?.[0]?.id, 'user-a');
  assert.deepEqual(j.trash?.[0]?.raw, RAW, '用户源必须连 raw 一起存');

  // 重启：apply 不应把已删除的用户源复活
  const { hub: hub2, map: map2 } = makeHub();
  const ov2 = new SourceOverlay(file, hub2, () => false);
  const r = ov2.apply();
  assert.equal(r.restored, 0, '已删除的用户源不能在启动时复活');
  assert.ok(!map2.has('user-a'));

  // 恢复：用 raw 重新入库 + remember（否则下次重启又没了）
  const n = ov2.restoreSome(['user-a']);
  assert.equal(n, 1);
  assert.ok(map2.has('user-a'), '恢复 = 重新 importSource');
  assert.equal(JSON.stringify(map2.get('user-a')?.raw), JSON.stringify(RAW));
  assert.equal(ov2.trashList().length, 0, '恢复后出回收站');
});

test('#645 ②：文件源删除 → 回收站（fileBacked）→ 重启压住 → 出栈后可拉回', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu645b-'));
  const file = join(dir, 'imported-sources.json');
  const { hub, map } = makeHub();
  const ov = new SourceOverlay(file, hub, (id) => id.startsWith('fb-'));
  hub.importSource(RAW, { id: 'fb-a' });
  ov.remember('fb-a');

  map.delete('fb-a');
  ov.forget('fb-a', { kind: 'legado', name: '名-fb-a' });
  ov.persist();
  await ov.whenIdle();
  const j = JSON.parse(readFileSync(file, 'utf-8')) as {
    trash?: Array<{ id: string; fileBacked: boolean; raw?: unknown }>;
    removed?: string[];
  };
  assert.equal(j.trash?.[0]?.fileBacked, true);
  assert.deepEqual(j.removed, ['fb-a'], '旧版 removed 字段仍要写出（旧程序也能压住）');
  assert.equal(j.trash?.[0]?.raw, undefined, '文件源不存 raw（文件在磁盘上）');

  // 重启：loadDir 会把文件源拉回来（模拟），apply 的墓碑必须把它压住
  const { hub: hub2, map: map2 } = makeHub();
  hub2.importSource(RAW, { id: 'fb-a' });
  const ov2 = new SourceOverlay(file, hub2, (id) => id.startsWith('fb-'));
  const r = ov2.apply();
  assert.equal(r.tombstoned, 1, '回收站里的文件源在启动时压住');
  assert.ok(!map2.has('fb-a'));

  // 恢复：出栈 → 调用方 loadDir 拉回（这里手动模拟）
  assert.equal(ov2.restoreSome(['fb-a']), 1);
  assert.equal(ov2.trashList().length, 0);
  hub2.importSource(RAW, { id: 'fb-a' });
  assert.ok(map2.has('fb-a'), 'loadDir 拉回后源可用');
});

test('#645 ③：purgeSome 才是真删 —— 用户源 raw 丢弃；文件源进 purged 不再出现在回收站', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu645c-'));
  const file = join(dir, 'imported-sources.json');
  const { hub } = makeHub();
  const ov = new SourceOverlay(file, hub, (id) => id.startsWith('fb-'));
  // 两个都已删除、在回收站里
  ov.forget('user-x', { kind: 'legado', name: '用户源X', raw: RAW });
  ov.forget('fb-y', { kind: 'legado', name: '文件源Y' });

  assert.equal(ov.purgeSome(['user-x', 'fb-y', '不存在的']), 2);
  assert.equal(ov.trashList().length, 0, '回收站清空');
  ov.persist();
  await ov.whenIdle();
  const j = JSON.parse(readFileSync(file, 'utf-8')) as { trash?: unknown[]; purged?: string[]; removed?: string[] };
  assert.equal(j.trash?.length, 0);
  assert.deepEqual(j.purged, ['fb-y'], '只有文件源进 purged（用户源 raw 已直接丢弃）');
  assert.deepEqual(j.removed, ['fb-y'], '旧版 removed 仍能看到被压住的文件源');
});

test('#645 ④：旧版文件（只有 removed 裸墓碑）自动迁移成回收站条目', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu645d-'));
  const file = join(dir, 'imported-sources.json');
  writeFileSync(file, JSON.stringify({ version: 1, sources: [], removed: ['old-fb-1', 'old-fb-2'], states: {} }));
  const { hub } = makeHub();
  const ov = new SourceOverlay(file, hub, () => true);
  const list = ov.trashList();
  assert.equal(list.length, 2);
  assert.ok(list.every((t) => t.fileBacked));
  assert.ok(ov.removedIds().includes('old-fb-1'));
});

test('#645 ⑤：恢复失败（raw 编译不过）→ 条目放回回收站，不白丢', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu645e-'));
  const file = join(dir, 'imported-sources.json');
  const map = new Map<string, Record<string, unknown>>();
  const throwing = {
    sources: {
      get: (id: string) => map.get(id),
      has: (id: string) => map.has(id),
    },
    removeSource: (id: string) => map.delete(id),
    importSource: () => {
      throw new Error('RULE_PARSE');
    },
    setSourceState: () => true,
  } as unknown as EngineHub;
  const ov = new SourceOverlay(file, throwing, () => false);
  ov.forget('bad-src', { kind: 'legado', name: '坏源', raw: { broken: true } });
  assert.equal(ov.restoreSome(['bad-src']), 0, '恢复失败不计入成功数');
  const list = ov.trashList();
  assert.equal(list.length, 1, '条目必须放回回收站');
  assert.equal(list[0]?.id, 'bad-src');
});

test('#645 ⑥：重新导入同 id 的源 = 出回收站（不重复占位）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu645f-'));
  const file = join(dir, 'imported-sources.json');
  const { hub, map } = makeHub();
  const ov = new SourceOverlay(file, hub, () => false);
  map.delete('user-a');
  ov.forget('user-a', { kind: 'legado', name: '名-user-a', raw: RAW });
  assert.equal(ov.trashList().length, 1);
  // 用户重新导入同一份
  hub.importSource(RAW, { id: 'user-a' });
  ov.remember('user-a');
  assert.equal(ov.trashList().length, 0, '重新导入 = 取消删除');
  ov.persist();
  await ov.whenIdle();
  const j = JSON.parse(readFileSync(file, 'utf-8')) as { trash?: unknown[] };
  assert.equal(j.trash?.length, 0);
});
