/**
 * `#921` 恢复时的分组合并回归。
 *
 * 线上表现：1029 本书 `group=8`，但 `book_groups` 没有 8 号组 ⇒ 全部显示「未分组」。
 * 根因是恢复路径只搬书、不按备份恢复分组（Legado 路径甚至完全不读 `bookGroup.json`）。
 *
 * 这里锁死两条规则：
 * 1. 有同名分组 ⇒ 并入本机分组（不改本机 id/组名）；
 * 2. 没有同名分组 ⇒ 按备份新建；书的掩码随之重映射。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { emptyBookGroup, emptyShelfBook, openUserStore, type UserDataStore } from '@yuedu/core';
import { applyFull, applyLegado, type ImportDeps, type ParsedLegadoArchive } from '../legado-backup';

async function memStore(): Promise<UserDataStore> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-groups-921-'));
  const { store } = await openUserStore({ dir, kind: 'json' });
  return store;
}

const deps: ImportDeps = {
  sources: {
    list: () => [],
    importRows: () => ({ inserted: 0, updated: 0, skipped: 0, failed: 0, results: [] }),
    persist: () => {},
  },
};

function legadoArchive(over: Partial<ParsedLegadoArchive>): ParsedLegadoArchive {
  return {
    files: new Map(),
    present: new Set(),
    unknownEntries: [],
    parseErrors: [],
    books: [],
    bookGroups: [],
    bookmarks: [],
    highlights: [],
    highlightRules: [],
    bookSources: [],
    rssSources: [],
    replaceRules: [],
    dictRules: [],
    httpTts: [],
    readRecords: [],
    searchHistory: [],
    txtTocRules: [],
    keyboardAssists: [],
    autoTasks: [],
    coverRules: [],
    servers: [],
    bookMemo: [],
    configXml: null,
    legacyBookSourceMap: false,
    ...over,
  };
}

test('#921 Legado 恢复：bookGroup.json 必须落库，书的 group 按新 id 重映射', async () => {
  const store = await memStore();
  await store.upsertBookGroup({ ...emptyBookGroup(4, 'TEST') });

  // 源必须存在，否则 applyLegado 按既定规则 skipSource（不是本用例要测的）
  const withSource: ImportDeps = {
    ...deps,
    sources: {
      ...deps.sources,
      list: () => [{ id: 'src-x', kind: 'legado', raw: { bookSourceUrl: 'https://x.test/', bookSourceName: 'X' } }],
    },
  };
  const archive = legadoArchive({
    bookGroups: [
      { groupId: 4, groupName: '待阅', order: 5 },
      { groupId: 8, groupName: 'SS', order: 11 },
    ],
    books: [{ bookUrl: '/book/1', name: '书甲', author: '作者', origin: 'https://x.test/', type: 8, group: 8 }],
  });

  const r = await applyLegado(archive, ['bookshelf'], store, withSource);
  assert.equal(r.groups.added, 2, '两个组都应新建（4 号被本机 TEST 占用 ⇒ 换新 id）');

  const groups = await store.listBookGroups();
  assert.equal(groups.find((g) => g.groupId === 4)?.groupName, 'TEST', '本机 4 号组不得被改名');
  const ss = groups.find((g) => g.groupName === 'SS');
  assert.equal(ss?.groupId, 8, 'SS 应沿用备份的 8');
  const books = await store.listBooks();
  assert.equal(books.length, 1);
  assert.equal(books[0]?.group, 8, '书必须真的落进 SS（而不是未分组）');
  assert.equal(books[0]?.origin, 'src-x');
});

test('#921 完整备份恢复：同名分组复用、无同名新建，书不落悬空位', async () => {
  const store = await memStore();
  await store.upsertBookGroup({ ...emptyBookGroup(2, '追更') }); // 本机同名但 id 不同

  const archive = {
    snapshot: {
      version: 1,
      exportedAt: 1,
      books: [
        { ...emptyShelfBook(), bookUrl: 'u://a', name: '甲', group: 1 }, // 备份「追更」=1
        { ...emptyShelfBook(), bookUrl: 'u://b', name: '乙', group: 8 }, // 备份「SS」=8
      ],
      bookGroups: [
        { groupId: 1, groupName: '追更', order: 1 },
        { groupId: 8, groupName: 'SS', order: 11 },
      ],
    },
    included: ['bookshelf' as const],
    legacy: false,
  };

  const r = await applyFull(archive as never, ['bookshelf'], store, deps);
  const counts = r.counts as { bookGroups: { kept: number; added: number } };
  assert.equal(counts.bookGroups.kept, 1);
  assert.equal(counts.bookGroups.added, 1);

  assert.equal((await store.getBook('u://a'))?.group, 2, '同名 1 → 本机 2');
  assert.equal((await store.getBook('u://b'))?.group, 8, '新建 SS(8)');
  assert.equal((await store.listBookGroups()).length, 2);
});
