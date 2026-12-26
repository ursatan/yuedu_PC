/**
 * R94（优化项 O2）：删除墓碑**增量拉取**的回归锁。
 *
 * 为什么需要：R93 之后的弱网首屏实测 `GET /api/user/books/deleted` **126.6 kB / 5.5 s**
 * （46 请求 / 798.7 kB 里最大的一笔），而它只用来「对齐前剔除陈旧副本」——全量重复拉没有价值。
 * 但**不能**延后到 mount 之后：`hydrateShelf` 必须先把陈旧副本剔掉再 `pull`，
 * 否则本地旧条目会被立即 PUT 回服务端 ⇒ 已删条目复活（`watch-history-delete` 锁的就是这条）。
 * 所以只能改增量：水位 = 上次**成功**拉取的「请求开始时刻」。
 *
 * 三条断言：
 *  ① 首次（无水位）⇒ 不带 `since`（全量，与改前逐字一致），且成功后写入水位；
 *  ② 再次 ⇒ 带 `since`，值等于上次请求开始时刻（不是完成时刻）；
 *  ③ 两次之间服务端新增删除 ⇒ 增量墓碑仍会被应用（本地陈旧条目被剔除），语义没退。
 */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { emptyShelfBook, encodeItemKey, type BookTombstone, type ShelfBook as ContractShelfBook } from '@yuedu/core/contract';
import { useReaderStore, type ShelfBook } from '../src/stores/reader';

/** Node 测试环境没有 localStorage；reader store 初始化会读它 */
const memory = new Map<string, string>();
(globalThis as { localStorage?: Storage }).localStorage = {
  get length() { return memory.size; },
  clear: () => memory.clear(),
  getItem: (k: string) => memory.get(k) ?? null,
  key: (i: number) => [...memory.keys()][i] ?? null,
  removeItem: (k: string) => { memory.delete(k); },
  setItem: (k: string, v: string) => { memory.set(k, String(v)); },
};

const SINCE_KEY = 'yuedu-shelf-tombstone-since';

interface FakeServer {
  books: ContractShelfBook[];
  deleted: BookTombstone[];
  /** 每次 `/books/deleted` 的完整 URL（含 query） */
  tombstoneCalls: string[];
}

/** 极简假服务端：只覆盖书架两条读路径 + 写入（照抄真实服务的 `since` 过滤） */
function installFakeServer(): FakeServer {
  const books: ContractShelfBook[] = [];
  const deleted: BookTombstone[] = [];
  const tombstoneCalls: string[] = [];
  const json = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) }) as Response;
  (globalThis as { fetch?: unknown }).fetch = async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), 'http://test.local');
    const method = (init?.method ?? 'GET').toUpperCase();
    const p = url.pathname.replace(/^\/api\/user/, '');
    if (p === '/books' && method === 'GET') return json(books);
    if (p === '/books/deleted' && method === 'GET') {
      tombstoneCalls.push(`${url.pathname}${url.search}`);
      const since = Number(url.searchParams.get('since') ?? 0);
      // 真实服务端：`listBookTombstones(since)` 只回 `deletedAt >= since` 的那些
      return json({ deleted: since > 0 ? deleted.filter((t) => t.deletedAt >= since) : deleted });
    }
    if (p === '/books' && method === 'PUT') return json({ ok: true });
    return json({ error: `unhandled ${method} ${p}` });
  };
  return { books, deleted, tombstoneCalls };
}

beforeEach(() => {
  memory.clear();
  setActivePinia(createPinia());
});

test('R94 ① 首次对齐：不带 since（全量），成功后写入水位', async () => {
  const server = installFakeServer();
  await useReaderStore().hydrateShelf();
  assert.equal(server.tombstoneCalls.length, 1);
  assert.equal(server.tombstoneCalls[0]?.includes('since='), false, '首次没有水位 ⇒ 必须全量（与改前一致）');
  const since = Number(memory.get(SINCE_KEY));
  assert.ok(Number.isFinite(since) && since > 0, `成功后必须写入水位，实得 ${memory.get(SINCE_KEY)}`);
});

test('R94 ② 第二次对齐：带 since，且水位是「上次请求开始时刻」而不是完成时刻', async () => {
  const server = installFakeServer();
  await useReaderStore().hydrateShelf();
  const firstSince = Number(memory.get(SINCE_KEY));
  await new Promise((r) => setTimeout(r, 20));
  await useReaderStore().hydrateShelf();
  assert.equal(server.tombstoneCalls.length, 2);
  const second = server.tombstoneCalls[1] ?? '';
  assert.match(second, /since=\d+/, `第二次必须带 since：${second}`);
  const got = Number(new URL(`http://t${second}`).searchParams.get('since'));
  assert.equal(got, firstSince, '本次 since 应等于上次写入的水位（开始时刻，宁可多拉一条）');
});

test('R94 ③ 两次之间服务端新增删除：增量墓碑照样剔除本地陈旧条目', async () => {
  const server = installFakeServer();
  await useReaderStore().hydrateShelf(); // 建立水位
  // 本地留一条陈旧副本（`key` 与墓碑的 `bookUrl = encodeItemKey(key)` 对应），
  // 服务端在「上一次水位之后」把它删了
  const stale = { key: 'b1', sourceId: 'testsrc', payload: { id: 'b1' }, title: '陈旧副本', kind: 'video', notShelf: true, updatedAt: 1 } as unknown as ShelfBook;
  memory.set('yuedu-bookshelf', JSON.stringify([stale]));
  setActivePinia(createPinia());
  server.deleted.push({ bookUrl: encodeItemKey('b1'), deletedAt: Date.now() + 1 });

  const r = useReaderStore();
  await r.hydrateShelf();

  assert.match(server.tombstoneCalls[1] ?? '', /since=\d+/, '第二次必须是增量请求');
  assert.deepEqual(r.shelf.map((b) => b.title), [], '增量墓碑必须把陈旧副本剔掉（否则它会被 PUT 回服务端复活）');
});
