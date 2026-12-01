/**
 * `#907` 漫画三章拼接的**交接落位补偿**（纯函数，便于回归锁）。
 *
 * 交界处「莫名跳跃」有两类，都是写错 `scrollTop` 造成的：
 *  ① 锚点在 `openChapter` **之后**量，此刻同一章在 DOM 里可能有两份
 *     （当前章 + 未撤的拼接段）⇒ `beforeTop ≈ 0` ⇒ 补出一整章的高度；
 *  ② 放行了荒谬的大补偿（>1.5 屏），把视口甩进新章中部。
 *
 * 这里只做算术：传入「换 DOM 前锚点相对视口的位置」与「换完后的位置」，
 * 以及用户在异步换章期间自己滚过的距离，给出应该补的 scrollTop 增量。
 * 超过 1.5 屏的补偿一律返回 `null` —— **宁可不补，也不要跳**。
 */

/** 超过这个比例（相对视口高）的补偿视为测量错误，直接丢弃 */
export const COMIC_ADOPT_MAX_VIEWPORT_RATIO = 1.5;

export function comicAdoptDelta(
  beforeTop: number,
  afterTop: number,
  userDelta: number,
  viewportHeight: number,
): number | null {
  if (![beforeTop, afterTop, userDelta, viewportHeight].every(Number.isFinite)) return null;
  if (viewportHeight <= 0) return null;
  const expected = beforeTop - userDelta;
  const delta = afterTop - expected;
  if (Math.abs(delta) < 1) return null;
  if (Math.abs(delta) >= viewportHeight * COMIC_ADOPT_MAX_VIEWPORT_RATIO) return null;
  return delta;
}
