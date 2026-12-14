/**
 * `#919` TVBox 当前启用仓库台账 + 清理判据用例。
 *
 * 锁三件事：
 *  ① 指纹稳定（同内容同指纹、改一个字段就变）；
 *  ② 只清理「上一仓有、新一批没有、且未被改动」的源；
 *  ③ 台账能落盘重读、clear 后为空。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createTvboxActiveStore, sourceSignature, staleSourceIds, type ActiveTvboxRepo } from './tvbox-active';

test('sourceSignature：同内容稳定，改字段就变', () => {
  const a = { api: 'https://a.example/api', name: 'A' };
  assert.equal(sourceSignature(a), sourceSignature({ name: 'A', api: 'https://a.example/api' }));
  assert.notEqual(sourceSignature(a), sourceSignature({ ...a, name: 'B' }));
});

test('staleSourceIds：新一批仍含的、用户改过的、库里没有的都不删', () => {
  const prev: ActiveTvboxRepo = {
    subscriptionId: 's1',
    name: '影视仓',
    url: 'https://a.example/api.json',
    importedAt: 1,
    sources: [
      { id: 'keep-in-next', sig: 'sig1' },
      { id: 'removed-ok', sig: 'sig2' },
      { id: 'edited-by-user', sig: 'sig3' },
      { id: 'already-gone', sig: 'sig4' },
    ],
  };
  const nextIds = new Set(['keep-in-next']);
  const sigs = new Map<string, string>([
    ['removed-ok', 'sig2'],
    ['edited-by-user', 'sig-changed'],
  ]);
  const stale = staleSourceIds(prev, nextIds, (id) => sigs.get(id));
  assert.deepEqual(stale, ['removed-ok']);
});

test('staleSourceIds：没有上一仓台账时什么都不删', () => {
  assert.deepEqual(staleSourceIds(null, new Set(), () => 'x'), []);
});

test('台账落盘重读 / clear', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tvbox-active-'));
  try {
    const store = createTvboxActiveStore(dir);
    assert.equal(store.get(), null);
    store.set({
      subscriptionId: 's1',
      name: '影视仓',
      url: 'https://a.example/api.json',
      importedAt: 123,
      sources: [{ id: 'a', sig: 'sig' }],
    });
    const again = createTvboxActiveStore(dir).get();
    assert.equal(again?.name, '影视仓');
    assert.deepEqual(again?.sources, [{ id: 'a', sig: 'sig' }]);
    store.clear();
    assert.equal(store.get(), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
