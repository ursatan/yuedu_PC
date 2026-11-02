/**
 * `#715` **可执行规则 lint**（原 `#542`）—— `pnpm check:lint`
 *
 * 语料来源（`#715` 迁移）：**只读打开** `data/yuedu.db` 的 `sources` 表（`raw` 列 = 源 JSON）。
 * 旧的 `data/imported-sources.json` / `data/sources/book-482/` 在 `#651` 后已退役，
 * 继续读它们会让本脚本对当前库**恒 0 源**（等于空转）。
 *
 * 用法：
 *   npx tsx scripts/rule-lint.mts                  → 控制台摘要（按规则分组 + 样例）
 *   npx tsx scripts/rule-lint.mts --write          → 另写 docs/ref/rule-lint-<date>.md
 *   npx tsx scripts/rule-lint.mts --json           → 机器可读（stdout）
 *   npx tsx scripts/rule-lint.mts --fix-plan       → 另写 docs/ref/rule-lint-fix-plan-<date>.json（**不自动改源**）
 *   npx tsx scripts/rule-lint.mts --only L001,L008 → 只看指定规则
 *   npx tsx scripts/rule-lint.mts --limit 40       → 每组展示条数（默认 8）
 *   npx tsx scripts/rule-lint.mts --db <path>      → 指定源库（默认 data/yuedu.db / 环境变量 YUEDU_SOURCE_DB）
 *   npx tsx scripts/rule-lint.mts --selftest       → 不碰库，跑内置自检（CI 可跑）
 *
 * 判据来源：`packages/core/src/diag/rule-lint.ts` 的 lint 表（与医生脚本同口径）。
 * **本文件只补 L001/L002 两个检出缺口**（`#715`；core 不在本轮写权限内）：
 *  · L001 原先只认 `.map([a,b]=>` 的 **2 参数**形态 ⇒ 现改为括号配对扫描，任意参数个数 / 嵌套都认；
 *  · L002 原先只认 ZWSP/ZWNJ/ZWJ/BOM 四个码点 ⇒ 现覆盖全部**零宽/不可见格式字符**，
 *    并新增「同码点在正则/字符串字面量里有显式转义」的白名单（避免把**有意分隔符**删掉）。
 * 两个规则的 core 版本会被过滤掉，避免同一条重复计数。
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  LINT_FIELDS,
  LINT_RULES,
  collectStringLeaves,
  jsChunksOf,
  lintSource,
  sourceKindOf,
  type LintFinding,
  type SourceKind,
} from '../packages/core/src/diag/rule-lint';

const ROOT = resolve(import.meta.dirname, '..');
const REF_DIR = join(ROOT, 'docs', 'ref');
const DEFAULT_DB = process.env['YUEDU_SOURCE_DB'] ?? join(ROOT, 'data', 'yuedu.db');

const argv = process.argv.slice(2);
const has = (f: string): boolean => argv.includes(f);
const opt = (f: string): string | undefined => {
  const i = argv.indexOf(f);
  return i >= 0 ? argv[i + 1] : undefined;
};
const WRITE = has('--write');
const JSON_OUT = has('--json');
const FIX_PLAN = has('--fix-plan');
const SELFTEST = has('--selftest');
// 逗号 / 空格都认：Windows 下 `pnpm check:lint --only L001,L002` 会把逗号拆成空格
const ONLY = (opt('--only') ?? '')
  .split(/[,;，\s]+/)
  .map((s) => s.trim())
  .filter(Boolean);
const LIMIT = Math.max(1, Number(opt('--limit') ?? 8) || 8);
const DB_FILE = opt('--db') ?? DEFAULT_DB;
const TODAY = new Date().toISOString().slice(0, 10);

/* ------------------------------------------------------------------ *
 * 只读源库（不新增依赖：用 Node 内置 `node:sqlite`）
 * ------------------------------------------------------------------ */

