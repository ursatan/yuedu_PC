/**
 * 用户数据存储的**异步落位槽**。
 *
 * ## 为什么需要这一层
 * `app.ts` 里 `openUserStore()` 是异步的（要动态探测 `node:sqlite`，缺了才回落 JSON），
 * 而 `dispose()` 跑在 `process.on('exit')` 里、**只有同步代码跑得完**。两件事撞在一起就有竞态：
 *
 *  · 正常情况：open 先落位，dispose 时槽里有 store ⇒ 同步关掉；
 *  · **open 落位前就 dispose**（启动即崩、`node --test` 收尾、桌面端秒退）：
 *    原实现 `if (userStoreRef) void userStoreRef.close()` 此时 ref 还是 `null` ⇒ **什么都不关**，
 *    等 open 落位后那个 sqlite 句柄再也没人关 ⇒ Windows 上库文件一直占着（目录 EBUSY）。
 *
 * ⇒ 槽记住「已释放」，迟到的落位当场自己 `closeSync()`。
 *
 * 抽成独立文件是为了让上面这条竞态能被单测**直接**钉住（见 `__tests__/user-store-slot.test.ts`），
 * 不必启动整个 `createApp()` 再抢时序。
 */

import type { UserDataStore } from '@yuedu/core';

export interface UserStoreSlot {
  /**
   * store 落位（`openUserStore()` resolve 时调用）。
   * 槽已释放 ⇒ 立刻同步关掉这个迟到的 store（否则句柄泄漏，见文件头注）。
   */
  attach(store: UserDataStore): void;
  /**
   * 释放槽（`dispose()` 时调用）：之后任何 `attach()` 都会自关。
   * 返回释放前已落位的 store（`null` = 还没打开过 / 已经释放过），由调用方在**原顺序位置**关它。
   */
  release(): UserDataStore | null;
}

export function createUserStoreSlot(): UserStoreSlot {
  let current: UserDataStore | null = null;
  let released = false;
  return {
    attach(store: UserDataStore): void {
      if (released) {
        store.closeSync();
        return;
      }
      current = store;
    },
    release(): UserDataStore | null {
      released = true;
      const store = current;
      current = null;
      return store;
    },
  };
}
