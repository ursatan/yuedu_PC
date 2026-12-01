/**
 * `#907` 漫画三章交界处「莫名跳跃」的回归锁。
 * 用户实测：第 4 章读到末尾，刚进第 5 章时滚动中突然跳到第 5 章中部；
 * 有时还向后跳。两次都是 `scrollTop` 补偿写错（错锚点 / 过大补偿）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comicAdoptDelta, COMIC_ADOPT_MAX_VIEWPORT_RATIO } from '../src/utils/comic-scroll-anchor';

const VH = 800;

test('#907 正常交接：补偿 = 锚点前后相对视口的位移', () => {
  // 换 DOM 前第 5 章分隔条在视口下方 20px；换完后它被旧章顶到 620px
  assert.equal(comicAdoptDelta(20, 620, 0, VH), 600);
});

test('#907 异步 openChapter 期间用户滚了 100px ⇒ 锚点期望值跟着上移', () => {
  assert.equal(comicAdoptDelta(20, 620, 100, VH), 700);
});

test('★ #907 错锚点（旧实现把新章渲染那份量成 ~0，补出整章高度）⇒ 大补偿必须丢弃', () => {
  // 一话有多张长图，整章高度通常是数千 px（远超 1.5 屏）
  assert.equal(comicAdoptDelta(0, 6200, 0, VH), null);
  assert.equal(comicAdoptDelta(-10, 5000, 0, VH), null);
});

test('#907 对偶：位移 <1px 不动；输入非数 / 视口高为 0 ⇒ 不动', () => {
  assert.equal(comicAdoptDelta(20, 20.5, 0, VH), null);
  assert.equal(comicAdoptDelta(20, 620, 0, 0), null);
  assert.equal(comicAdoptDelta(Number.NaN, 620, 0, VH), null);
});

test('#907 阈值就是 1.5 屏（不再硬编码在多处）', () => {
  assert.equal(COMIC_ADOPT_MAX_VIEWPORT_RATIO, 1.5);
  assert.equal(comicAdoptDelta(20, 1200, 0, VH), 1180);       // 1.475 屏：保留
  assert.equal(comicAdoptDelta(20, 1220, 0, VH), null);        // 1.5 屏：丢弃
});
