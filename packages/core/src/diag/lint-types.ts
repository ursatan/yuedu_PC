/**
 * lint 结果类型（`#542` / `#1018`）—— **无依赖的叶子模块**。
 *
 * 为什么单独一层（R20 拆环）：`rule-lint.ts` 调 `source-schema.ts` 的 `validateSourceShape`，
 * 而 `source-schema.ts` 又要用 `LintFinding` / `SourceKind` ⇒ 两个文件互指，形成包内静态环。
 * 类型没有运行时副作用，提到叶子模块后两边都只依赖它，环消失、对外导出不变
 * （`rule-lint.ts` 仍原样 re-export 这些名字）。
 */

export type LintSeverity = 'error' | 'warn' | 'info';

export type SourceKind = 'legado' | 'rss' | 'vod';

export interface LintFix {
  /** 出问题的字段路径（如 `ruleToc.chapterList`） */
  field: string;
  /** 精确替换（只做**字节级**替换，不做语义重写） */
  search: string;
  replace: string;
  /** 该字段里可能多处出现（如零宽字符）⇒ 应用时必须**全局替换**，否则只修第一处 */
  all?: boolean;
}

export interface LintFinding {
  ruleId: string;
  severity: LintSeverity;
  /** 字段路径（`jsLib` / `ruleToc.chapterList` / `searchUrl` …） */
  field: string;
  message: string;
  /** 定位辅助：行号 / 片段（尽力而为） */
  line?: number;
  snippet?: string;
  /** 可自动修的补丁（有则 `--fix-plan` 会收） */
  fix?: LintFix;
}

export interface LintRule {
  id: string;
  title: string;
  severity: LintSeverity;
  /** 作用域：js（只对可编译 JS 片段）/ text（对字段文本）/ list（列表字段）/ source（整源） */
  scope: 'js' | 'text' | 'list' | 'source';
  /** 修法说明（人审用） */
  hint: string;
}
