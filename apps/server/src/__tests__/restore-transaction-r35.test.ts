/**
 * `#R35` Task 2：`applyFull()` 事务 + 恢复前快照（P0-02）的**故障注入**回归锁。
 *
 * 判据是「改前会坏、改后不会」，所以这里不测「代码长什么样」，只测三条可观察事实：
 *  ① 第 3 步（高亮写入）抛 `ENOSPC` ⇒ 返回 `{ ok:false, rolledBack:true, snapshot }`，
 *     `listBooks()` 与恢复前**逐条相等**、源表同样相等、`pre-restore-*.db` 存在；
 *  ② 正常恢复 ⇒ 数据与旧行为一致（书数），且快照只留 **1** 份；
 *  ③ 连续两次正常恢复 ⇒ 旧快照被清掉，仍只有 1 份。
 *
 * 用真 `openUserStore`（`node:sqlite`）+ 真 `VACUUM INTO`；故障点用 Proxy 包住 store 的
 * `upsertHighlight` 抛错（等价于磁盘写满，且不依赖平台/磁盘状态）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { emptyShelfBook, openUserStore, type UserDataStore } from '@yuedu/core';

import { applyFull, type ImportDeps, type FullArchive } from '../legado-backup';

const book = (bookUrl: string, name: string) => ({ ...emptyShelfBook(), bookUrl, name, type: 8 });

function fakeSources(): { rows: Array<{ id: string; kind: string; raw: Record<string, unknown> }>; deps: ImportDeps['sources'] } {
  const rows = [{ id: 'src-1', kind: 'legado', raw: { bookSourceUrl: 'https://old.test/' } }];
  return {
    rows,
    deps: {
      list: () => rows.map((r) => ({ ...r, raw: { ...r.raw } })),
      importRows: (incoming) => {
        // 覆盖同 identity 的行（与真实现同语义），保证「源表变了」是可观察的
        for (const r of incoming) {
          const url = String((r.raw as Record<string, unknown>)['bookSourceUrl'] ?? '');
          const hit = rows.findIndex((x) => String(x.raw['bookSourceUrl']) === url);
          const raw = { ...(r.raw as Record<string, unknown>) } as { bookSourceUrl: string };
          if (hit >= 0) rows[hit] = { id: String(r.id ?? rows[hit]!.id), kind: 'legado', raw };
          else rows.push({ id: String(r.id ?? `src-${rows.length + 1}`), kind: 'legado', raw });
        }
        return { inserted: incoming.length, updated: 0, skipped: 0, failed: 0, results: [] };
      },
      persist: () => {},
    },
  };
}

const archiveOf = (books: ReturnType<typeof book>[], highlight = false): FullArchive => ({
  snapshot: {
    version: 1,
    exportedAt: 1,
    books,
    ...(highlight ? { highlights: [{ time: 1, bookName: books[0]?.name ?? '甲', bookUrl: books[0]?.bookUrl ?? 'u://a', text: 'x' }] } : {}),
    included: [] as never,
  },
  included: ['bookshelf' as const],
  legacy: false,
  sources: {
    bookSources: [{ bookSourceUrl: 'https://old.test/', bookSourceName: '被备份覆盖的源' }],
    rssSources: [],
    cmsSources: [],
  },
});

const snaps = (dir: string): string[] => fs.readdirSync(dir).filter((f) => /^pre-restore-.*\.db$/.test(f));

async function sqliteStore(): Promise<{ store: UserDataStore; dir: string } | null> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r35-restore-'));
  const { store } = await openUserStore({ dir });
  return store.kind === 'sqlite' ? { store, dir } : null;
}

test('#R35 恢复事务：第 3 步 ENOSPC ⇒ 书/源逐条不变、有快照、rolledBack', async (t) => {
  const got = await sqliteStore();
  if (!got) return t.skip('本机无 node:sqlite');
  const { store, dir } = got;
  await store.upsertBook(book('u://keep', '保留书'));
  const beforeBooks = await store.listBooks();
  const beforeSources = fakeSources();
  const sourceSnapshot = JSON.parse(JSON.stringify(beforeSources.rows));

  // 故障注入：高亮写入（第 3 步）抛 ENOSPC
  const failing = new Proxy(store, {
    get(target, key, recv) {
      if (key === 'upsertHighlight') {
        return async () => {
          throw new Error('ENOSPC: no space left on device, write');
        };
      }
      const v = Reflect.get(target, key, recv) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  }) as UserDataStore;

  const r = await applyFull(archiveOf([book('u://a', '甲')], true), ['bookshelf', 'annotations', 'sources'], failing, {
    sources: beforeSources.deps,
  });

  assert.equal(r.ok, false, '必须返回失败形状而不是抛 500');
  assert.equal(r.rolledBack, true, '事务必须整体回滚');
  assert.equal(typeof r.snapshot, 'string');
  assert.equal(fs.existsSync(String(r.snapshot)), true, `快照必须存在：${String(r.snapshot)}`);
  assert.deepEqual(await store.listBooks(), beforeBooks, 'listBooks() 必须与恢复前逐条相等');
  assert.deepEqual(beforeSources.rows, sourceSnapshot, '源表必须与恢复前逐条相等（源导入排在五步之后）');
  assert.equal(snaps(dir).length, 1, '快照只留 1 份');
  await store.close();
});

test('#R35 恢复事务：正常恢复数据一致，快照只留 1 份（连续两次也只剩 1 份）', async (t) => {
  const got = await sqliteStore();
  if (!got) return t.skip('本机无 node:sqlite');
  const { store, dir } = got;
  await store.upsertBook(book('u://keep', '保留书'));

  const first = await applyFull(archiveOf([book('u://a', '甲')]), ['bookshelf', 'sources'], store, { sources: fakeSources().deps });
  assert.equal(first.ok, undefined, '成功路径仍是原来的 Rec（没有 ok 字段）');
  assert.equal((await store.listBooks()).length, 2, '备份书 + 原有书 = 2');
  assert.equal(snaps(dir).length, 1, '第一次恢复后留 1 份快照');

  const second = await applyFull(archiveOf([book('u://b', '乙')]), ['bookshelf'], store, { sources: fakeSources().deps });
  assert.equal(second.ok, undefined);
  assert.equal((await store.listBooks()).length, 3);
  assert.equal(snaps(dir).length, 1, '第二次恢复要清掉旧快照，仍只有 1 份');
  await store.close();
});
