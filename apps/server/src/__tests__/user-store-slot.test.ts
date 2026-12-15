/**
 * 用户数据存储「异步落位槽」的竞态契约（`user-store-slot.ts`）。
 *
 * ## 为什么要这条用例
 * `openUserStore()` 是异步的，`dispose()` 是同步的（`process.on('exit')`）。两者相对先后
 * 由**启动速度**决定 —— 于是有一条只在「open 还没落位就退出」时出现的路径：
 * 裸 ref 实现（`if (ref) void ref.close()`）此时 ref 是 `null`，**什么都不关**；
 * 等 open 落位后那个 sqlite 句柄再也没人关 ⇒ Windows 上库文件一直占着、临时目录删不掉。
 *
 * 这条路径在 Linux 上删文件永远成功（POSIX 允许删已打开的文件），**只能靠单测**钉住：
 * 用假 store 直接验「释放后才落位 ⇒ 立刻同步关掉」。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import type { UserDataStore } from '@yuedu/core';

import { createUserStoreSlot } from '../user-store-slot';

/** 只观察 `closeSync` 的假 store（本用例不碰任何真实存储） */
function fakeStore(): { store: UserDataStore; closes: () => number } {
  let closes = 0;
  const store = {
    kind: 'sqlite',
    dir: '/tmp/fake',
    closeSync(): void {
      closes += 1;
    },
    close(): Promise<void> {
      closes += 1;
      return Promise.resolve();
    },
  } as unknown as UserDataStore;
  return { store, closes: () => closes };
}

test('正常路径：先落位、后 dispose ⇒ release() 交出 store，由调用方在关库那一步关它', () => {
  const slot = createUserStoreSlot();
  const { store, closes } = fakeStore();
  slot.attach(store);
  assert.equal(closes(), 0, '落位本身不许关库（还在服务中）');

  const released = slot.release();
  assert.equal(released, store, 'release() 必须交出已落位的 store');
  assert.equal(closes(), 0, 'release() 只标记，不关 —— 关库在 dispose 的顺序位上做');
  released?.closeSync();
  assert.equal(closes(), 1);
});

test('★ 竞态：**dispose 先于 open 落位** ⇒ 迟到的 store 落位时立刻自己关掉', () => {
  const slot = createUserStoreSlot();
  assert.equal(slot.release(), null, '还没落位 ⇒ 交出 null（原实现在这里什么都关不掉）');

  const { store, closes } = fakeStore();
  slot.attach(store);
  assert.equal(closes(), 1, '迟到的 store 必须当场 closeSync（否则句柄泄漏到进程结束）');
});

test('幂等：重复 release() 只交出一次（SIGINT/SIGTERM/exit 三个信号都会调 dispose）', () => {
  const slot = createUserStoreSlot();
  const { store, closes } = fakeStore();
  slot.attach(store);
  assert.equal(slot.release(), store);
  assert.equal(slot.release(), null, '第二次 release() 不许再交同一个 store（会被关两次）');
  assert.equal(closes(), 0);
});

test('释放后再落位多个：每个迟到 store 都自关（open 只 resolve 一次，但契约必须确定）', () => {
  const slot = createUserStoreSlot();
  slot.release();
  const a = fakeStore();
  const b = fakeStore();
  slot.attach(a.store);
  slot.attach(b.store);
  assert.equal(a.closes(), 1);
  assert.equal(b.closes(), 1);
});
