/**
 * `#542` **可执行规则 lint**（P2-c）—— `pnpm check:lint`
 *
 * 用法：
 *   npx tsx scripts/rule-lint.mts                  → 控制台摘要（按规则分组 + 样例）
 *   npx tsx scripts/rule-lint.mts --write          → 另写 docs/ref/rule-lint-<date>.md
 *   npx tsx scripts/rule-lint.mts --json           → 机器可读（stdout）
 *   npx tsx scripts/rule-lint.mts --fix-plan       → 另写 docs/ref/rule-lint-fix-plan-<date>.json（**不自动改源**）
 *   npx tsx scripts/rule-lint.mts --only L001,L008 → 只看指定规则
 *   npx tsx scripts/rule-lint.mts --limit 40       → 每组展示条数（默认 8）
 *
 * 判据全部来自 `packages/core/src/diag/rule-lint.ts` 的**表**（与医生脚本同口径、与引擎
 * `needsJavaBridgeL1` 同一实现）—— 本脚本只负责「取语料 + 汇总 + 落盘」，不再写第二份判据。
 */
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LINT_RULES, lintSource, type LintFinding, type SourceKind } from '../packages/core/src/diag/rule-lint';

const ROOT = resolve(import.meta.dirname, '..');
const IMPORTED = join(ROOT, 'data', 'imported-sources.json');
const BOOK_DIR = join(ROOT, 'data', 'sources', 'book-482');
const REF_DIR = join(ROOT, 'docs', 'ref');

const argv = process.argv.slice(2);
const has = (f: string): boolean => argv.includes(f);
const opt = (f: string): string | undefined => {
  const i = argv.indexOf(f);
  return i >= 0 ? argv[i + 1] : undefined;
};
const WRITE = has('--write');
const JSON_OUT = has('--json');
const FIX_PLAN = has('--fix-plan');
const ONLY = (opt('--only') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const LIMIT = Math.max(1, Number(opt('--limit') ?? 8) || 8);
const TODAY = new Date().toISOString().slice(0, 10);

type Raw = Record<string, unknown>;
interface Src {
  name: string;
  id: string;
  kind: SourceKind;
  raw: Raw;
  from: 'imported' | 'book-482';
}

/** 与 `scripts/source-doctor.mts` 同一套分流（legado / rss / vod） */
function kindOf(raw: Raw): SourceKind {
  if (raw['apiUrl']) return 'vod';
  if (raw['sourceUrl'] && (raw['ruleArticles'] || raw['ruleTitle'])) return 'rss';
  return 'legado';
}

function loadAll(): Src[] {
  const out: Src[] = [];
  if (existsSync(IMPORTED)) {
    const j = JSON.parse(readFileSync(IMPORTED, 'utf-8')) as { sources?: Array<Record<string, unknown>> };
    for (const s of j.sources ?? []) {
      const raw = (s['raw'] && typeof s['raw'] === 'object' ? s['raw'] : s) as Raw;
      out.push({
        name: String(s['name'] ?? raw['bookSourceName'] ?? ''),
        id: String(s['id'] ?? ''),
        kind: kindOf(raw),
        raw,
        from: 'imported',
      });
    }
  }
  if (existsSync(BOOK_DIR)) {
    for (const f of readdirSync(BOOK_DIR)) {
      if (!f.endsWith('.json')) continue;
      let d: unknown;
      try {
        d = JSON.parse(readFileSync(join(BOOK_DIR, f), 'utf-8'));
      } catch {
        continue;
      }
      for (const s of Array.isArray(d) ? d : [d]) {
        if (!s || typeof s !== 'object') continue;
        const raw = s as Raw;
        out.push({
          name: String(raw['bookSourceName'] ?? f),
          id: f.replace(/\.json$/, ''),
          kind: kindOf(raw),
          raw,
          from: 'book-482',
        });
      }
    }
  }
  return out;
}

interface Row extends LintFinding {
  source: string;
  id: string;
  from: string;
  kind: SourceKind;
}

const all = loadAll();
const rows: Row[] = [];
for (const s of all) {
  if (s.kind === 'vod') continue; // 影视配置不套书源规则（与医生同口径）
  for (const f of lintSource(s.raw, s.kind)) {
    if (ONLY.length && !ONLY.includes(f.ruleId)) continue;
    rows.push({ ...f, source: s.name, id: s.id, from: s.from, kind: s.kind });
  }
}

const byRule = new Map<string, Row[]>();
for (const r of rows) {
  const arr = byRule.get(r.ruleId) ?? [];
  arr.push(r);
  byRule.set(r.ruleId, arr);
}

if (JSON_OUT) {
  console.log(JSON.stringify({ date: TODAY, total: all.length, rows }, null, 2));
  process.exit(0);
}

console.log(`规则 lint（#542）· 语料 ${all.length} 源（跳过 vod）· 发现 ${rows.length} 条`);
for (const rule of LINT_RULES) {
  const list = byRule.get(rule.id) ?? [];
  if (!list.length) continue;
  const icon = rule.severity === 'error' ? '🔴' : rule.severity === 'warn' ? '🟡' : '🔵';
  const fixable = list.filter((x) => x.fix).length;
  console.log(`\n${icon} ${rule.id} ${rule.title} ⇒ ${list.length} 条${fixable ? `（可自动修 ${fixable}）` : ''}  · ${rule.hint}`);
  for (const r of list.slice(0, LIMIT)) {
    const loc = r.line ? `｜第 ${r.line} 行` : '';
    console.log(`   · [${r.from === 'imported' ? '导入' : '内置'}] ${r.source.slice(0, 26)} — ${r.field}${loc}：${r.message}`);
    if (r.snippet) console.log(`       ${r.snippet.replace(/\s+/g, ' ').slice(0, 100)}`);
  }
  if (list.length > LIMIT) console.log(`   … 另有 ${list.length - LIMIT} 条（--limit 调整）`);
}

if (WRITE) {
  mkdirSync(REF_DIR, { recursive: true });
  const out = join(REF_DIR, `rule-lint-${TODAY}.md`);
  const lines: string[] = [
    `# 规则 lint 报告（${TODAY}）`,
    '',
    `> \`pnpm check:lint --write\` 产物（自动生成，勿手改）。语料 ${all.length} 源（跳过 vod）。`,
    '> 判据 = `packages/core/src/diag/rule-lint.ts` 的 lint 表；每条均可复跑。',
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
    lines.push('| 源 | 字段 | 行 | 提示 | 片段 |', '|---|---|---|---|---|');
    for (const r of list) {
      const esc = (s: string | undefined): string => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 120);
      lines.push(`| ${esc(r.source)} | \`${r.field}\` | ${r.line ?? ''} | ${esc(r.message)} | \`${esc(r.snippet)}\` |`);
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
      const key = `${r.from}|${r.id}|${r.fix!.field}|${r.fix!.search}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((r) => ({
      source: r.source,
      sourceId: r.id,
      from: r.from,
      ruleId: r.ruleId,
      field: r.fix!.field,
      search: r.fix!.search,
      replace: r.fix!.replace,
      all: r.fix!.all === true,
      note: r.message,
    }));
  const out = join(REF_DIR, `rule-lint-fix-plan-${TODAY}.json`);
  writeFileSync(out, JSON.stringify({ date: TODAY, count: fixes.length, fixes }, null, 2), 'utf-8');
  console.log(`已写补丁清单 ${out}（${fixes.length} 条，**未自动改源**，需人审后应用）`);
}
