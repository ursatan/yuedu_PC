/**
 * `#630` 目录求值并发度：**按路由选档**（抽成纯函数，便于回归锁定）。
 *
 * 背景：`#509` 把 `YUEDU_TOC_CONC` 一刀切成 4，是因为**L1 路由**（同步 `new Function`）下高并发
 * 只会把 Promise 堆在同一根主线程上排队，重现 `#480-a` 的调度雪崩（l1-eval 1216 次 / stall 34s）。
 * 但 **worker 路由**是真并行（不同线程），4 明显不是最优（`#480-b` 早测出 16 更好）。
 * 同一个默认值服务两种完全不同的执行模型 ⇒ 必须分档。
 *
 * 判据来源：`tmp/probe-toc-conc-630.mts`（七猫 1612 章，池 size 4）
 *  · worker：4 ⇒ 2.23s、16 ⇒ 1.80s、32 ⇒ 1.60s（收益递减），事件循环最大延迟 29/30/39ms 无恶化；
 *  · L1：并发没有墙钟收益，l1-eval 累计从 2.2~5.1s(conc=4) 涨到 11.4~17.5s(conc=32) ⇒ 主线程占用 3~5 倍。
 *
 * ⚠️ 为什么不从规则文本猜路由：L1 的判据分散在 `createHybridJsEvaluator` 的 4 个分支里
 * （Java 类桥 / document 成员 / 宿主 DOM 绑定 / 不可克隆 bindings），任一处改动都会让「猜」失效。
 * 唯一可靠的判据是**实际落点计数**（`js.ts` 的 `__yueduRouteStats`）。
 */

/** L1（同步求值）档：不可提高 —— 主线程排队，`#480-a` 的机制。 */
export const TOC_CONC_L1 = 4;
/** worker（真并行）档默认值：16 是实测拐点，32 收益递减。 */
export const TOC_CONC_WORKER_DEFAULT = 16;
/** worker 档硬顶：即使调高也不许超过（防「收益递减但调度开销继续涨」区间被打开）。 */
export const TOC_CONC_HARD_MAX = 64;
/** 章数低于此值不探测：探测要花一次单章求值，短目录不划算。 */
export const TOC_ADAPT_MIN_CHAPTERS = 32;

/** 探测结果：某次求值前后的路由计数增量。 */
export interface TocRouteProbe {
  l1: number;
  worker: number;
}

export interface TocConcInput {
  /** 显式 `YUEDU_TOC_CONC`（未设 / 非法 ⇒ undefined）。设了就完全禁用自适应。 */
  explicit?: number | undefined;
  /** 目录章数（探测前）。 */
  chapters: number;
  /** 探测章的计数增量；拿不到统计（无混合求值器）⇒ undefined。 */
  probe?: TocRouteProbe | undefined;
  /** `YUEDU_TOC_CONC_MAX`（默认 16，内部 clamp 到 1~64）。原样透传环境变量字符串即可。 */
  maxWorkerConc?: string | number | undefined;
}

export type TocConcRoute = 'explicit' | 'short' | 'worker' | 'l1' | 'unknown';

export interface TocConcDecision {
  conc: number;
  route: TocConcRoute;
  /** 可读原因，`YUEDU_DEBUG_DETAIL` 日志用。 */
  reason: string;
}

/** 解析 `YUEDU_TOC_CONC`：只有正数才算显式指定（`0` / 空 / `NaN` ⇒ 自适应）。 */
export function parseExplicitConc(raw: string | undefined): number | undefined {
  if (raw == null || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * worker 档取值：默认 16，`YUEDU_TOC_CONC_MAX` 可覆盖，clamp 到 `1 ~ TOC_CONC_HARD_MAX`。
 * ⚠️ 非法值（`abc` / `0` / 负数）一律回落默认 16 —— 不能因为写错环境变量就把并发降到 1。
 */
export function parseMaxWorkerConc(raw: string | number | undefined): number {
  const n = Number(raw ?? NaN);
  const v = Number.isFinite(n) && n >= 1 ? n : TOC_CONC_WORKER_DEFAULT;
  return Math.max(1, Math.min(Math.trunc(v), TOC_CONC_HARD_MAX));
}

/**
 * 选档。四条安全规则（顺序即优先级）：
 *  ① 显式 `YUEDU_TOC_CONC` ⇒ 照用，不探测（调优 / 回退通道）；
 *  ② 短目录（< 32 章）⇒ 4，省掉探测；
 *  ③ 拿不到统计、或探测章**没有 JS 求值**（两个计数都没动）⇒ 4（判定不了就最保守）；
 *  ④ 只有「worker 涨、L1 没涨」才算 worker 路 ⇒ 上限档（默认 16）。
 */
export function resolveTocConc(input: TocConcInput): TocConcDecision {
  const explicit = input.explicit;
  if (explicit != null && Number.isFinite(explicit) && explicit > 0) {
    return { conc: Math.max(1, Math.trunc(explicit)), route: 'explicit', reason: 'YUEDU_TOC_CONC 显式指定' };
  }
  if (input.chapters < TOC_ADAPT_MIN_CHAPTERS) {
    return { conc: TOC_CONC_L1, route: 'short', reason: `章数 ${input.chapters} < ${TOC_ADAPT_MIN_CHAPTERS}，不探测` };
  }
  const probe = input.probe;
  if (!probe) {
    return { conc: TOC_CONC_L1, route: 'unknown', reason: '无路由统计（非混合求值器）' };
  }
  if (probe.worker > 0 && probe.l1 === 0) {
    return {
      conc: parseMaxWorkerConc(input.maxWorkerConc),
      route: 'worker',
      reason: `worker 路由（探测章 worker+${probe.worker} / l1+0）`,
    };
  }
  if (probe.worker === 0 && probe.l1 === 0) {
    return { conc: TOC_CONC_L1, route: 'unknown', reason: '探测章无 JS 求值，判定不了' };
  }
  return {
    conc: TOC_CONC_L1,
    route: 'l1',
    reason: `L1 路由（探测章 l1+${probe.l1} / worker+${probe.worker}）`,
  };
}
