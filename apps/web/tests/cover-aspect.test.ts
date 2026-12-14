/**
 * 用户 2026-12-06「自动布局」的判据回归锁：封面实际朝向 → 布局。
 *
 * 值得锁的理由：判定错不是「报错」，而是**整页布局选错**（竖版海报被排成横屏卡片，
 * 16:10 裁切把海报上下切掉一截）——用户只能看到「图被切了」，看不出是哪一步算错。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LANDSCAPE_MIN_RATIO,
  __resetCoverAspect,
  coverAspect,
  looksLandscape,
  recordCoverAspect,
} from '../src/utils/cover-aspect';

test('记录与读取：宽高比按 w/h；非法尺寸忽略', () => {
  __resetCoverAspect();
  recordCoverAspect('a', 600, 900);           // 2:3 竖版
  recordCoverAspect('b', 1600, 900);          // 16:9 横版
  assert.ok(Math.abs((coverAspect('a') ?? 0) - 2 / 3) < 1e-6);
  assert.ok(Math.abs((coverAspect('b') ?? 0) - 16 / 9) < 1e-6);
  recordCoverAspect('c', 0, 100);
  assert.equal(coverAspect('c'), undefined);
  assert.equal(coverAspect('  b  '), coverAspect('b'), '首尾空白应归一');
});

test('未知封面返回 undefined（不能拿 1 当正方形兜底）', () => {
  __resetCoverAspect();
  assert.equal(coverAspect('nope'), undefined);
});

test('样本不足 3 张 ⇒ 不判为横版（避免首屏一两张横图就整页抖）', () => {
  __resetCoverAspect();
  recordCoverAspect('x1', 1600, 900);
  recordCoverAspect('x2', 1600, 900);
  assert.equal(looksLandscape(['x1', 'x2']), false);
});

test('横版占 60% 以上 ⇒ 横屏布局；否则多列', () => {
  __resetCoverAspect();
  for (const [u, w, h] of [['l1', 1600, 900], ['l2', 1920, 1080], ['l3', 1280, 720], ['p1', 600, 900]] as const) {
    recordCoverAspect(u, w, h);
  }
  assert.equal(looksLandscape(['l1', 'l2', 'l3', 'p1']), true, '3/4 横版应判横屏');

  __resetCoverAspect();
  for (const [u, w, h] of [['p1', 600, 900], ['p2', 600, 900], ['p3', 600, 900], ['l1', 1600, 900]] as const) {
    recordCoverAspect(u, w, h);
  }
  assert.equal(looksLandscape(['p1', 'p2', 'p3', 'l1']), false, '1/4 横版应仍用多列');
});

test('阈值边界：正好 1.15 算横版', () => {
  __resetCoverAspect();
  for (const u of ['e1', 'e2', 'e3']) recordCoverAspect(u, LANDSCAPE_MIN_RATIO * 1000, 1000);
  assert.equal(looksLandscape(['e1', 'e2', 'e3']), true);
});
