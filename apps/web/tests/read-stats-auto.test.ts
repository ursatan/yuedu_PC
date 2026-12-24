/**
 * 「自动阅读 > 30s 计入时长」的边界锁（R12 Task 3，纯函数口径，不挂组件）。
 *
 * 口径（用户 2026-12-17 拍板）：
 *  · 以**一次连续自动翻页会话**为单位（开启 → 停止/切模式/切后台/关浮层）；
 *  · 会话跨度**严格大于 30s** ⇒ 整段计入（从开启时刻起算）；**≤ 30s ⇒ 0**；
 *  · 会话内**切章不重置**；
 *  · 标签页隐藏的时段不计（隐藏即结算，跨度按可见时间算）。
 *
 * ⚠️ 这份基线**先于实现**：它锁的是新口径，旧实现（自动翻页整段不计）必须在这里**红**，
 *    落地 commit 之后必须 6/6 绿。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AUTO_PAGE_COUNT_MIN_MS, settleAutoPageSession } from '../src/utils/read-stats-auto';

/** 任意固定起点（纯函数不读时钟，取值本身无意义） */
const T0 = 1_700_000_000_000;

test('1) 29s 会话 ⇒ 计入 0ms（量到了 29s，但没到门槛）', () => {
  const r = settleAutoPageSession(T0, T0 + 29_000);
  assert.equal(r.sessionMs, 29_000);
  assert.equal(r.countedMs, 0);
});

test('2) 30s 会话（整点）⇒ 计入 0ms（口径是「大于 30s」）', () => {
  const r = settleAutoPageSession(T0, T0 + 30_000);
  assert.equal(r.sessionMs, AUTO_PAGE_COUNT_MIN_MS);
  assert.equal(r.countedMs, 0);
});

test('3) 31s 会话 ⇒ 计入 31,000ms（整段，不是只算超过 30s 的 1s）', () => {
  const r = settleAutoPageSession(T0, T0 + 31_000);
  assert.equal(r.sessionMs, 31_000);
  assert.equal(r.countedMs, 31_000);
});

test('4) 两段独立会话（20s + 40s）⇒ 只计入 40s 那段', () => {
  // 两段之间是「停掉再开」：各自结算，短的一段不因另一段达标而被带上
  const first = settleAutoPageSession(T0, T0 + 20_000);
  const second = settleAutoPageSession(T0 + 120_000, T0 + 160_000);
  assert.equal(first.countedMs, 0);
  assert.equal(second.countedMs, 40_000);
  assert.equal(first.countedMs + second.countedMs, 40_000);
});

test('5) 会话中切章不拆会话（40s 跨章 ⇒ 计入 40,000ms）', () => {
  // 会话边界只由「开关 / 模式 / 隐藏 / 关闭浮层」决定 —— 切章不是入参，天然不重置
  const r = settleAutoPageSession(T0, T0 + 40_000);
  assert.equal(r.sessionMs, 40_000);
  assert.equal(r.countedMs, 40_000);
});

test('6) 会话中标签页隐藏 10s ⇒ 该 10s 不计（总时长按可见时间算）', () => {
  // 可见 0~40s（隐藏即结算）⇒ 40s 那段达标整段计入；隐藏的 10s 不产生会话；
  // 恢复后重新开启的 0.5s 是**新的短会话** ⇒ 0。合计 40,000ms（不是 50,500ms）。
  const visible = settleAutoPageSession(T0, T0 + 40_000);
  const afterHidden = settleAutoPageSession(T0 + 50_000, T0 + 50_500);
  assert.equal(visible.countedMs, 40_000);
  assert.equal(afterHidden.countedMs, 0);
  assert.equal(visible.countedMs + afterHidden.countedMs, 40_000);
});
