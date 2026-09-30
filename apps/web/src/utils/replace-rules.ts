/**
 * 用户**全局净化（替换）规则**的应用内核 —— 纯函数，不碰 DOM / store，可单测。
 *
 * ## 上游语义（逐条核实，勿凭印象改）
 * 实体 `ReplaceRule.kt:26-65`（**主构造器 14 字段**）；应用点 `ContentProcessor.getContent()`
 * （`ContentProcessor.kt:101-237`）；作用域查询 `ReplaceRuleDao.findEnabledByContentScope` /
 * `findEnabledByTitleScope`（`ReplaceRuleDao.kt:104-133`）；正则替换 `RegexExtensions.kt:28-96`。
 *
 * ① **应用时机**：**展示时**，不是入库时（上游 `BookHelp` 存的也是原文）。
 *    ⇒ 本仓同样在 `openChapter` 拿到正文后、写进 `chapter.value` 前应用；
 *    **离线缓存存的必须是原文**（否则关掉规则后缓存里仍是净化过的）。
 * ② **顺序**：按 `order`（列名 `sortOrder`）**升序**；`pattern` 为空的规则跳过。
 * ③ **作用范围**：`scopeContent` → 正文；`scopeTitle` → 标题；`scopeSource` → 书源（本仓未做手动校正源）。
 * ④ **匹配口径**（照抄 DAO 的 SQL）：
 *    `scope` 为空/null ⇒ **匹配所有书**；否则 `scope` 里**包含**书名 **或** 包含来源（origin）即命中；
 *    `excludeScope` 命中书名/来源 ⇒ **排除**（null 与空串都不排除）。
 * ⑤ **替换**：`isRegex` ⇒ 正则（**替换全部匹配**）；否则**字面**全替换。
 *    `replacement` 支持 `$1` 这类分组引用（上游走 `Matcher.appendReplacement`）。
 * ⑥ 上游还会**逐行 trim** 正文（`ContentProcessor.kt:175`），但**只在启用替换时**做 —— 照抄。
 *
 * ## 本仓的**已知差异**（刻意，不是漏项，都留痕）
 * - **`@js:` 替换未实现**：上游 `replacement` 以 `@js:` 开头时用 JS 求值（`RegexExtensions.kt:38-60`）。
 *   本仓没有可直接复用的「按匹配片段求值」入口 ⇒ **命中时跳过该规则并 `warnOnce`**，
 *   绝不把它当普通字符串插进正文（那样正文里会出现 `@js:` 字面量）。
 * - **超时中断未实现**：上游用协程 `select/onTimeout` 中断灾难性正则（`RegexTimeoutException`）
 *   并在超时后**自动禁用该规则**（`ContentProcessor.kt:197-200`）。JS 是单线程、
 *   正则执行无法中断 ⇒ 本仓**做不到**。折中：替换**完成后**测耗时，超过规则自己的
 *   `timeoutMillisecond` 就 `warnOnce` 留痕（**不自动禁用** —— 没有中断能力却偷偷改用户设置更糟）。
 */
/**
 * ⚠️ **必须走 `@yuedu/core/contract`（契约子路径），不能用根出口 `@yuedu/core`**（踩过：2026-09-30
 * 构建直接失败）：根出口是 `export *`，会连带 `user-store` / `dom` ⇒ 那些模块 import 了
 * `node:fs` / `jsdom` ⇒ Vite 报「"readFileSync" is not exported by "__vite-browser-external"」。
 * 契约出口只允许 `import type` + 纯函数 ⇒ 浏览器可打包（详见 `contract/index.ts` 文件头）。
 */
import type { ReplaceRule } from '@yuedu/core/contract';
import { replaceRuleTimeout } from '@yuedu/core/contract';
import { warnOnce } from './warn-once';

/** 规则作用的**目标书**（上游 `findEnabledByContentScope(name, origin)` 的两个参数） */
export interface ReplaceTarget {
  /** 书名（上游 `book.name`） */
  name: string;
  /** 来源（上游 `book.origin`；本仓 = `sourceId`） */
  origin: string;
}

/** 规则被应用在哪一类文本上（上游 `scopeContent` / `scopeTitle` / `scopeSource`） */
export type ReplaceScope = 'content' | 'title' | 'source';

function includes(haystack: string | null | undefined, needle: string): boolean {
  /**
   * ⚠️ 空 `needle` 会命中一切（`LIKE '%%'`）—— **这是上游行为，照抄**。
   * 影响：书名为空时，任何非空 `scope` 的规则都会命中。上游如此，别「顺手修好」。
   */
  if (!haystack) return false;
  if (!needle) return true;
  return haystack.includes(needle);
}

/**
 * 挑出**对这本书生效**的规则（照抄 DAO 的 WHERE）。
 *
 * @param kind 'content' 用 `scopeContent` / 'title' 用 `scopeTitle` / 'source' 用 `scopeSource`
 *             （'source' 不看 scope，上游 `findEnabledBySourceScope` 只按 `isEnabled + scopeSource`）
 */
