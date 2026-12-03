/**
 * `#907` 漫画三章交界处「莫名跳跃」的回归锁。
 *
 * 用户真机两次反馈：
 *  ① 第 4 章读到末尾，刚进第 5 章时突然跳到第 5 章中部（错锚点，`beforeTop ≈ 0`）；
 *  ② 第 2 章滚向第 3 章时，突然跳到第 4 章（合法的大负补偿被 1.5 屏上限误杀）。
 *
 * ②的场景必须锁住：adopt(1) 会丢弃 DOM 顶部的旧 prev 章，补偿量 = `-height(prev)`，
 * 条漫一整章常远超一屏 —— 它不是「错锚点」，不能按屏数丢弃。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comicAdoptDelta } from '../src/utils/comic-scroll-anchor';

test('#907 正常交接：补偿 = 锚点前后相对视口的位移', () => {
  // 换 DOM 前第 5 章分隔条在视口下方 20px；换完后它被旧章顶到 620px
  assert.equal(comicAdoptDelta(20, 620, 0), 600);
});

test('#907 异步 openChapter 期间用户滚了 100px ⇒ 锚点期望值跟着上移', () => {
  assert.equal(comicAdoptDelta(20, 620, 100), 700);
});

test('★ #907 真机②：丢弃上一章 ⇒ 一整章的大负补偿必须应用（不能按屏数丢）', () => {
  // 条漫第 2 章高 12000px；第 2→3 章交界处第 3 章分隔条在视口下方 80px。
  // adopt(1) 把更早的 prev 章整段丢弃后，分隔条被顶到 80-12000 = -11920。
  assert.equal(comicAdoptDelta(80, 80 - 12000, 0), -12000);

  // 用户等待期间又向下滚了 200px：beforeTop 仍是触发时的 80，
  // 但换完后的分隔条要再减掉这段用户位移 ⇒ 补偿量仍是整章高度。
  const userDelta = 200;
  const afterTop = 80 - userDelta - 12000;
  assert.equal(comicAdoptDelta(80, afterTop, userDelta), -12000);
});

test('★ #907 回归锁：>1.5 屏的补偿不再被当成「错锚点」丢弃', () => {
  for (const prevHeight of [1200, 6200, 24000]) {
    assert.equal(comicAdoptDelta(60, 60 - prevHeight, 0), -prevHeight);
  }
});

test('#907 对偶：位移 <1px 不动；输入非数 ⇒ 不动', () => {
  assert.equal(comicAdoptDelta(20, 20.5, 0), null);
  assert.equal(comicAdoptDelta(Number.NaN, 620, 0), null);
  assert.equal(comicAdoptDelta(20, 620, Number.NaN), null);
});