interface SqlStatement {
  all(...args: unknown[]): unknown[];
  get(...args: unknown[]): unknown;
}
interface SqlDatabase {
  prepare(sql: string): SqlStatement;
  close(): void;
}
interface SqliteModule {
  DatabaseSync: new (file: string, options?: { readOnly?: boolean }) => SqlDatabase;
}

function loadSqlite(): SqliteModule {
  const g = process as unknown as { getBuiltinModule?: (id: string) => unknown };
  const mod = typeof g.getBuiltinModule === 'function' ? (g.getBuiltinModule('node:sqlite') as SqliteModule | undefined) : undefined;
  if (!mod || typeof mod.DatabaseSync !== 'function') {
    throw new Error('当前 Node 不支持 node:sqlite（需 ≥22.5）；源库是 SQLite，请升级 Node');
  }
  return mod;
}

export interface DbSource {
  name: string;
  id: string;
  kind: SourceKind;
  raw: Record<string, unknown>;
}

export interface DbLoadResult {
  dbFile: string;
  /** 库内总行数（含 vod 与坏行） */
  total: number;
  /** raw 不是合法 JSON 的行（坏行，跳过并计数，不静默） */
  broken: number;
  sources: DbSource[];
}

/**
 * **只读**打开源库。
 *
 * 为什么不用 `SourceDb.open()`：它会 `PRAGMA journal_mode=WAL` 并 `CREATE TABLE IF NOT EXISTS`，
 * 属于**写库**。lint 是纯读工具，不能因为「扫一遍」就改到正在被另一路写入的库。
 */
export function loadSourcesFromDb(file: string): DbLoadResult {
  if (!existsSync(file)) {
    throw new Error(
      `源库不存在：${file}\n` +
        `  · 默认路径是 data/yuedu.db（#651 之后的唯一源存储）；\n` +
        `  · 先启动一次服务（start-server.bat）让它建库，或用 --db / YUEDU_SOURCE_DB 指向别的库。`,
    );
  }
  const { DatabaseSync } = loadSqlite();
  let db: SqlDatabase;
  try {
    db = new DatabaseSync(file, { readOnly: true });
  } catch (e) {
    throw new Error(`以只读方式打开源库失败：${file}\n  原因：${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    let rows: Array<{ id: string; name: string | null; raw: string }>;
    try {
      rows = db.prepare('SELECT id, name, raw FROM sources').all() as Array<{ id: string; name: string | null; raw: string }>;
    } catch (e) {
      throw new Error(
        `源库 ${file} 里没有可读的 \`sources\` 表（${e instanceof Error ? e.message : String(e)}）。\n` +
          `  确认这是 #651 之后的源库；旧 JSON 源已退役，不再作为 lint 语料。`,
      );
    }
    let broken = 0;
    const sources: DbSource[] = [];
    for (const r of rows) {
      let raw: unknown;
      try {
        raw = JSON.parse(r.raw);
      } catch {
        broken++;
        continue;
      }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        broken++;
        continue;
      }
      const rec = raw as Record<string, unknown>;
      const name = String(r.name ?? rec['bookSourceName'] ?? rec['sourceName'] ?? rec['name'] ?? '').trim();
      sources.push({ name: name || '(无名字)', id: r.id, kind: sourceKindOf(rec), raw: rec });
    }
    return { dbFile: file, total: rows.length, broken, sources };
  } finally {
    db.close();
  }
}

/* ------------------------------------------------------------------ *
 * L002 字符集：全部「零宽 / 不可见格式字符」（BMP）
 * ------------------------------------------------------------------ */

interface InvisibleChar {
  cp: number;
  name: string;
}

/**
 * 刻意**不含**变体选择符（U+FE00–FE0F / U+E0100–E01EF）与 emoji 标签字符
 * （U+E0000–E007F）：它们是 emoji/文字呈现的合法组成部分（如旗帜、职业 emoji），
 * 删掉会拆坏可见字符 —— 那才是真正的误伤。
 */
