/**
 * `#1080` 段评补丁回归：函数收进引擎，源包升级覆盖 `jsLib` 也不会丢。
 *
 * 背景：`#1079` 把七猫的段评函数**追加进用户源 jsLib** —— 源一升级/重导入就被整段覆盖。
 * 现在改为求值时按源身份注入，本测试锁三件事：
 *  ① 命中判据（wtzw 域名 / 源名含「七猫」）；
 *  ② 源里已有同名函数时**不重复注入**（用户的实现优先）；
 *  ③ 注入的代码确实是那套段评函数（含气泡接口调用）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { hasReviewPatch, reviewPatchLib } from '../review-patches';

const QM = { bookSourceUrl: 'https://api-bc.wtzw.com', bookSourceName: '七猫[官方]v3.9.61' };

test('`#1080` 按源身份命中（域名 / 源名）', () => {
  assert.equal(hasReviewPatch(QM, 'getReviewSummary'), true);
  assert.equal(hasReviewPatch({ bookSourceUrl: 'https://api-bc.wtzw.com' }, 'getReviewDetail'), true);
  assert.equal(hasReviewPatch({ bookSourceName: '七猫[官方]' }, 'getReviewSummary'), true);
  assert.equal(hasReviewPatch({ bookSourceUrl: 'https://example.com' }, 'getReviewSummary'), false);
  assert.equal(hasReviewPatch(null, 'getReviewSummary'), false);
  // 只补这两个函数，不误伤其它能力
  assert.equal(hasReviewPatch(QM, 'getReviewReplies'), false);
});

test('`#1080` jsLib 里已有同名函数时不注入（用户实现优先）', () => {
  const lib = 'function getReviewSummary(){ return []; }';
  assert.equal(reviewPatchLib(QM, 'getReviewSummary', lib), lib);
});

test('`#1080` 缺函数时把补丁拼进本次 lib，且不写回源数据', () => {
  const out = String(reviewPatchLib(QM, 'getReviewSummary', '') ?? '');
  assert.match(out, /function getReviewSummary\(chapter, book\)/);
  assert.match(out, /qmC_ParagraphBubbles/);
  // 详情函数与统计在同一个补丁里（一次注入两用）
  assert.match(out, /function getReviewDetail\(chapter, book, paraIndex, paraData, page\)/);
  // 非命中源原样返回
  assert.equal(reviewPatchLib({ bookSourceUrl: 'https://example.com' }, 'getReviewSummary', 'x'), 'x');
});
