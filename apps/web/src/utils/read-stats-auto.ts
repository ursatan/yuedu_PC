/**
 * 自动翻页会话的**时长结算**（纯函数，无 DOM / 无 store / 不读时钟）。
 *
 * ## 口径（用户 2026-12-17 拍板：「自动阅读大于 30s 计入时长」）
 * 以**一次连续自动翻页会话**为单位：从 `toggleAutoPage` 打开到 `stopAutoPage` / 切模式 /
 * 切后台 / 关闭浮层为止。
 *  · 会话跨度 **严格大于** 30 秒 ⇒ **整段**计入（从开启时刻起算，不是从第 30 秒起算）；
 *  · **等于 30 秒及以下 ⇒ 0**（接受 `30s→0`、`31s→31s` 的跳变，不做平滑）；
 *  · 会话内**切章不重置** —— 会话边界只由「开关/模式/隐藏/关闭浮层」决定，与章节无关
 *    （所以本函数的入参里根本没有章节）：
 *
 * ## 与旧口径的唯一差异
 * R11 及以前：`statsCountable` 里 `!autoPageOn` ⇒ 自动翻页期间**整段不计**（`countedMs` 恒 0）；
 * 现在：仅当会话跨度 **> 30s** 才把**整段**（含前 30s）计入。其它统计口径一字未动
 * （自动滚动 / 朗读仍不计；隐藏仍不计；`enableReadRecord` 关闭仍不落账）。
 */

/** 门槛：严格大于 30 秒才计入（`=` 不计） */
export const AUTO_PAGE_COUNT_MIN_MS = 30_000;

export interface AutoPageSettle {
  /** 本次会话的跨度（毫秒；按可见时间算，隐藏/关闭已在调用方结算掉） */
  sessionMs: number;
  /** 应计入阅读时长的毫秒（≤ 30s 记 0；> 30s 整段） */
  countedMs: number;
}

/**
 * 结算一次自动翻页会话。
 *
 * @param startedAt 会话开始时刻（epoch ms）
 * @param endedAt   会话结束时刻（epoch ms；1ms 粒度，不做秒级取整 —— 31s 要记 31,000ms）
 */
export function settleAutoPageSession(startedAt: number, endedAt: number): AutoPageSettle {
  // 不取整到秒：31s 要记 31,000ms（调用方按毫秒落账，落桶时再按秒向下取整）
  const sessionMs = Math.max(0, Math.floor(endedAt - startedAt));
  // 严格大于门槛才整段计入；等于 30s 记 0（接受 30s→0 / 31s→31s 的跳变，不做平滑）
  const countedMs = sessionMs > AUTO_PAGE_COUNT_MIN_MS ? sessionMs : 0;
  return { sessionMs, countedMs };
}
