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