export const INVISIBLE_CHARS: readonly InvisibleChar[] = [
  { cp: 0x00ad, name: 'SOFT HYPHEN' },
  { cp: 0x034f, name: 'COMBINING GRAPHEME JOINER' },
  { cp: 0x061c, name: 'ARABIC LETTER MARK' },
  { cp: 0x115f, name: 'HANGUL CHOSEONG FILLER' },
  { cp: 0x1160, name: 'HANGUL JUNGSEONG FILLER' },
  { cp: 0x17b4, name: 'KHMER VOWEL INHERENT AQ' },
  { cp: 0x17b5, name: 'KHMER VOWEL INHERENT AA' },
  { cp: 0x180e, name: 'MONGOLIAN VOWEL SEPARATOR' },
  { cp: 0x200b, name: 'ZERO WIDTH SPACE' },
  { cp: 0x200c, name: 'ZERO WIDTH NON-JOINER' },
  { cp: 0x200d, name: 'ZERO WIDTH JOINER' },
  { cp: 0x200e, name: 'LEFT-TO-RIGHT MARK' },
  { cp: 0x200f, name: 'RIGHT-TO-LEFT MARK' },
  { cp: 0x202a, name: 'LEFT-TO-RIGHT EMBEDDING' },
  { cp: 0x202b, name: 'RIGHT-TO-LEFT EMBEDDING' },
  { cp: 0x202c, name: 'POP DIRECTIONAL FORMATTING' },
  { cp: 0x202d, name: 'LEFT-TO-RIGHT OVERRIDE' },
  { cp: 0x202e, name: 'RIGHT-TO-LEFT OVERRIDE' },
  { cp: 0x2060, name: 'WORD JOINER' },
  { cp: 0x2061, name: 'FUNCTION APPLICATION' },
  { cp: 0x2062, name: 'INVISIBLE TIMES' },
  { cp: 0x2063, name: 'INVISIBLE SEPARATOR' },
  { cp: 0x2064, name: 'INVISIBLE PLUS' },
  { cp: 0x2066, name: 'LEFT-TO-RIGHT ISOLATE' },
  { cp: 0x2067, name: 'RIGHT-TO-LEFT ISOLATE' },
  { cp: 0x2068, name: 'FIRST STRONG ISOLATE' },
  { cp: 0x2069, name: 'POP DIRECTIONAL ISOLATE' },
  { cp: 0x206a, name: 'INHIBIT SYMMETRIC SWAPPING' },
  { cp: 0x206b, name: 'ACTIVATE SYMMETRIC SWAPPING' },
  { cp: 0x206c, name: 'INHIBIT ARABIC FORM SHAPING' },
  { cp: 0x206d, name: 'ACTIVATE ARABIC FORM SHAPING' },
  { cp: 0x206e, name: 'NATIONAL DIGIT SHAPING' },
  { cp: 0x206f, name: 'NOMINAL DIGIT SHAPING' },
  { cp: 0x3164, name: 'HANGUL FILLER' },
  { cp: 0xfeff, name: 'ZERO WIDTH NO-BREAK SPACE (BOM)' },
  { cp: 0xffa0, name: 'HALFWIDTH HANGUL FILLER' },
  { cp: 0xfff9, name: 'INTERLINEAR ANNOTATION ANCHOR' },
  { cp: 0xfffa, name: 'INTERLINEAR ANNOTATION SEPARATOR' },
  { cp: 0xfffb, name: 'INTERLINEAR ANNOTATION TERMINATOR' },
];

const INVISIBLE_BY_CP = new Map(INVISIBLE_CHARS.map((c) => [c.cp, c]));
const isInvisible = (cp: number): boolean => INVISIBLE_BY_CP.has(cp);

export const cpLabel = (cp: number): string => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;

/** 字符集的一行说明（控制台/报告共用，避免两处写漂） */
export function charsetLine(): string {
  return `L002 字符集 ${INVISIBLE_CHARS.length} 个码点：` + INVISIBLE_CHARS.map((c) => cpLabel(c.cp)).join(' ');
}

