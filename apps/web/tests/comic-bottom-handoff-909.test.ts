/**
 * `#909` 漫画连续阅读「触底才接续」的回归锁。
 *
 * 用户实测：读当前章时，正文才滚到约 2/3 就开始进入下一章（不是滚到底部才顺滑接续）。
 * 根因是连滚通路用「距底不足 1.2 屏」判提前切章 —— 对 3~3.6 屏高的长图正好落在 2/3。
 * 这里把「触底」与「交接带」都锁成纯函数，页面上任何 DOM 阈值都只能调这两个数。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  comicNearBottom,
  comicSeamReached,
  COMIC_BOTTOM_SCREENS,
} from '../src/utils/comic-scroll-anchor';

test('★ #909 长图滚到 2/3 不得判为触底（锁住「2/3 就进下一章」）', () => {
  const vh = 1000;
  const H = 3400; // 3.4 屏高：旧 1.2 屏口径会在这里提前命中
  const stAtTwoThirds = (H * 2) / 3 - vh; // 视口底部正好到整章 2/3
  assert.equal(comicNearBottom(stAtTwoThirds, H, vh), false);
  // 旧口径（1.2 屏）本会误触发 —— 记录 bug 的数值，防止有人改回去
  assert.equal(comicNearBottom(stAtTwoThirds, H, vh, 1.2), true);
});

test('#909 真·触底（remaining ≤ 2px）才允许切章', () => {
  const vh = 1000;
  const H = 3400;
  const maxScroll = H - vh;
  assert.equal(comicNearBottom(maxScroll, H, vh), true); // 铁底
  assert.equal(comicNearBottom(maxScroll - 2, H, vh), true); // 2px 容差
  assert.equal(comicNearBottom(maxScroll - 3, H, vh), false); // 还差 3px 不切
});

test('#909 预取窗口 = 距底不足 1 屏（与书籍 POS_BOTTOM_SCREENS 同口径）', () => {
  const vh = 1000;
  const H = 5000;
  assert.equal(COMIC_BOTTOM_SCREENS, 1);
  assert.equal(comicNearBottom(3000, H, vh, COMIC_BOTTOM_SCREENS), true); // 剩 1000
  assert.equal(comicNearBottom(2990, H, vh, COMIC_BOTTOM_SCREENS), false); // 剩 1010
});

test('★ #909 分隔条进入视口顶部交接带才算读到交界', () => {
  const vh = 1000;
  const H = 3000; // 3 屏高
  const stAtTwoThirds = (H * 2) / 3 - vh; // 1000
  const seamAtTwoThirds = H - (stAtTwoThirds + vh); // 1000：分隔条还在视口下方一屏
  assert.equal(comicSeamReached(seamAtTwoThirds, vh), false);
  // 滚到底：分隔条正好在视口顶部
  assert.equal(comicSeamReached(0, vh), true);
  // 带边界 120px（且不超过 1/4 视口）
  assert.equal(comicSeamReached(120, vh), true);
  assert.equal(comicSeamReached(121, vh), false);
  assert.equal(comicSeamReached(100, 400), true); // 小视口：band = 100
  assert.equal(comicSeamReached(101, 400), false);
});

test('#909 非法输入一律不触发', () => {
  assert.equal(comicNearBottom(Number.NaN, 3000, 1000), false);
  assert.equal(comicNearBottom(0, 3000, 0), false);
  assert.equal(comicNearBottom(0, 3000, Number.NaN), false);
  assert.equal(comicSeamReached(Number.NaN, 1000), false);
  assert.equal(comicSeamReached(0, Number.NaN), false);
});
