/**
 * `#542` **可执行规则 lint 表**（P2-c）。
 *
 * 背景（P2 四刀之 c）：`#521` 源医生把 729 源分成「语法错 28 / 缺字段 / 未实现 API / L1 强留」，
 * 但那是**按源计数**；要「修」就需要**按缺陷**给出可执行的判定 + 修法。本模块把
 * `开源阅读助手` 的三份材料（`书源规则：从入门到入土` / `书源输出模板_严格模式` /
 * `Legado书源开发_长记忆系统`）里**可静态判定**的坑，抽成一张数据驱动的表：
 * 每条规则 = id + 严重级 + 作用域 + 判据 + 修法（能自动修的带 `fix`）。
 *
 * 纪律：
 *  · **只判「整串就是 JS」的形态**（`<js>…</js>` / 整字段 `@js:`），中缀 `@js:` 不编译
 *    —— 否则 68 个正常源会被报假语法错（`#521` 实测）。
 *  · **逐字段、逐字符串**处理，绝不 `JSON.stringify` 整个规则对象（`#521` 的 443 个误报）。
 *  · 语法判定用 `new Function`（函数体语义），`vm.Script` 只取行号（顶层 `return` 合法）。
 *  · 编译前把 `{{…}}` 替换成 `x`（占位符里常有双引号）。
 *  · 误报比漏报更糟 ⇒ 拿不准的一律 `info`，能自动修的才给 `fix`。
 */

import { needsJavaBridgeL1 } from '../selector/java-bridge';
// `#1033` L131：已实现的 `java.*` 方法名从桥/worker 导出（口径 A：不手维护名单）
import { javaImplementedMethodSet } from './java-surface';
import { validateSourceShape } from './source-schema';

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

/** 参与诊断的字段（与 `scripts/source-doctor.mts` 同一份口径） */
export const LINT_FIELDS = [
  'ruleSearch',
  'ruleBookInfo',
  'ruleToc',
  'ruleContent',
  'ruleExplore',
  'ruleReview',
  // `#1018` **RSS / 订阅源**的规则字段（此前完全没进 lint ⇒ 99 个 RSS 源等于没体检）
  'ruleArticles',
  'ruleNextPage',
  'ruleTitle',
  'ruleLink',
  'ruleImage',
  'ruleDescription',
  'rulePubDate',
  'sortUrl',
  'apiUrl',
  'searchUrl',
  'exploreUrl',
  'jsLib',
  'loginCheckJs',
] as const;

const RULE_ATTRS = ['text', 'textNodes', 'ownText', 'html', 'all', 'href', 'src', 'attr'];

/** 递归收集字符串叶子（不 JSON.stringify 对象） */
export function collectStrings(v: unknown, out: string[]): void {
  if (typeof v === 'string') {
    if (v) out.push(v);
    return;
  }
  if (Array.isArray(v)) {
    for (const x of v) collectStrings(x, out);
    return;
  }
  if (v && typeof v === 'object') {
    for (const x of Object.values(v as Record<string, unknown>)) collectStrings(x, out);
  }
}

/** 带路径的字符串叶子（`ruleToc.chapterList` 这种） */
export function collectStringLeaves(v: unknown, prefix: string, out: Array<{ field: string; text: string }>): void {
  if (typeof v === 'string') {
    if (v.trim()) out.push({ field: prefix, text: v });
    return;
  }
  if (Array.isArray(v)) {
    v.forEach((x, i) => collectStringLeaves(x, `${prefix}[${i}]`, out));
    return;
  }
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      collectStringLeaves(x, prefix ? `${prefix}.${k}` : k, out);
    }
  }
}

/** 从单个规则串抽「整串就是 JS」的片段（中缀 `@js:` 不算） */
export function jsChunksOf(one: string): string[] {
  const out: string[] = [];
  for (const m of one.matchAll(/<js>([\s\S]*?)<\/js>/g)) out.push(m[1] ?? '');
  const whole = one.trim();
  if (whole.startsWith('@js:') && !whole.includes('##')) out.push(whole.slice(4));
  return out.filter((s) => s.trim().length > 0);
}