/* ------------------------------------------------------------------ *
 * 字面量扫描 + 显式转义白名单（L002）
 * ------------------------------------------------------------------ */

export interface TextSpan {
  start: number;
  end: number;
}

/**
 * 找**字符串字面量**与**正则字面量**的区间（用于白名单判据）。
 * 只做「够用」的扫描：注释跳过；引号按反斜杠转义；`/.../` 仅在「表达式起始位置」
 * （前一个有效字符是 `(` `[` `{` `,` `=` `:` `;` `!` `&` `|` `?` 运算符或行首）才当正则。
 * 这不是完整 JS 解析器，也不该是 —— 白名单只用来**减少误报**，拿不准就不豁免。
 */
export function literalSpans(text: string): TextSpan[] {
  const spans: TextSpan[] = [];
  const n = text.length;
  let i = 0;
  const prevSignificant = (at: number): string => {
    for (let j = at - 1; j >= 0; j--) {
      const c = text[j]!;
      if (!/\s/.test(c)) return c;
    }
    return '';
  };
  while (i < n) {
    const c = text[i]!;
    if (c === '/' && text[i + 1] === '/') {
      i += 2;
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const start = i;
      i++;
      while (i < n) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === c) {
          i++;
          break;
        }
        i++;
      }
      spans.push({ start, end: Math.min(i, n) });
      continue;
    }
    if (c === '/') {
      const prev = prevSignificant(i);
      const expressionStart = prev === '' || '([{,=:;!&|?+-*%^~<>'.includes(prev);
      if (expressionStart) {
        const start = i;
        i++;
        let inClass = false;
        let closed = false;
        while (i < n) {
          const d = text[i]!;
          if (d === '\\') {
            i += 2;
            continue;
          }
          if (d === '\n') break;
          if (d === '[') inClass = true;
          else if (d === ']') inClass = false;
          else if (d === '/' && !inClass) {
            i++;
            closed = true;
            break;
          }
          i++;
        }
        if (closed) {
          spans.push({ start, end: i });
          continue;
        }
      }
    }
    i++;
  }
  return spans;
}

/** 该码点在**同一字段文本**里是否有「写在字面量内的显式转义」（`\uXXXX` / `\u{XXXX}`） */
export function hasExplicitEscape(text: string, cp: number, spans = literalSpans(text)): boolean {
  const hex = cp.toString(16).toUpperCase().padStart(4, '0');
  const needles = [`\\u${hex}`, `\\u{${hex}}`].map((s) => s.toLowerCase());
  const lower = text.toLowerCase();
  for (const needle of needles) {
    let from = 0;
    while (from <= lower.length) {
      const at = lower.indexOf(needle, from);
      if (at < 0) break;
      if (spans.some((s) => at >= s.start && at < s.end)) return true;
      from = at + 1;
    }
  }
  return false;
}

/** 片段显示：把不可见字符换成 `⟨U+XXXX⟩`，截断到 120 字 */
export function snippetAround(text: string, at: number, radius = 30): string {
  const start = Math.max(0, at - radius);
  const end = Math.min(text.length, at + radius);
  let out = '';
  for (let i = start; i < end; i++) {
    const cp = text.charCodeAt(i);
    out += isInvisible(cp) ? `⟨${cpLabel(cp)}⟩` : text[i];
  }
  return `${start > 0 ? '…' : ''}${out.replace(/\s+/g, ' ').slice(0, 120)}${end < text.length ? '…' : ''}`;
}

