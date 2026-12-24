/**
 * `#833` 无限滚动的**纯逻辑基线**：滚动位置 + 章节边界 ⇒ 是否触发加载。
 *
 * 为什么先钉这一层：`infOnScroll` 的三个触发判据（顶部 200px、向下 1 屏提前量、
 * `armedUp` 必须先离开过顶部）原来埋在 `ReaderOverlay.vue` 的 DOM 回调里，jsdom 的几何是假的，
 * 搬 composable 时没法用「滚动一下看有没有加载」来回归。把判定抽成纯函数后：
 *  · 边界值（200 / 恰好一屏）可以逐个钉死；
 *  · 搬移只允许改「谁来调」，不允许改判定口径。
 *
 * 本文件**不碰 DOM**：只锁状态机输出。占位条与滚动位置恢复依赖真实排版（jsdom 的
 * `getBoundingClientRect` 恒为同一份假几何，前插后的 delta 恒 0），不在本基线范围内。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { infTriggerOf } from '../src/composables/useReaderInfinite';

const growth = 600;

test('顶部判定：必须先离开过顶部（armedUp），否则回到顶部不触发向上加载', () => {
  assert.deepEqual(
    infTriggerOf({ scrollTop: 0, scrollHeight: 2000, clientHeight: growth, hasPrev: false, hasNext: false, armedUp: false }),
    { loadPrev: false, loadNext: false },
  );
  assert.deepEqual(
    infTriggerOf({ scrollTop: 0, scrollHeight: 2000, clientHeight: growth, hasPrev: false, hasNext: false, armedUp: true }),
    { loadPrev: true, loadNext: false },
  );
});

test('顶部提前量：`scrollTop <= 200` 触发，201 不触发（边界含等号）', () => {
  const base = { scrollHeight: 4000, clientHeight: growth, hasPrev: false, hasNext: false, armedUp: true };
  assert.equal(infTriggerOf({ ...base, scrollTop: 200 }).loadPrev, true);
  assert.equal(infTriggerOf({ ...base, scrollTop: 201 }).loadPrev, false);
});

test('已有上一章 / 下一章时不再重复触发（拼接段已就位）', () => {
  const probe = { scrollTop: 0, scrollHeight: 2000, clientHeight: growth, armedUp: true };
  assert.deepEqual(infTriggerOf({ ...probe, hasPrev: true, hasNext: true }), { loadPrev: false, loadNext: false });
});

test('底部提前量：距底恰好 1 屏触发，超过 1 屏不触发', () => {
  // scrollHeight - scrollTop - clientHeight = 剩余可滚距离
  const at = (scrollTop: number) =>
    infTriggerOf({ scrollTop, scrollHeight: 2000, clientHeight: growth, hasPrev: true, hasNext: false, armedUp: false });
  assert.equal(at(800).loadNext, true, '剩余 600 = 1 屏 ⇒ 触发');
  assert.equal(at(799).loadNext, false, '剩余 601 > 1 屏 ⇒ 不触发');
  assert.equal(at(1400).loadNext, true, '已经到最底 ⇒ 触发');
});

test('向上加载与 armedUp 的判定顺序：先按当前 scrollTop 判定本拍是否触发', () => {
  // 从 300px 往回滚到 150px：这一拍 armedUp 已为真 ⇒ 触发（不要求再滚一次）
  assert.equal(
    infTriggerOf({ scrollTop: 150, scrollHeight: 4000, clientHeight: growth, hasPrev: false, hasNext: true, armedUp: true }).loadPrev,
    true,
  );
});
