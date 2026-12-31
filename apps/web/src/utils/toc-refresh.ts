/**
 * R119 **目录重拉的共享闸门**（纯逻辑：不碰网络 / IndexedDB / store 状态）。
 *
 * ## 查清的问题（用户 2026-12-28 实测《太荒吞天诀》10s+）
 * 七猫这类源把章节地址做成 `data:;base64,<bookId>/<content_md5>,{"type":"qm"}` ——
 * **新地址只能从目录得到**（单章没有任何「刷新本章地址」的入口）。所以正文 `content not found`
 * 时只能重拉目录；真正的问题不在「重拉一次」，而在：
 *  ① `refetchChapterRef` 的目录结果**只在本次重试里用**，不回写 `detail` / IndexedDB / 书架 ⇒
 *     下一章、下一次打开继续用旧 hash 失败 ⇒ 反复整本重抓（日志里 5,469 章 15~21s 反复出现）；
 *  ② 同一本书里连续多章失败时，**每一章各拉一遍整本目录**。
 *
 * 本模块只管 ②（共享 + 冷却）与「新旧目录的合并 / 匹配」；① 的回写由调用方
 * （`stores/reader.ts#adoptRefreshedToc`）落盘 —— 两件事都在同一处做，才不会再次漂移。
 *
 * ## 为什么「冷却」是安全的
 * 冷却期内**不再重抓**，返回上一次拿到的目录：调用方匹配不到新地址就按旧地址重试一次、
 * 然后如实报错（不静默）。目录地址在 2 分钟内再变的概率极低，而重复整本重抓的代价是 15~21s。
 */

/** 目录重抓冷却：同一本书两次「整本目录」之间的最小间隔（毫秒） */
export const TOC_REFRESH_COOLDOWN_MS = 120_000;

/** 目录里的一章（只约束匹配/替换用到的字段，兼容 `UnifiedChapter`） */
export interface TocChapterRef {
  title: string;
  payload: unknown;
}

export interface TocRefreshGateOptions {
  /** 注入时钟（单测用）；默认 `Date.now` */
  now?: () => number;
  cooldownMs?: number;
}

export interface TocRefreshGate<T extends TocChapterRef> {
  /**
   * 跑一次「拿最新目录」。
   * - 同一 `bookKey` **在途** ⇒ 复用同一个 Promise（并发多章失败只打一次源站）；
   * - 冷却期内已有结果 ⇒ 直接返回上次那份（不再请求）；
   * - 请求失败 / 返回空目录 ⇒ **不写冷却**（下一次仍可重抓）。
   */
  run(bookKey: string, fetchFresh: () => Promise<T[] | null>): Promise<T[] | null>;
  /** 丢掉一本书的冷却记录（换源/手动刷新目录后让它能立刻重抓）；不传则全清 */
  forget(bookKey?: string): void;
  /** 诊断/单测用 */
  stats(): { inFlight: number; cooling: number };
}

export function createTocRefreshGate<T extends TocChapterRef>(
  opts: TocRefreshGateOptions = {},
): TocRefreshGate<T> {
  const now = opts.now ?? ((): number => Date.now());
  const cooldownMs = opts.cooldownMs ?? TOC_REFRESH_COOLDOWN_MS;
  const inFlight = new Map<string, Promise<T[] | null>>();
  const done = new Map<string, { at: number; chapters: T[] }>();
  return {
    run(bookKey, fetchFresh) {
      const running = inFlight.get(bookKey);
      if (running) return running;
      const hit = done.get(bookKey);
      if (hit && now() - hit.at < cooldownMs) return Promise.resolve(hit.chapters);
      const p = (async (): Promise<T[] | null> => {
        try {
          const chapters = await fetchFresh();
          if (!chapters?.length) return null;
          done.set(bookKey, { at: now(), chapters });
          return chapters;
        } catch {
          return null;
        } finally {
          inFlight.delete(bookKey);
        }
      })();
      inFlight.set(bookKey, p);
      return p;
    },
    forget(bookKey) {
      if (bookKey === undefined) {
        inFlight.clear();
        done.clear();
        return;
      }
      done.delete(bookKey);
    },
    stats() {
      return { inFlight: inFlight.size, cooling: done.size };
    },
  };
}

/**
 * 在最新目录里找「同一章」：**先按旧地址精确匹配**（地址没变 ⇒ 说明不是过期问题），
 * 再按标题兜底（七猫改版会把整批 hash 换掉，标题才是跨版本稳定的键）。
 */
export function findChapterByUrlOrTitle<T extends TocChapterRef>(
  chapters: readonly T[],
  oldUrl: string,
  title: string,
): T | null {
  const urlOf = (p: unknown): string => String((p as { chapterUrl?: unknown } | null)?.chapterUrl ?? '');
  const byUrl = oldUrl ? chapters.find((c) => urlOf(c.payload) === oldUrl) : undefined;
  if (byUrl) return byUrl;
  return chapters.find((c) => c.title === title) ?? null;
}

/**
 * 用最新目录**整体替换**详情里的章节表，头部（标题/作者/简介/封面…）保持原样。
 *
 * 为什么整体替换而不是 `mergeDetail`：`mergeDetail` 的语义是「只补空字段」，
 * 对目录而言「新地址覆盖旧地址」正是目的 —— 合并会把旧 hash 留下（等于没修）。
 */
export function replaceToc<D extends { chapters?: TocChapterRef[] }>(
  detail: D,
  chapters: TocChapterRef[],
): D {
  return { ...detail, chapters } as D;
}