/** L002：字段里全部不可见字符（同字段同码点合并成 1 条；有显式转义则豁免） */
export function invisibleFindings(field: string, text: string): LintFinding[] {
  const seen = new Map<number, { count: number; first: number }>();
  for (let i = 0; i < text.length; i++) {
    const cp = text.charCodeAt(i);
    if (!isInvisible(cp)) continue;
    const cur = seen.get(cp);
    if (cur) cur.count++;
    else seen.set(cp, { count: 1, first: i });
  }
  const out: LintFinding[] = [];
  if (!seen.size) return out;
  const spans = literalSpans(text);
  for (const [cp, hit] of seen) {
    if (hasExplicitEscape(text, cp, spans)) continue;
    const meta = INVISIBLE_BY_CP.get(cp)!;
    out.push({
      ruleId: 'L002',
      severity: 'error',
      field,
      message: `含 ${hit.count} 个不可见字符 ${cpLabel(cp)}（${meta.name}）⇒ JS 会 \`Invalid or unexpected token\` / 选择器会静默失配`,
      snippet: snippetAround(text, hit.first),
      fix: { field, search: String.fromCharCode(cp), replace: '', all: true },
    });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * L001 解构参数缺括号（任意参数个数）
 * ------------------------------------------------------------------ */

const ARRAY_METHODS = ['map', 'forEach', 'filter', 'some', 'every', 'find', 'findIndex', 'flatMap', 'sort'] as const;

export interface DestructuringHit {
  method: string;
  /** 解构里的参数个数（顶层逗号 + 1） */
  params: number;
  /** 原文可直接命中的片段（从 `.method(` 到 `=>`） */
  search: string;
  replace: string;
}

/** 顶层参数个数（嵌套解构 `[a,[b,c]]` 里的逗号不算） */
export function countTopLevelParams(bracket: string): number {
  let depth = 0;
  let count = 0;
  let hasAny = false;
  for (let i = 1; i < bracket.length - 1; i++) {
    const c = bracket[i]!;
    if (c === '[' || c === '{' || c === '(') depth++;
    else if (c === ']' || c === '}' || c === ')') depth--;
    else if (c === ',' && depth === 0) count++;
    else if (!/\s/.test(c)) hasAny = true;
  }
  return hasAny ? count + 1 : 0;
}

/** 从 `[` 找配对的 `]`（跳过引号内的括号；拿不准返回 -1） */
function matchBracket(text: string, open: number): number {
  let depth = 0;
  let quote = '';
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      continue;
    }
    if (c === '[') depth++;
    else if (c === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * L001：`.map([a,b] => …)` 这类**解构参数缺括号**。
 * 旧正则只认 2 个 `\w+` 参数；这里按括号配对 + 顶层逗号计数，`[a,b,c]`、`[a,b,c,d]`、
 * `[title,{id,url}]` 都能定位，且 `([a,b])=>`（已经正确）不会命中。
 */
export function destructuringHits(chunk: string): DestructuringHit[] {
  const out: DestructuringHit[] = [];
  const methodRe = new RegExp(`\\.(${ARRAY_METHODS.join('|')})\\s*\\(`, 'g');
  let m: RegExpExecArray | null;
  while ((m = methodRe.exec(chunk)) !== null) {
    let at = m.index + m[0].length;
    while (at < chunk.length && /\s/.test(chunk[at]!)) at++;
    if (chunk[at] !== '[') continue;
    const close = matchBracket(chunk, at);
    if (close < 0) continue;
    const bracket = chunk.slice(at, close + 1);
    let after = close + 1;
    while (after < chunk.length && /\s/.test(chunk[after]!)) after++;
    if (chunk.slice(after, after + 2) !== '=>') continue;
    const search = chunk.slice(m.index, after + 2);
    const bracketAt = search.indexOf('[');
    const closeAt = search.lastIndexOf(']');
    out.push({
      method: m[1]!,
      params: countTopLevelParams(bracket),
      search,
      // 字节级补丁：只在 `[` 前插 `(`、在 `]` 后插 `)`（空白与 `=>` 原样保留）
      replace: `${search.slice(0, bracketAt)}(${search.slice(bracketAt, closeAt + 1)})${search.slice(closeAt + 1)}`,
    });
  }
  return out;
}

/** L001 的逐片检查（`fix.search` 必须能在原文命中 —— 由 `--fix-plan` 的使用方保证） */
export function destructuringFindings(field: string, chunk: string): LintFinding[] {
  const out: LintFinding[] = [];
  for (const hit of destructuringHits(chunk)) {
    const bracket = hit.search.slice(hit.search.indexOf('['), hit.search.lastIndexOf(']') + 1);
    out.push({
      ruleId: 'L001',
      severity: 'error',
      field,
      message:
        `\`${hit.method}([${bracket.slice(1, -1)}])=>\` 解构参数缺括号（${hit.params} 个参数）` +
        `⇒ 应为 \`${hit.method}(([${bracket.slice(1, -1)}]))=>\``,
      snippet: hit.search.replace(/\s+/g, ' ').slice(0, 120),
      fix: { field, search: hit.search, replace: hit.replace },
    });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * 汇总
 * ------------------------------------------------------------------ */

export interface LintRow extends LintFinding {
  source: string;
  id: string;
  kind: SourceKind;
}

/** 逐字段跑 L002 + L001（core 的同规则结果会被过滤，见文件头） */
export function enhancedFindings(raw: Record<string, unknown>): LintFinding[] {
  const out: LintFinding[] = [];
  const leaves: Array<{ field: string; text: string }> = [];
  for (const k of LINT_FIELDS) {
    if (raw[k] !== undefined) collectStringLeaves(raw[k], k, leaves);
  }
  for (const { field, text } of leaves) {
    out.push(...invisibleFindings(field, text));
    for (const chunk of jsChunksOf(text)) out.push(...destructuringFindings(field, chunk));
  }
  return out;
}

/** 对一个源的完整 lint（core 表 + 本轮补的 L001/L002） */
export function lintSourceEnhanced(raw: Record<string, unknown>, kind: SourceKind): LintFinding[] {
  const core = lintSource(raw, kind).filter((f) => f.ruleId !== 'L001' && f.ruleId !== 'L002');
  return [...core, ...enhancedFindings(raw)];
}

export function scanSources(sources: readonly DbSource[], only: readonly string[] = []): LintRow[] {
  const rows: LintRow[] = [];
  for (const s of sources) {
    if (s.kind === 'vod') continue; // 影视配置不套书源规则（与医生同口径）
    let findings: LintFinding[];
    try {
      findings = lintSourceEnhanced(s.raw, s.kind);
    } catch (e) {
      findings = [
        {
          ruleId: 'L008',
          severity: 'error',
          field: '-',
          message: `lint 内部异常：${e instanceof Error ? e.message : String(e)}`,
        },
      ];
    }
    for (const f of findings) {
      if (only.length && !only.includes(f.ruleId)) continue;
      rows.push({ ...f, source: s.name, id: s.id, kind: s.kind });
    }
  }
  return rows;
}

/* ------------------------------------------------------------------ *
 * 内置自检（`--selftest`；不碰真实库）
 * ------------------------------------------------------------------ */

export function runSelftest(): string[] {
  const fail: string[] = [];
  const eq = (ok: boolean, msg: string): void => {
    if (!ok) fail.push(msg);
  };
  // L001：任意参数个数
  for (const n of [2, 3, 4]) {
    const params = ['a', 'b', 'c', 'd'].slice(0, n).join(',');
    const hit = destructuringHits(`var x = list.map([${params}] => 1);`)[0];
    eq(!!hit, `L001 应命中 ${n} 参数解构`);
    eq(hit?.params === n, `L001 参数计数应为 ${n}，实得 ${hit?.params}`);
  }
  const nested = destructuringHits('list.forEach([title, {id, url}] => 1)')[0];
  eq(nested?.params === 2, `L001 嵌套解构应按顶层逗号计 2 参数，实得 ${nested?.params}`);
  eq(destructuringHits('list.map(([a,b]) => 1)').length === 0, 'L001 已带括号的正确写法不应命中');
  eq(destructuringHits('list.map([a,b])').length === 0, 'L001 非箭头函数不应命中');
  const f = lintSourceEnhanced({ bookSourceUrl: 'https://t.test', ruleExplore: { bookList: '@js:list.map([a,b,c]=>1)' } }, 'legado').find(
    (x) => x.ruleId === 'L001',
  );
  eq(!!f?.fix, 'L001 应带可自动修补丁');
  eq(!!f?.fix && '@js:list.map([a,b,c]=>1)'.includes(f.fix.search), 'L001 fix.search 必须能在原文命中');
  // L002：全字符集 + 白名单
  for (const cp of [0x200b, 0x200c, 0x200d, 0xfeff, 0x00ad, 0x2060, 0x3164]) {
    eq(INVISIBLE_BY_CP.has(cp), `L002 字符集应包含 ${cpLabel(cp)}`);
  }
  const raw = `var a = "x${String.fromCharCode(0x200b)}y"; a`;
  eq(invisibleFindings('ruleContent.content', raw).length === 1, 'L002 裸零宽字符应命中');
  const escaped = `var sep = '\\u200B'; var a = "x${String.fromCharCode(0x200b)}y"; a`;
  eq(invisibleFindings('ruleContent.content', escaped).length === 0, 'L002 同字段显式转义应豁免（有意分隔符）');
  eq(invisibleFindings('ruleContent.content', 'var a = "xy"; a').length === 0, 'L002 正常文本不应命中');
  return fail;
}

/* ------------------------------------------------------------------ *
 * CLI
 * ------------------------------------------------------------------ */

function main(): void {
  if (SELFTEST) {
    const fail = runSelftest();
    if (fail.length) {
      console.error(`自检失败 ${fail.length} 项：\n  ` + fail.join('\n  '));
      process.exit(1);
    }
    console.log(`自检通过（L001 任意参数 / L002 ${INVISIBLE_CHARS.length} 码点 + 转义白名单）`);
    return;
  }

  const loaded = loadSourcesFromDb(DB_FILE);
  if (loaded.broken) {
    console.error(`⚠️ 源库里有 ${loaded.broken} 行 raw 不是合法 JSON，已跳过（不静默少算）`);
  }
  const vodCount = loaded.sources.filter((s) => s.kind === 'vod').length;
  const scanned = loaded.sources.length - vodCount;
  const rows = scanSources(loaded.sources, ONLY);

  const byRule = new Map<string, LintRow[]>();
  for (const r of rows) {
    const arr = byRule.get(r.ruleId) ?? [];
    arr.push(r);
    byRule.set(r.ruleId, arr);
  }

  if (JSON_OUT) {
    console.log(
      JSON.stringify(
        {
          date: TODAY,
          dbFile: loaded.dbFile,
          total: loaded.total,
          scanned,
          skippedVod: vodCount,
          broken: loaded.broken,
          findings: rows.length,
          byRule: Object.fromEntries([...byRule].map(([k, v]) => [k, v.length])),
          charset: INVISIBLE_CHARS,
          rows,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(`规则 lint（#715）· 库 ${loaded.dbFile} · 语料 ${scanned} 源（跳过 vod ${vodCount}；库内 ${loaded.total} 行）· 发现 ${rows.length} 条`);
  console.log(charsetLine());
  if (ONLY.length) console.log(`仅看：${ONLY.join(', ')}`);
  for (const rule of LINT_RULES) {
    const list = byRule.get(rule.id) ?? [];
    if (!list.length) continue;
    const icon = rule.severity === 'error' ? '🔴' : rule.severity === 'warn' ? '🟡' : '🔵';
    const fixable = list.filter((x) => x.fix).length;
    console.log(`\n${icon} ${rule.id} ${rule.title} ⇒ ${list.length} 条${fixable ? `（可自动修 ${fixable}）` : ''}  · ${rule.hint}`);
    for (const r of list.slice(0, LIMIT)) {
      const loc = r.line ? `｜第 ${r.line} 行` : '';
      console.log(`   · [${r.ruleId}] ${r.source}（id=${r.id}）— ${r.field}${loc}：${r.message}`);
      if (r.snippet) console.log(`       ${r.snippet.replace(/\s+/g, ' ').slice(0, 120)}`);
    }
    if (list.length > LIMIT) console.log(`   … 另有 ${list.length - LIMIT} 条（--limit 调整）`);
  }

  if (WRITE) {
    mkdirSync(REF_DIR, { recursive: true });
    const out = join(REF_DIR, `rule-lint-${TODAY}.md`);
    const lines: string[] = [
      `# 规则 lint 报告（${TODAY}）`,
      '',
      `> \`pnpm check:lint --write\` 产物（自动生成，勿手改）。`,
      `> 语料：\`${loaded.dbFile}\` · 库内 ${loaded.total} 行 · 扫描 ${scanned} 源（跳过 vod ${vodCount}）· 发现 ${rows.length} 条。`,
      '> 判据 = `packages/core/src/diag/rule-lint.ts` 的 lint 表 + `scripts/rule-lint.mts` 的 L001/L002 补丁（#715）。',
      '',
      `## L002 字符集（${INVISIBLE_CHARS.length} 个码点）`,
      '',
      '| 码点 | 名称 |',
      '|---|---|',
      ...INVISIBLE_CHARS.map((c) => `| ${cpLabel(c.cp)} | ${c.name} |`),
      '',
      '白名单：同一字段里出现该码点的**显式转义**（`\\uXXXX` / `\\u{XXXX}`，且位于字符串或正则字面量内）⇒ 视为有意分隔符，不报。',
      '',
      '| 规则 | 级别 | 条数 | 可自动修 | 说明 |',
      '|---|---|---|---|---|',
    ];
    for (const rule of LINT_RULES) {
      const list = byRule.get(rule.id) ?? [];
      const fixable = list.filter((x) => x.fix).length;
      lines.push(`| ${rule.id} | ${rule.severity} | ${list.length} | ${fixable} | ${rule.title} |`);
    }
    lines.push('');
    for (const rule of LINT_RULES) {
      const list = byRule.get(rule.id) ?? [];
      if (!list.length) continue;
      lines.push(`## ${rule.id} ${rule.title}（${list.length} 条）`, '', `修法：${rule.hint}`, '');
      lines.push('| 源名称 | 源 id | 字段 | 行 | 提示 | 片段 |', '|---|---|---|---|---|---|');
      for (const r of list) {
        const esc = (s: string | undefined): string => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 120);
        lines.push(`| ${esc(r.source)} | \`${esc(r.id)}\` | \`${r.field}\` | ${r.line ?? ''} | ${esc(r.message)} | \`${esc(r.snippet)}\` |`);
      }
      lines.push('');
    }
    writeFileSync(out, lines.join('\n'), 'utf-8');
    console.log(`\n已写 ${out}`);
  }

  if (FIX_PLAN) {
    mkdirSync(REF_DIR, { recursive: true });
    const seen = new Set<string>();
    const fixes = rows
      .filter((r) => r.fix)
      .filter((r) => {
        const key = `${r.id}|${r.fix!.field}|${r.fix!.search}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((r) => ({
        source: r.source,
        sourceId: r.id,
        from: 'db',
        ruleId: r.ruleId,
        field: r.fix!.field,
        search: r.fix!.search,
        replace: r.fix!.replace,
        all: r.fix!.all === true,
        note: r.message,
      }));
    const out = join(REF_DIR, `rule-lint-fix-plan-${TODAY}.json`);
    writeFileSync(out, JSON.stringify({ date: TODAY, dbFile: loaded.dbFile, count: fixes.length, fixes }, null, 2), 'utf-8');
    console.log(`已写补丁清单 ${out}（${fixes.length} 条，**未自动改源**，需人审后应用）`);
  }
}

/** 只有被直接执行时才跑 CLI（测试可以 import 纯函数而不触发扫描） */
const entry = (process.argv[1] ?? '').replace(/\\/g, '/');
if (/scripts\/rule-lint\.mts$/.test(entry) || /scripts\/rule-lint\.(?:js|ts)$/.test(entry)) {
  try {
    main();
  } catch (e) {
    console.error(`规则 lint 失败：${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
}

export { main };
