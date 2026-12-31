/**
 * `#910` 漫画连续阅读「接缝不跳」的回归锁。
 *
 * 真机 ②/③（本章标题接近浮层顶部就跳页、拖动滚动条到 2/3 突然跳图）的真因：
 * 交接时浏览器会先把 `scrollTop` 夹到新的 `maxScroll`（丢弃上方旧章 / 打开中间的 DOM 变矮），
 * 而旧补偿把「夹取量」当成用户自己滚了 ⇒ `comicAdoptDelta` 把该补的一整章又减一次。
 *
 * 这里锁住「补偿只认换 DOM 前的真实 scrollTop（`stAtSwap`）」，以及上翻交接/前插的纯函数。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  comicAdoptDelta,
  comicUpAdoptReached,
  comicPrependDelta,
  COMIC_UP_ADOPT_RATIO,
} from '../src/utils/comic-scroll-anchor';

test('★ #910 浏览器的 scrollTop 夹取不得被当成用户滚动', () => {
  const vh = 1000;
  const hOldPrev = 3400; // 更早的 prev 章（交接时被丢弃）
  const hCur = 3400; // 旧当前章（交接后变 prev）
  const hNext = 3400; // 下一章（交接后变当前）
  const beforeTop = 50; // 触发时：下一章分隔条在视口顶部 50px
  const stAtTrigger = hOldPrev + hCur - beforeTop; // 6750

  // 用户没有自己滚：换 DOM 前的 scrollTop 与触发时相同
  const stAtSwap = stAtTrigger;
  // 交接丢弃最上面的旧 prev ⇒ 文档变矮，浏览器先把 scrollTop 夹到新 maxScroll
  const maxScrollAfter = hCur + hNext - vh; // 5800
  const clamped = Math.min(stAtSwap, maxScrollAfter); // 5800
  // 新章分隔条的 content offset = hCur，量到的视口相对位置
  const afterTop = hCur - clamped; // -2400

  // 正确：userDelta 只算 stAtSwap - stAtTrigger（= 0）
  const userDelta = stAtSwap - stAtTrigger;
  const dy = comicAdoptDelta(beforeTop, afterTop, userDelta);
  assert.equal(dy, -2450);
  const finalSt = clamped + (dy ?? 0);
  assert.equal(hCur - finalSt, beforeTop, '补偿后分隔条必须回到触发时的 50px');

  // 旧写法：把夹取量当用户滚动 ⇒ 多减一次，分隔条被甩到视口以外
  const misreadUserDelta = clamped - stAtTrigger; // -950
  const badDy = comicAdoptDelta(beforeTop, afterTop, misreadUserDelta);
  assert.notEqual(badDy, dy);
  assert.notEqual(hCur - (clamped + (badDy ?? 0)), beforeTop);
});

test('★ #910 上翻交接：当前章分隔条到视口 40% 以下才接手', () => {
  const vh = 1000;
  assert.equal(COMIC_UP_ADOPT_RATIO, 0.4);
  assert.equal(comicUpAdoptReached(-200, vh), false); // 还在本章内
  assert.equal(comicUpAdoptReached(0, vh), false); // 刚到本章章首
  assert.equal(comicUpAdoptReached(399, vh), false); // 上一章占 39.9%
  assert.equal(comicUpAdoptReached(400, vh), true); // 上一章占 40%
  assert.equal(comicUpAdoptReached(900, vh), true);
});

test('#910 上翻交接：非法输入不触发', () => {
  assert.equal(comicUpAdoptReached(Number.NaN, 1000), false);
  assert.equal(comicUpAdoptReached(500, Number.NaN), false);
  assert.equal(comicUpAdoptReached(500, 0), false);
});

test('★ #910 前插上一章：补偿量 = 锚点被顶下多少就补多少', () => {
  // 当前章分隔条原本在视口顶部 10px；前插一整章 3400px 后变成 3410px
  assert.equal(comicPrependDelta(10, 3410), 3400);
  // 用户已滚到章内（分隔条在视口上方 -1200px）也一样成立
  assert.equal(comicPrependDelta(-1200, 2200), 3400);
  // <1px 视为无位移
  assert.equal(comicPrependDelta(20, 20.5), null);
});

test('#910 前插补偿：非法输入不动', () => {
  assert.equal(comicPrependDelta(Number.NaN, 100), null);
  assert.equal(comicPrependDelta(10, Number.NaN), null);
});
