/**
 * `C-5` **未实现 `java.*` 成员的运行期诊断**（只观测，零行为变化）。
 *
 * ## 为什么需要
 * `java.utf8ToGbk` / `java.createSign` 这类本仓没实现的方法，落到 java Proxy 的
 * 「未实现 ⇒ `() => ''`」兜底：**静默返回空串**。写源者看到的是「规则写了、结果为空」，
 * 没有任何线索指向「这个 API 本仓没有」。`diag/rule-lint.ts` 的 `L131` 是**静态**提示
 * （源文本里出现了未实现方法名），本模块补的是**运行期**那一条 —— 真正被调用时才报。
 *
 * ## 三条口径（与 `apps/server/src/proxy-failure-log.ts` 同形）
 *  · **同会话同源同成员只报一次**：`sourceId + member` 去重（进程级 Set）；
 *  · **每源限流**：滑动窗口内最多 `maxPerSource` 条（防一个源几十个成员刷屏），
 *    超出的**丢弃**（该成员已被记入去重集合 ⇒ 后续也不再报）；
 *  · **不改行为**：调用方仍返回空串/undefined；`note()` 的返回值只用于测试与日志落点，
 *    Java 桩**不读**它。
 *
 * ## 源身份从哪来
 * 引擎侧 `sourceLabel` 形如 `源名(sourceId)`（`engine-legado` / `engine-rss` 都是这么拼的，
 * 见 `#196`）。取不到时是空串 —— 仍会报，只是不带源名（测试/宿主自备求值时就是这种）。
 */

export interface JavaMemberDiagInput {
  /** 源身份（`源名(sourceId)` 或 `sourceId`；取不到传空串） */
  sourceId: string;
  /** 被访问的成员名（不含 `java.` 前缀） */
  member: string;
}

export interface JavaMemberDiagOptions {
  /** 滑动窗口（默认 60s，对齐 proxy-failure-log） */
  windowMs?: number;
  /** 每源窗口内最多几条（默认 5） */
  maxPerSource?: number;
  /** 注入时钟（单测用） */
  now?: () => number;
  /** 注入口（单测用；缺省 `console.warn`） */
  sink?: (line: string) => void;
}

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_PER_SOURCE = 5;

/** 一条诊断的稳定格式（字段顺序固定，便于 grep） */
export function formatJavaMemberDiag(input: JavaMemberDiagInput): string {
  const src = input.sourceId || '-';
  return (
    `[java-member] source=${src} member=java.${input.member} ret=empty ` +
    '（本仓未实现 ⇒ 调用恒得空串；写法见 L131）'
  );
}

/** 去重 + 限流的诊断日志；`note()` 返回要打印的行，被去重/限流丢弃时返回 `null`。 */
export function createJavaMemberDiagLog(opts: JavaMemberDiagOptions = {}) {
  const windowMs = opts.windowMs ?? DEFAULT_WINDOW_MS;
  const maxPerSource = opts.maxPerSource ?? DEFAULT_MAX_PER_SOURCE;
  const now = opts.now ?? Date.now;
  const sink = opts.sink ?? ((line: string) => console.warn(line));
  /** `sourceId\0member` —— 同会话只报一次 */
  const seen = new Set<string>();
  /** 每源最近 N 次报出时刻（滑动窗口） */
  const recent = new Map<string, number[]>();

  return {
    note(sourceId: string, member: string): string | null {
      const key = `${sourceId}\u0000${member}`;
      if (seen.has(key)) return null;
      seen.add(key);
      const srcKey = sourceId || '-';
      const t = now();
      const hits = (recent.get(srcKey) ?? []).filter((at) => t - at < windowMs);
      hits.push(t);
      recent.set(srcKey, hits);
      if (hits.length > maxPerSource) return null;
      const line = formatJavaMemberDiag({ sourceId, member });
      try {
        sink(line);
      } catch {
        /* 观测不得影响脚本执行 */
      }
      return line;
    },
    /** 清空去重与窗口（单测用；生产不调用） */
    reset(): void {
      seen.clear();
      recent.clear();
    },
    /** 已记录的不重复成员数（单测用） */
    size(): number {
      return seen.size;
    },
  };
}

/** 进程级单例（`selector/js.ts` 的 java Proxy 用） */
export const javaMemberDiagLog = createJavaMemberDiagLog();
