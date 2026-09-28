/**
 * 阶段 1.4（`#66`）**同步策略**的回归锁 —— `utils/server-sync.ts`。
 *
 * 为什么这些用例必须存在：策略的每一条都是**数据安全**约定（用户 2026-09-28 拍板），
 * 写错了不会报错，只会「静默丢数据」或「服务端旧数据覆盖新改动」。四种情形各锁一条：
 *  ① 服务端非空 ⇒ **服务端为准**（覆盖本地缓存）；
 *  ② 服务端空 + 本地有 ⇒ **一次性搬迁**（本地保留）；
 *  ③ 离线 ⇒ **保持本地、不抛错**；
 *  ④ 上次没推成功（pendingSync）⇒ **以本地为准重传**，且要删掉服务端多出来的。
 * 外加两条细节：`reconcile` 要删服务端多余项；非离线错误必须**照常抛**（不许静默兜底）。
 *
 * 运行：`pnpm --filter @yuedu/web test`
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { pull, reconcile, isOffline } from '../src/utils/server-sync';
import { UserDataError } from '../src/user-data';
import type { SyncPlan } from '../src/utils/server-sync';

/** 最小 localStorage 桩（Node 里没有） */
function fakeStorage() {
  const m = new Map<string, string>();
  const ls = {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: (i: number) => Array.from(m.keys())[i] ?? null,
    get length() {
      return m.size;
    },
  };
  (globalThis as { localStorage?: unknown }).localStorage = ls;
  return { ls, m };
}

interface Row {
  id: number;
  name: string;
}

/** 造一个受控的 plan：`server` 数组代表服务端的当前状态，写操作直接改它 */
function makePlan(server: Row[], opts: { offline?: boolean } = {}) {
  const calls: string[] = [];
  const boom = () => {
    if (opts.offline) throw new UserDataError('connect ECONNREFUSED', 0);
  };
  const plan: SyncPlan<Row> = {
    localKey: 'k',
    pendingKey: 'k-pending',
    async list() {
      calls.push('list');
      boom();
      return server.map((r) => ({ ...r }));
    },
    async put(item) {
      calls.push(`put:${item['id']}`);
      boom();
      const row = item as unknown as Row;
      const i = server.findIndex((r) => r.id === row.id);
      if (i >= 0) server[i] = row;
      else server.push(row);
    },
    async remove(id) {
      calls.push(`remove:${id}`);
      boom();
      const i = server.findIndex((r) => r.id === Number(id));
      if (i >= 0) server.splice(i, 1);
    },
    toRemote: (x) => ({ id: x.id, name: x.name }),
    idOf: (x) => String(x.id),
  };
  return { plan, calls };
}

test('① 服务端非空 ⇒ 以服务端为准（本地缓存被覆盖）', async () => {
  fakeStorage();
  const { plan } = makePlan([{ id: 1, name: '服务端' }, { id: 2, name: '服务端2' }]);
  const r = await pull(plan, [{ id: 9, name: '本地旧数据' }]);
  assert.equal(r.source, 'server');
  assert.deepEqual(r.items, [{ id: 1, name: '服务端' }, { id: 2, name: '服务端2' }]);
});

test('② 服务端空 + 本地有 ⇒ 一次性搬迁（本地保留，服务端被写入）', async () => {
  fakeStorage();
  const server: Row[] = [];
  const { plan } = makePlan(server);
  const local: Row[] = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
  const r = await pull(plan, local);
  assert.equal(r.source, 'migrated');
  assert.deepEqual(r.items, local, '搬迁后本地不变');
  assert.deepEqual(server, local, '服务端应被写入本地那份');
});

test('③ 离线 ⇒ 保持本地、不抛错（服务端没起是常态）', async () => {
  fakeStorage();
  const { plan } = makePlan([], { offline: true });
  const r = await pull(plan, [{ id: 1, name: 'A' }]);
  assert.equal(r.source, 'offline');
  assert.equal(r.items, null, '离线时返回 null ⇒ 调用方保持本地不动');
});

test('④ pendingSync ⇒ 以本地为准重传，并删掉服务端多出来的', async () => {
  const { ls } = fakeStorage();
  ls.setItem('k-pending', '1');
  const server: Row[] = [
    { id: 2, name: '服务端多出来的（应被删）' },
    { id: 1, name: '服务端旧值' },
  ];
  const { plan, calls } = makePlan(server);
  const r = await pull(plan, [{ id: 1, name: '本地新值' }]);
  assert.equal(r.source, 'resynced');
  assert.deepEqual(r.items, [{ id: 1, name: '本地新值' }]);
  assert.deepEqual(server, [{ id: 1, name: '本地新值' }], '本地为准：服务端被本地覆盖且多余项被删');
  assert.ok(calls.includes('remove:2'), `应删掉服务端多出来的 id=2，实际调用：${calls.join(',')}`);
  assert.equal(ls.getItem('k-pending'), null, '重传成功应清掉 pendingSync 标记');
});

test('reconcile：写入侧的「本地 + 推服务端」——put 全量 + 删多余', async () => {
  fakeStorage();
  const server: Row[] = [{ id: 5, name: '将被删' }];
  const { plan } = makePlan(server);
  const r = await reconcile(plan, [{ id: 1, name: 'A' }, { id: 2, name: 'B' }]);
  assert.deepEqual(r, { ok: true, offline: false });
  assert.deepEqual(server, [{ id: 1, name: 'A' }, { id: 2, name: 'B' }]);
});

test('reconcile：离线 ⇒ 返回 offline=true 并**留下 pendingSync**（不抛错）', async () => {
  const { ls } = fakeStorage();
  const { plan } = makePlan([], { offline: true });
  const r = await reconcile(plan, [{ id: 1, name: 'A' }]);
  assert.deepEqual(r, { ok: false, offline: true });
  assert.equal(ls.getItem('k-pending'), '1', '必须留标记，否则下一次启动会把本地改动丢掉');
});

test('reconcile：**非离线错误必须照常抛**（不许静默兜底 —— 铁律 3）', async () => {
  fakeStorage();
  const plan: SyncPlan<Row> = {
    localKey: 'k',
    pendingKey: 'k-pending',
    async list() {
      return [];
    },
    async put() {
      throw new UserDataError('GROUP_ID_REQUIRED', 400); // 4xx：请求本身有问题
    },
    async remove() {},
    toRemote: (x) => ({ id: x.id }),
    idOf: (x) => String(x.id),
  };
  await assert.rejects(() => reconcile(plan, [{ id: 1, name: 'A' }]), /GROUP_ID_REQUIRED/);
});

test('isOffline 只认 status=0（HTTP 报错不能当「服务端不可用」）', () => {
  assert.equal(isOffline(new UserDataError('x', 0)), true);
  assert.equal(isOffline(new UserDataError('x', 400)), false);
  assert.equal(isOffline(new Error('boom')), false);
});
