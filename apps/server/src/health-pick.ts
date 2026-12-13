/**
 * `#1069` 体检抽样：**轮转**（谁最久没体检先查谁），而不是「质量分最低的一直查」。
 *
 * ## 为什么不是纯质量分排序
 * 旧口径 `sort by effectiveSourceQuality asc` 把「刚被判 34 分」的源永远钉在队首 ——
 * 每点一次「体检（前 20）」都是同一批坏源（用户实测「前几条总是它们」），
 * 后面几百个源一辈子轮不到。
 *
 * ## 现在的口径（三级键）
 * ① `checkedAt` 升序（从未体检 = 0 ⇒ 最先）—— 保证覆盖全库、自然轮转；
 * ② 同久时按 `effectiveSourceQuality` 升序 —— 保留「差的先查」的直觉；
 * ③ 按 id 兜底 —— 让结果稳定可复现（不依赖 DB 返回顺序）。
 *
 * `checkedAt` 就是体检落库时间（`SourceHealth.checkedAt`），所以「本轮查过」= 下一轮自动靠后，
 * 不需要额外游标文件；一圈走完再回到它。
 */
import { effectiveSourceQuality, type SourceHealth } from '@yuedu/core';

export interface HealthPickTarget {
  id: string;
}

/**
 * 从候选池里挑出本轮体检的 `limit` 个源（**不修改入参**）。
 * @param healthOf 取某源已落库的体检记录（没有 ⇒ 未体检，`checkedAt = 0`）
 * @param now 判 `dead` 跳过期用的当前时间（与路由同一份，避免两处取时间）
 */
export function pickHealthTargets<T extends HealthPickTarget>(
  pool: readonly T[],
  healthOf: (id: string) => SourceHealth | undefined,
  now: number,
  limit: number,
): T[] {
  const checkedAtOf = (id: string): number => healthOf(id)?.checkedAt ?? 0;
  return pool
    .slice()
    .sort(
      (a, z) =>
        checkedAtOf(a.id) - checkedAtOf(z.id)
          || effectiveSourceQuality(healthOf(a.id), now) - effectiveSourceQuality(healthOf(z.id), now)
          || a.id.localeCompare(z.id),
    )
    .slice(0, Math.max(0, limit));
}
