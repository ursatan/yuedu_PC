/**
 * `#907` 漫画三章拼接的**交接落位补偿**（纯函数，便于回归锁）。
 *
 * 交界处「莫名跳跃」有两类，都是写错 `scrollTop` 造成的：
 *  ① 锚点在 `openChapter` **之后**量，此刻同一章在 DOM 里可能有两份
 *     （当前章 + 未撤的拼接段）⇒ `beforeTop ≈ 0` ⇒ 补出一整章的高度；
 *  ② 锚点量对了，但补偿量被「按屏数」砍掉 —— 交接时最上面的旧 prev 章会被**整段丢弃**，
 *     合法补偿就是 `-height(prev)`（条漫一整章常远超一屏）。旧实现把这种大负补偿当错锚点
 *     直接丢弃，`scrollTop` 不动而上方内容变矮 ⇒ 视口被钳到文档末尾（用户实测：
 *     第 2→3 章交界处直接跳进第 4 章）。
 *
 * 这里只做算术：传入「换 DOM 前锚点相对视口的位置」与「换完后的位置」，
 * 以及用户在异步换章期间自己滚过的距离，给出应该补的 scrollTop 增量。
 *
 * ★ **不做屏数上限**：错锚点由调用方兜（`comicChTopRel` 要求 `[data-ccch]` 恰好一个）。
 *   只要锚点唯一，`afterTop - beforeTop` 就是真实位移，多大都必须补。
 */

export function comicAdoptDelta(
  beforeTop: number,
  afterTop: number,
  userDelta: number,
): number | null {
  if (![beforeTop, afterTop, userDelta].every(Number.isFinite)) return null;
  const expected = beforeTop - userDelta;
  const delta = afterTop - expected;
  if (Math.abs(delta) < 1) return null;
  return delta;
}

/** 预取邻章时「距底不足 N 屏」的提前量（与书籍 `INF_BOTTOM_SCREENS` 同口径）。 */
export const COMIC_BOTTOM_SCREENS = 1;

/**
 * `#909` 是否已到达「接续窗口」。
 *
 * - `screens = 0`（默认）⇒ **真·触底**（±2px 容差）：整章连滚（硬切）只许在这里发生。
 *   旧实现用「距底 1.2 屏」，对 3~3.6 屏高的长图等价于正文刚过 2/3 就切章
 *   ⇒ 用户实测「2/3 就进下一章」。
 * - `screens = 1` ⇒ 「距底不足 1 屏」：只用于**预取**下一章（拼接段追加），不切当前章，
 *   与书籍无限滚动一致。
 */
export function comicNearBottom(
  scrollTop: number,
  scrollHeight: number,
  viewport: number,
  screens = 0,
): boolean {
  if (![scrollTop, scrollHeight, viewport, screens].every(Number.isFinite)) return false;
  if (viewport <= 0) return false;
  const remaining = scrollHeight - (scrollTop + viewport);
  return remaining <= Math.max(2, viewport * screens);
}

/** 交接判定带：下一章分隔条需进入视口顶部 120px（且不超过 1/4 视口）。 */
export const COMIC_SEAM_BAND_PX = 120;

/**
 * `#909` 下一章分隔条是否已进入视口顶部交接带。
 *
 * `nextTopRel` = 分隔条相对正文视口顶部的偏移（负数表示已被滚过）。
 * 只有它真正到达顶部附近才算「读到交界」——而不是正文滚到 2/3 就交接。
 */
export function comicSeamReached(nextTopRel: number, viewportHeight: number): boolean {
  if (![nextTopRel, viewportHeight].every(Number.isFinite)) return false;
  return nextTopRel <= Math.min(COMIC_SEAM_BAND_PX, viewportHeight * 0.25);
}

/** 上翻交接阈值：当前章分隔条落到视口 40% 以下（上一章已占多数）才接手。 */
export const COMIC_UP_ADOPT_RATIO = 0.4;

/**
 * `#910` 上翻是否已读进上一章。
 *
 * `currentTopRel` = **当前章分隔条**相对视口顶部的偏移。
 * 上滑时它从 0 向下增大（上一章在视口上方铺开），到 40% 视口高时交接。
 * 与书籍无限滚动「上一章占多数」判据同口径；负数/0（还在本章内）不触发。
 */
export function comicUpAdoptReached(currentTopRel: number, viewportHeight: number): boolean {
  if (![currentTopRel, viewportHeight].every(Number.isFinite)) return false;
  if (viewportHeight <= 0) return false;
  return currentTopRel >= viewportHeight * COMIC_UP_ADOPT_RATIO;
}

/**
 * `#910` **前插上一章**后需要补的 `scrollTop` 增量。
 *
 * 前插会在视口上方增加一整章，锚点（当前章分隔条/首图）的视口相对位置随之下移
 * `height(prev)`；把 `scrollTop` 增加同样的量，视口才会停在原处。
 * 与交接不同，这里不涉及用户等待滚动（`openChapter` 不参与），所以只做一次纯差值。
 */
export function comicPrependDelta(beforeTop: number, afterTop: number): number | null {
  if (![beforeTop, afterTop].every(Number.isFinite)) return null;
  const delta = afterTop - beforeTop;
  if (Math.abs(delta) < 1) return null;
  return delta;
}