/** 编译判定：`new Function`（函数体语义）+ 行号 + 消息 */
export function jsCompileError(code: string): { message: string; line?: number } | null {
  const src = code.trim().replace(/\{\{[\s\S]*?\}\}/g, 'x');
  if (!src) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    new Function(src);
    return null;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // 行号：用栈里的 <anonymous>:N（`new Function` 的栈不总带行号，取不到就省略）
    const m = /<anonymous>:(\d+):\d+/.exec(String(e instanceof Error ? (e.stack ?? '') : ''));
    return { message: msg, ...(m ? { line: Math.max(1, Number(m[1]) - 2) } : {}) };
  }
}

/** 不可见字符（零宽空格/连接符/BOM）—— 实测会导致 `Invalid or unexpected token` */
const ZERO_WIDTH_RE = /[\u200B\u200C\u200D\uFEFF]/g;

/** 非重叠计数（`{{` / `}}` 用） */
function countOf(s: string, sub: string): number {
  return s.split(sub).length - 1;
}
/**
 * 逐规则串的检查（scope = text / list）。
 * 返回 [] = 没问题。
 */
function checkRuleText(field: string, text: string): LintFinding[] {
  const out: LintFinding[] = [];
  const isPureJs = text.trim().startsWith('@js:');

  // L003 `@js:` 只能放最后（材料：`@js:` 只能放在其他规则的最后使用）
  // ⚠️ 只判「字段**以** `@attr`/`@css:` 结尾」这一种明确形态：
  //    `@js:` 之后接 `##pattern` 合法（正则清洗）；JS 正文里出现 `@text` 字样也是合法的（字符串/正则）
  if (!isPureJs) {
    const i = text.indexOf('@js:');
    if (i >= 0) {
      const after = text.slice(i + 4);
      const endsWithAttr = new RegExp(`@(?:${RULE_ATTRS.join('|')}|css)\\s*$`);
      if (endsWithAttr.test(after)) {
        out.push({
          ruleId: 'L003',
          severity: 'warn',
          field,
          message: '`@js:` 之后还有选择器/正则后缀（`@js:` 只能作为最后一段）',
          snippet: text.slice(Math.max(0, i - 20), i + 60),
        });
      }
    }
  }

  // L006 模板占位符未闭合（`{{` 多于 `}}`）——⚠️ 纯 JS 串跳过：那是 JS 的大括号
  if (isPureJs) return out;
  const open = countOf(text, '{{');
  const close = countOf(text, '}}');
  if (open > close) {
    out.push({
      ruleId: 'L006',
      severity: 'warn',
      field,
      message: `\`{{\` ${open} 个 / \`}}\` ${close} 个 ⇒ 占位符缺闭合`,
      snippet: text.slice(0, 80),
    });
  }

  // L007 POST body 必须是 String 形态（材料：`body` 必须保证是 JS 的 String 类型）
  if (/"method"\s*:\s*"POST"/i.test(text) || /'method'\s*:\s*'POST'/i.test(text)) {
    const m = /"body"\s*:\s*([^,}]+)/i.exec(text);
    const v = m?.[1]?.trim() ?? '';
    const looksString =
      !v ||
      /^["']/.test(v) ||
      /^String\s*\(/.test(v) ||
      /^JSON\.stringify\s*\(/.test(v) ||
      /^encodeURIComponent\s*\(/.test(v) ||
      /^`/.test(v) ||
      /^[A-Za-z_$][\w$.]*$/.test(v); // 变量（作者已算好）
    if (m && !looksString) {
      out.push({
        ruleId: 'L007',
        severity: 'warn',
        field,
        message: 'POST 的 `body` 不是 String 形态（对象/数字字面量）⇒ 站点会收到 `[object Object]`',
        snippet: `"body": ${v.slice(0, 60)}`,
      });
    }
  }

  return out;
}

/**
 * 路由/入口类检查（L010 / L011）—— 与引擎**同一实现**（`needsJavaBridgeL1`），不复制判据。
 * `#526`/`#538`/`#540` 之后 okhttp3/JavaImporter/Bitmap 都已落地，旧的静态「未实现 API」名单已过期 ⇒
 * 这里只报「仍会强留 L1」这一件**有性能含义**的事实（同步阻塞 = 并发下的 stall 家族）。
 */
function checkRouting(raw: Record<string, unknown>): LintFinding[] {
  const out: LintFinding[] = [];
  const lib = String(raw['jsLib'] ?? '');
  const rules: string[] = [];
  collectStrings(raw['ruleSearch'], rules);
  collectStrings(raw['ruleExplore'], rules);
  collectStrings(raw['ruleBookInfo'], rules);
  collectStrings(raw['ruleToc'], rules);
  collectStrings(raw['ruleContent'], rules);
  collectStrings(raw['searchUrl'], rules);
  collectStrings(raw['exploreUrl'], rules);
  const blob = lib + '\n' + rules.join('\n');
  if (blob.trim() && needsJavaBridgeL1(blob)) {
    out.push({
      ruleId: 'L010',
      severity: 'info',
      field: 'jsLib/规则',
      message: '求值会被强留 L1（同步 HTTP/同步 JS 阻塞主线程；并发时是 stall 家族）',
    });
  }
  const searchUrl = String(raw['searchUrl'] ?? '').trim();
  if (searchUrl && searchUrl.startsWith('http') && !/\{\{[\s\S]*?\}\}|\$\{/.test(searchUrl) && !/method["']?\s*:\s*["']POST/i.test(searchUrl)) {
    out.push({
      ruleId: 'L011',
      severity: 'info',
      field: 'searchUrl',
      message: '`searchUrl` 没有关键词占位符（疑似写死），搜索将恒返同一批结果',
    });
  }
  return out;
}

/**
 * 列表字段的检查（`bookList` / `chapterList`）。
 * 材料：列表规则给「元素集合」，不应以属性读取结尾（`@text`/`@href`…）。
 * ⚠️ `@css:` 前缀是合法的（`@css:tag.a`），不算。
 */
function checkListRule(field: string, text: string, ruleId = 'L004'): LintFinding[] {
  const out: LintFinding[] = [];
  if (!text.trim() || /^\s*@js:/.test(text) || text.includes('<js>') || text.includes('{{')) return out;
  const m = new RegExp(`@(?:${RULE_ATTRS.join('|')})\\s*$`).exec(text.trim());
  if (m) {
    out.push({
      ruleId,
      severity: 'warn',
      field,
      message: `列表规则以属性读取结尾（\`${m[0].trim()}\`）⇒ 拿到的不是元素集合（应为选择器 / \`@css:\`）`,
      snippet: text.slice(0, 80),
    });
  }
  return out;
}

/** JS 片段的检查（可编译性 + 已知语法坑 + 不可见字符） */
function checkJsChunk(field: string, chunk: string): LintFinding[] {
  const out: LintFinding[] = [];
  // L002 不可见字符（零宽空格/BOM）—— 修法：删掉（能精确替换 ⇒ 给 fix）
  const zw = chunk.match(ZERO_WIDTH_RE);
  if (zw) {
    out.push({
      ruleId: 'L002',
      severity: 'error',
      field,
      message: `JS 片段含 ${zw.length} 个不可见字符（零宽空格/连接符/BOM）⇒ \`Invalid or unexpected token\``,
      fix: { field, search: zw[0], replace: '', all: true },
    });
  }
  // L001 解构参数缺括号：`.map([a,b]=>`（28 条语法错里最常见的形态）
  const destr = /\.(map|forEach|filter|some|every|find|findIndex|flatMap|sort)\(\s*\[(\w+\s*,\s*\w+)\]\s*=>/g;
  let m: RegExpExecArray | null;
  while ((m = destr.exec(chunk)) !== null) {
    out.push({
      ruleId: 'L001',
      severity: 'error',
      field,
      message: `\`${m[1]}([${m[2]}]=>\` 解构参数缺括号 ⇒ 应为 \`${m[1]}(([${m[2]}])=>\``,
      fix: { field, search: m[0], replace: `.${m[1]}(([${m[2]}])=>` },
    });
  }
  // L008 JS 语法错兜底（new Function 编译）
  const err = jsCompileError(chunk);
  if (err) {
    const lineText = err.line ? chunk.split('\n')[err.line - 1]?.trim() ?? '' : '';
    out.push({
      ruleId: 'L008',
      severity: 'error',
      field,
      ...(err.line ? { line: err.line } : {}),
      message: `JS 语法错：${err.message}`,
      snippet: lineText.slice(0, 110) || chunk.slice(0, 110),
    });
  }
  return out;
}

/** 必填字段（严格模式；按源类型给不同级别：rss/vod 不套书源模板） */
function checkRequiredFields(raw: Record<string, unknown>, kind: SourceKind): LintFinding[] {
  if (kind !== 'legado') return [];
  const out: LintFinding[] = [];
  const push = (field: string, message: string): void => {
    out.push({ ruleId: 'L009', severity: 'info', field, message });
  };
  if (!String(raw['bookSourceUrl'] ?? '').trim()) push('bookSourceUrl', '严格模式必填：`bookSourceUrl` 为空');
  if (!String(raw['bookSourceName'] ?? '').trim()) push('bookSourceName', '严格模式必填：`bookSourceName` 为空');
  const rs = raw['ruleSearch'] as Record<string, unknown> | undefined;
  const hasSearch = String(raw['searchUrl'] ?? '').trim() || String(rs?.['bookList'] ?? '').trim();
  if (!hasSearch) push('searchUrl', '严格模式必填：`searchUrl` 与 `ruleSearch.bookList` 都为空');
  else if (rs) {
    for (const k of ['bookList', 'name', 'bookUrl']) {
      if (!String(rs[k] ?? '').trim()) push(`ruleSearch.${k}`, `严格模式必填：\`ruleSearch.${k}\` 为空`);
    }
  }
  const rt = raw['ruleToc'] as Record<string, unknown> | undefined;
  const type = Number(raw['bookSourceType'] ?? 0);
  if (type === 0 && !String(rt?.['chapterList'] ?? '').trim()) {
    push('ruleToc.chapterList', '严格模式必填：`ruleToc.chapterList` 为空（文本源无法取目录）');
  } else if (rt) {
    for (const k of ['chapterName', 'chapterUrl']) {
      const hasList = String(rt['chapterList'] ?? '').trim();
      if (hasList && !String(rt[k] ?? '').trim()) push(`ruleToc.${k}`, `严格模式必填：\`ruleToc.${k}\` 为空`);
    }
  }
  return out;
}

/**
 * `#552` **源形态判定的唯一实现**（`/api/doctor/inspect` 与离线巡检共用）。
 *
 * 为什么必须抽出来：巡检要按源跑 lint，而 kind 判定此前只写在 `inspect` 路由里 ——
 * 抄一份到巡检侧就是「两处各写一份后来漂了」（`#158` 那类）。
 * 判据（与 `#369` 的「RSS 站点在 sourceUrl」同源）：
 *  · `apiUrl` ⇒ MacCMS 影视源；
 *  · `sourceUrl` + 文章规则 ⇒ RSS；
 *  · 其余 ⇒ 书源。
 */
export function sourceKindOf(raw: Record<string, unknown>): SourceKind {
  if (raw['apiUrl']) return 'vod';
  if (raw['sourceUrl'] && (raw['ruleArticles'] || raw['ruleTitle'])) return 'rss';
  return 'legado';
}

/**
 * `#1018` 剥掉 JS 的字符串字面量与注释（判「顶层 return」用）。
 * 只做**保守**剥离：剥完仍可能残留转义边缘，故调用方一律给 warn/info，不给 error。
 */
function stripJsLiterals(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
}

/** 整段就是 JS（`<js>…</js>` 或整字段 `@js:`）——中缀 `@js:` 不算 */
function wholeJsOf(text: string): string | null {
  const t = text.trim();
  const m = /^<js>([\s\S]*)<\/js>$/.exec(t);
  if (m) return m[1] ?? '';
  if (t.startsWith('@js:')) return t.slice(4);
  return null;
}

/**
 * URL 字段（`searchUrl`/`sortUrl`/`exploreUrl`/`apiUrl`）的整段 `<js>` 是**当表达式 eval** 的
 * （3.25 `AnalyzeUrl.evalJS`）⇒ 顶层 `return` 会 `invalid return`，整站搜索/分类失效。
 * 合法写法是 IIFE（`(function(){…})()`）或纯表达式。
 */
function hasTopLevelReturn(code: string): boolean {
  const s = stripJsLiterals(code);
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{' || c === '(' || c === '[') depth++;
    else if (c === '}' || c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (c === 'r' && depth === 0 && /^return\b/.test(s.slice(i))) {
      // `return` 必须是独立语句（前面是边界），且不在任何 `{}`/`()`/`[]` 里
      const prev = s.slice(0, i).trimEnd().slice(-1);
      if (!prev || ';{}'.includes(prev)) return true;
    }
  }
  return false;
}

const URL_FIELDS = ['searchUrl', 'sortUrl', 'exploreUrl', 'apiUrl'] as const;

/**
 * `#1018` **RSS/订阅源规则**与**引擎契约**检查（`L120`–`L126`、`L130`）。
 *
 * 为什么单列：书源那套 `L004/L009` 假设「列表在 ruleSearch.bookList、正文在 ruleContent.content」，
 * 而 RSS 源的规则**直接挂顶层**（`ruleArticles`/`ruleNextPage`/`ruleTitle`…），`type=2` 还要求
 * 正文输出**纯 URL**。语料 99 个 RSS 源此前一条都没被体检过。
 */
function checkRssRules(raw: Record<string, unknown>, kind: SourceKind): LintFinding[] {
  if (kind !== 'rss') return [];
  const out: LintFinding[] = [];
  const s = (k: string): string => String(raw[k] ?? '').trim();
  const t = Number(raw['type'] ?? 0);
  const articles = s('ruleArticles');
  const content = s('ruleContent');
  const header = s('header');

  // L120 没配列表规则 ⇒ 走默认 RSS/Atom 解析（对普通 feed 正常；对网页站则列表恒空）
  if (!articles && !s('apiUrl')) {
    out.push({
      ruleId: 'L120',
      severity: 'info',
      field: 'ruleArticles',
      message: '未配 `ruleArticles`（走默认 RSS/Atom 解析）；若站点不是标准 feed，列表会是 0 条',
    });
  }

  // L122 `ruleNextPage` 是页码模板，但入口 URL 没有 `{{page}}` ⇒ 永远只第一页
  const nextPage = s('ruleNextPage');
  if (nextPage && /^(?:\{\{page\}\}|PAGE|page)$/i.test(nextPage)) {
    const urls = `${s('sortUrl')}\n${s('searchUrl')}\n${s('singleUrl')}`;
    // URL 由 JS 动态拼（`<js>`/`@js:`）时分页可能自己算页码 ⇒ 不判（避免误报）
    const jsUrl = /<js>|(?:^|\n)\s*@js:/.test(urls);
    if (!jsUrl && !urls.includes('{{page}}')) {
      out.push({
        ruleId: 'L122',
        severity: 'warn',
        field: 'ruleNextPage',
        message: '`ruleNextPage` 是页码模板，但 `sortUrl`/`searchUrl`/`singleUrl` 里没有 `{{page}}` ⇒ 分页不推进',
      });
    }
  }

  // L123 列表整段 JS 却 `return JSON.stringify(...)` ⇒ 真机拿到字符串（ClassCastException / 0 条）
  const artJs = wholeJsOf(articles);
  if (artJs && /return\s+JSON\.stringify\s*\(/.test(artJs)) {
    out.push({
      ruleId: 'L123',
      severity: 'warn',
      field: 'ruleArticles',
      message: '列表 `<js>` 返回 `JSON.stringify(...)`（字符串）⇒ 列表规则需要**数组/元素集合**',
      snippet: artJs.trim().slice(0, 90),
    });
  }

  // L125 `type=2`（视频直链型）却把 HTML 当正文 ⇒ 引擎把整串当 URL 喂播放器（黑屏 0:00）
  if (t === 2 && /<(?:video|script|style|html|body|iframe)\b/i.test(content)) {
    out.push({
      ruleId: 'L125',
      severity: 'error',
      field: 'ruleContent',
      message: '`type=2` 源的正文规则输出了 HTML ⇒ 引擎会把它当 URL 播放（黑屏/0:00）。改 `type=0` 或只输出直链',
    });
  }

  // L126 直链没有 `,{headers}` 且源 header 没声明 Referer ⇒ 防盗链站首播 403（提示性）
  if (t === 2 && content && !/,\s*\{/.test(content)) {
    let headerRef = '';
    if (header && !/^(?:<js>|@js:)/.test(header)) {
      try {
        const h = JSON.parse(header) as Record<string, unknown>;
        headerRef = String(Object.entries(h).find(([k]) => k.toLowerCase() === 'referer')?.[1] ?? '');
      } catch {
        /* header 不是合法 JSON 由 L103 报 */
      }
    }
    if (!headerRef && !/^(?:<js>|@js:)/.test(content)) {
      out.push({
        ruleId: 'L126',
        severity: 'info',
        field: 'ruleContent',
        message: '正文是裸直链且源未声明 Referer：若播放 403，补 `,{"headers":{"Referer":"…"}}` 或在 `header` 里声明 Referer',
      });
    }
  }

  return out;
}

/**
 * `#1018` **引擎契约依赖**（`L130`）：源用了「选项串 headers / `callTime()` / `getElements()`」
 * 这类最近才补齐的能力。这里不改源，只提示「升级/回退引擎时必须回跑对应单测」。
 */
function checkEngineContract(raw: Record<string, unknown>): LintFinding[] {
  const texts: string[] = [];
  collectStrings(raw['ruleContent'], texts);
  collectStrings(raw['ruleArticles'], texts);
  collectStrings(raw['ruleNextPage'], texts);
  collectStrings(raw['jsLib'], texts);
  collectStrings(raw['loginUrl'], texts);
  const blob = texts.join('\n');
  const used: string[] = [];
  if (/,\s*\{\s*["']?headers/.test(blob)) used.push('URL 选项串 `,{headers}`');
  if (/\bcallTime\s*\(/.test(blob)) used.push('`StrResponse.callTime()`');
  if (/\bgetElements\s*\(/.test(blob)) used.push('`java.getElements()` 数组语义');
  if (!used.length) return [];
  return [
    {
      ruleId: 'L130',
      severity: 'info',
      field: 'jsLib/规则',
      message: `依赖引擎契约：${used.join(' / ')} ⇒ 改引擎时必须回跑对应回归锁（#1016）`,
    },
  ];
}

/**
 * `#1033` **L131：源依赖了桥没实现的 `java.*`**（字段级定位）。
 *
 * 症状不是报错，而是**静默空值**：`java` 是 Proxy，未实现的属性拿到 `() => ''` ⇒
 * `ruleContent: '@js: java.someApi()'` 永远得到空串，人以为是选择器写错了。
 * 旧做法是 `checkRouting` 里手维护「未实现名单」，但名单在 `#526`/`#538`/`#540` 之后已过期
 * （okhttp3/JavaImporter/Bitmap 都落地了）⇒ 现在**口径 A：从桥导出**（`javaStubMethodNames()`），
 * 不手维护，桥加/删方法 lint 自动跟上。
 *
 * 只判 `java.<name>`：`source.*`（源变量）/ `Packages.*`（Java 类）各有自己的实现面，
 * 混在一起判会误报（`source.put` 之类不在本名单里）。
 */
/** 源里出现的一处 `java.<method>` 调用（字段级；同字段同名只留一条） */
export interface JavaUsage {
  field: string;
  method: string;
  snippet: string;
}

/**
 * 扫出源里所有 `java.<method>` 用法（**不判实现**）。
 *
 * `#1034` 抽出来给两处共用：`L131`（只留未实现的）与源医生的「能力缺口」汇总
 * （`diag/java-gaps.ts` 按方法聚合）。判据只有这一份 —— 汇总视图与 lint 不会各说各话。
 */
export function collectJavaUsages(raw: Record<string, unknown>): JavaUsage[] {
  const fields: readonly string[] = [...LINT_FIELDS, 'loginUrl', 'preloadJs', 'injectJs', 'startJs'];
  /**
   * 只认**方法调用**（`java.xxx(`）：
   * `java.lang.String` / `java.util.*` 这类是**包名**不是方法，按属性匹配会误报成「缺 lang/util」。
   */
  const re = /(?<![\w$.])java\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/g;
  const out: JavaUsage[] = [];
  const seen = new Set<string>();
  for (const k of fields) {
    if (raw[k] === undefined) continue;
    const leaves: Array<{ field: string; text: string }> = [];
    collectStringLeaves(raw[k], k, leaves);
    for (const { field, text } of leaves) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        const method = m[1]!;
        const key = `${field}\u0000${method}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const at = Math.max(0, m.index - 30);
        out.push({ field, method, snippet: text.slice(at, at + 80).replace(/\s+/g, ' ') });
      }
    }
  }
  return out;
}

/** 源里**调了但桥没实现**的 `java.*`（= L131 的判据；能力缺口汇总也用这一份） */
export function missingJavaUsages(raw: Record<string, unknown>): JavaUsage[] {
  const implemented = javaImplementedMethodSet();
  return collectJavaUsages(raw).filter((u) => !implemented.has(u.method));
}

function checkJavaMethods(raw: Record<string, unknown>): LintFinding[] {
  return missingJavaUsages(raw).map((u) => ({
    ruleId: 'L131',
    severity: 'warn',
    field: u.field,
    message: `\`java.${u.method}\` 桥里没有实现：调用会静默拿到空值（Proxy 兜底），不是选择器的问题`,
    snippet: u.snippet,
  }));
}

/** 整源 lint 入口 */
export function lintSource(raw: Record<string, unknown>, kind: SourceKind = 'legado'): LintFinding[] {
  const findings: LintFinding[] = [];
  const leaves: Array<{ field: string; text: string }> = [];
  for (const k of LINT_FIELDS) {
    if (raw[k] !== undefined) collectStringLeaves(raw[k], k, leaves);
  }
  for (const { field, text } of leaves) {
    // 列表字段：`ruleSearch.bookList` / `ruleToc.chapterList`（L004）；RSS 的 `ruleArticles`（L121）
    if (/(?:^|\.)ruleArticles$/.test(field)) findings.push(...checkListRule(field, text, 'L121'));
    else if (/(?:^|\.)(?:bookList|chapterList)$/.test(field)) findings.push(...checkListRule(field, text));
    // URL 字段整段 JS 的顶层 return（3.25 `invalid return`）
    if (URL_FIELDS.includes(field as (typeof URL_FIELDS)[number])) {
      const js = wholeJsOf(text);
      if (js && hasTopLevelReturn(js)) {
        findings.push({
          ruleId: 'L124',
          severity: 'warn',
          field,
          message: 'URL 字段的整段 `<js>` 被当表达式 eval，顶层 `return` 会 `invalid return` ⇒ 改成 IIFE',
          snippet: text.slice(0, 80),
        });
      }
    }
    // 规则文本通用检查（纯 JS 串会在 checkRuleText 里自动跳过 `##`/`@js:` 后缀那几条）
    findings.push(...checkRuleText(field, text));
    // JS 片段：可编译性 + 语法坑
    for (const chunk of jsChunksOf(text)) findings.push(...checkJsChunk(field, chunk));
  }
  findings.push(...checkRequiredFields(raw, kind));
  findings.push(...checkRouting(raw));
  // `#1018` 结构/归属（L100–L103）+ RSS 规则（L120–L126）+ 引擎契约（L130）
  findings.push(...validateSourceShape(raw, kind));
  findings.push(...checkRssRules(raw, kind));
  findings.push(...checkEngineContract(raw));
  findings.push(...checkJavaMethods(raw));
  return findings;
}

/** lint 表（**文档 + 稳定 id**；判据在 checkRuleText/checkListRule/checkJsChunk/checkRequiredFields） */
export const LINT_RULES: readonly LintRule[] = [
  { id: 'L001', title: '解构参数缺括号（`.map([a,b]=>`）', severity: 'error', scope: 'js', hint: '改成 `.map(([a,b])=>`' },
  { id: 'L002', title: 'JS 片段含不可见字符（零宽空格/BOM）', severity: 'error', scope: 'js', hint: '删除不可见字符（可自动修）' },
  { id: 'L003', title: '`@js:` 之后还有选择器/正则后缀', severity: 'warn', scope: 'text', hint: '把 `@js:` 移到规则最后一段' },
  { id: 'L004', title: '列表规则以属性读取结尾', severity: 'warn', scope: 'list', hint: '列表应给元素选择器（或 `@css:` 前缀），不要 `@text`/`@href` 收尾' },
  { id: 'L006', title: '`{{…}}` 占位符缺闭合', severity: 'warn', scope: 'text', hint: '补齐 `}}`' },
  { id: 'L007', title: 'POST 的 `body` 不是 String 形态', severity: 'warn', scope: 'text', hint: '用 `String(...)` 强转或写字符串字面量' },
  { id: 'L008', title: 'JS 语法错（`new Function` 编译失败）', severity: 'error', scope: 'js', hint: '按提示行修复；常见为未闭合正则/字符串缺引号' },
  { id: 'L009', title: '严格模式必填字段缺失', severity: 'info', scope: 'source', hint: '按 `书源输出模板_严格模式` 补齐' },
  { id: 'L010', title: '求值会被强留 L1（同步阻塞）', severity: 'info', scope: 'source', hint: '见 `needsJavaBridgeL1`：Java 桥未覆盖 / document 名单外 / 动态 eval' },
  { id: 'L011', title: '`searchUrl` 无关键词占位', severity: 'info', scope: 'source', hint: '加 `{{key}}` 或改成 POST 体' },  // —— `#1018` 结构/归属（source-schema.ts）——
  { id: 'L100', title: '未知顶层字段（Legado 导入会静默丢弃）', severity: 'warn', scope: 'source', hint: '确认拼写；本仓扩展位可保留' },
  { id: 'L101', title: '放错规则组 / 组内未知子键', severity: 'error', scope: 'source', hint: '`tocUrl` 属 `ruleBookInfo`；列表/正文键各归其组' },
  { id: 'L102', title: '必填字段缺失（按源类型）', severity: 'info', scope: 'source', hint: 'RSS 补 `sourceUrl`/`sourceName`；书源补 `bookSourceUrl`/`bookSourceName`' },
  { id: 'L103', title: '字段类型不符（header/规则组/类型）', severity: 'error', scope: 'source', hint: '`header` 必须是 JSON 对象字符串；规则组必须是对象' },
  // —— `#1018` RSS 规则 ——
  { id: 'L120', title: 'RSS 未配列表规则（走默认 feed 解析）', severity: 'info', scope: 'source', hint: '网页站需补 `ruleArticles`' },
  { id: 'L121', title: '`ruleArticles` 以属性读取结尾', severity: 'warn', scope: 'list', hint: '列表应给元素选择器' },
  { id: 'L122', title: '`ruleNextPage` 是页码模板但入口没有 `{{page}}`', severity: 'warn', scope: 'source', hint: '`sortUrl`/`searchUrl`/`singleUrl` 加 `{{page}}`' },
  { id: 'L123', title: '列表 `<js>` 返回 `JSON.stringify`（字符串）', severity: 'warn', scope: 'js', hint: '列表规则要返回数组/元素集合' },
  { id: 'L124', title: 'URL 字段整段 `<js>` 顶层 `return`', severity: 'warn', scope: 'js', hint: '改成 IIFE（`(function(){…})()`）' },
  { id: 'L125', title: '`type=2` 正文输出 HTML', severity: 'error', scope: 'source', hint: '改 `type=0` 或只输出直链' },
  { id: 'L126', title: '裸直链且未声明 Referer', severity: 'info', scope: 'source', hint: '补 `,{"headers":{"Referer":"…"}}`' },
  { id: 'L130', title: '依赖引擎契约（选项串/callTime/getElements）', severity: 'info', scope: 'source', hint: '改引擎时回跑对应回归锁' },
  { id: 'L131', title: '依赖桥未实现的 `java.*`（调用恒得空值）', severity: 'warn', scope: 'source', hint: '改本仓已实现的方法（名单从桥导出），或改成等效的分步规则' },
];