export function effectiveRules(rules: ReplaceRule[], kind: ReplaceScope, t: ReplaceTarget): ReplaceRule[] {
  return rules
    .filter((r) => {
      if (!r.isEnabled) return false;
      if (kind === 'content' && !r.scopeContent) return false;
      if (kind === 'title' && !r.scopeTitle) return false;
      if (kind === 'source' && !r.scopeSource) return false;
      // 'source' 类不看 scope / excludeScope（上游 SQL 里确实没有这两个条件）
      if (kind === 'source') return true;
      const scoped = !r.scope || includes(r.scope, t.name) || includes(r.scope, t.origin);
      if (!scoped) return false;
      return !includes(r.excludeScope, t.name) && !includes(r.excludeScope, t.origin);
    })
    .sort((a, b) => a.order - b.order || a.id - b.id);
}

/** 一条规则的替换结果 */
export interface ReplaceOutcome {
  text: string;
  /** 真正改动的规则 id（上游 `BookContent.effectiveReplaceRules`） */
  used: number[];
}

/** 字面全替换（不用 `String.replace(string,…)` —— 它只换第一处，且 `$&` 会被当引用） */
function replaceAllLiteral(text: string, find: string, rep: string): string {
  if (!find) return text;
  return text.split(find).join(rep);
}

/**
 * 按规则依次替换一段文本（正文或标题）。
 *
 * ⚠️ `trimLines` 是上游的**副作用**：启用替换时正文会被**逐行 trim**
 * （`ContentProcessor.kt:175`）。关掉净化就不会 trim ⇒ 别把它挪到别处去做。
 *
 * ⚠️ `keepNonEmpty`：参见下面循环里的注释（只给标题用）。
 */
export function applyReplaceRules(
  text: string,
  rules: ReplaceRule[],
  opts: { trimLines?: boolean; keepNonEmpty?: boolean } = {},
): ReplaceOutcome {
  let out = opts.trimLines
    ? text
        .split('\n')
        .map((l) => l.trim())
        .join('\n')
    : text;
  const used: number[] = [];
  for (const r of rules) {
    if (!r.pattern) continue;
    /**
     * `@js:` 替换**未实现**（见文件头「已知差异」）：跳过并留痕。
     * ⚠️ 不能静默 —— 静默会让用户以为规则生效了，正文却是原文。
     */
    if (r.replacement.startsWith('@js:')) {
      warnOnce(
        `replace-rule:js:${r.id}`,
        `净化规则「${r.name}」用了 @js: 替换，本仓暂不支持 ⇒ 该规则被跳过（正文保持原样）`,
      );
      continue;
    }
    const t0 = Date.now();
    let next: string;
    try {
      next = r.isRegex
        /**
         * ★ 必须带 `g`：上游走 `Matcher.find()` 循环 ⇒ **替换全部**匹配；
         * 而 JS 的 `String.replace(re, …)` 不带 `g` **只换第一处**（最经典的照抄错误）。
         */
        ? out.replace(new RegExp(r.pattern, 'g'), r.replacement)
        : replaceAllLiteral(out, r.pattern, r.replacement);
    } catch (e) {
      warnOnce(
        `replace-rule:bad:${r.id}`,
        `净化规则「${r.name}」的正则无法编译 ⇒ 跳过：${String(e instanceof Error ? e.message : e).slice(0, 120)}`,
      );
      continue;
    }
    const cost = Date.now() - t0;
    if (cost > replaceRuleTimeout(r)) {
      /**
       * 超时**只留痕，不禁用规则** —— 上游能中断并自动禁用（`ContentProcessor.kt:197-200`），
       * 本仓在单线程里中断不了；没有中断能力却偷偷改用户设置，比慢更糟。
       */
      warnOnce(
        `replace-rule:slow:${r.id}`,
        `净化规则「${r.name}」单次替换耗时 ${cost}ms（超过设定的 ${replaceRuleTimeout(r)}ms）⇒ 这条正则可能有问题`,
      );
    }
    /**
     * ★ `keepNonEmpty`（**只对标题开**）：照抄 `BookChapter.getDisplayTitle()`
     * （`BookChapter.kt:147-149` 的 `if (mDisplayTitle.isNotBlank())`）——
     * 一条规则把标题**整个替换成空**时，**保留原标题**（否则用户会看到一条没有名字的章节）。
     * 正文**不**开这个保护：正文被清空是用户的正当意图（例如整段广告）。
     */
    if (next !== out && !(opts.keepNonEmpty && next.trim() === '')) {
      used.push(r.id);
      out = next;
    }
  }
  return { text: out, used };
}

/**
 * 这本书**要不要用**净化规则（上游 `Book.getUseReplaceRule()`，`Book.kt:226-236`）：
 * 本书设置非 null ⇒ 用它；否则走**全局默认**（`AppConfig.replaceEnableDefault`，默认 **true**）。
 *
 * ⚠️ 上游还有一条：`isImage || isEpub` 的书**默认关闭**净化（`Book.kt:231-233`）。
 * 本仓没有 epub 本地书（Phase 未做），图片书源用 `type` 区分 ⇒ 由调用方传 `isImage`。
 */
export function useReplaceRuleFor(
  book: { useReplaceRule?: boolean | null; isImage?: boolean },
  globalDefault: boolean,
): boolean {
  if (book.useReplaceRule != null) return book.useReplaceRule;
  if (book.isImage) return false;
  return globalDefault;
}
