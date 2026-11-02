/**
 * `#706`：对**当前源库**（`data/yuedu.db`）跑 lint，补上 `scripts/rule-lint.mts` 的语料缺口。
 *
 * 为什么另写：`scripts/rule-lint.mts` 只读 `data/imported-sources.json` + `data/sources/book-482/`，
 * 而这两个位置在本机**都已不存在**（源已迁 SQLite）⇒ `pnpm check:lint` 现在跑出来是 0 源。
 * 判据仍然复用 `packages/core/src/diag/rule-lint.ts` 的 `lintSource()`（同一张表，不另写一套）。
 *
 * 用法：npx tsx tmp/probe706-lint-db.mts [out.json]
 */
import fs from 'node:fs';
import { lintSource, sourceKindOf } from '../packages/core/src/diag/rule-lint';
import type { LintFinding } from '../packages/core/src/diag/rule-lint';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
const db = new DatabaseSync('data/yuedu.db', { readOnly: true });
const rows = db.prepare('SELECT id, name, raw FROM sources').all() as Array<{ id: string; name: string; raw: string }>;

const byRule: Record<string, number> = {};
const bySource: Array<{ id: string; name: string; findings: Array<{ ruleId: string; field: string; message: string; snippet?: string }> }> = [];
let parseFail = 0;
for (const r of rows) {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(r.raw);
  } catch {
    parseFail++;
    continue;
  }
  let findings: LintFinding[] = [];
  try {
    findings = lintSource(raw, sourceKindOf(raw));
  } catch (e) {
    findings = [{ ruleId: 'LINT_THROW', severity: 'error', field: '-', message: String(e) }];
  }
  if (!findings.length) continue;
  for (const f of findings) byRule[f.ruleId] = (byRule[f.ruleId] ?? 0) + 1;
  bySource.push({
    id: r.id,
    name: r.name,
    findings: findings.map((f) => ({ ruleId: f.ruleId, field: f.field, message: f.message, snippet: f.snippet })),
  });
}

const out = process.argv[2];
if (out) fs.writeFileSync(out, JSON.stringify({ rows: rows.length, parseFail, byRule, bySource }, null, 1));
console.log('sources', rows.length, 'parseFail', parseFail);
console.log('byRule', JSON.stringify(byRule, null, 1));
console.log('sourcesWithFindings', bySource.length);
const focus = bySource.filter((s) => s.findings.some((f) => f.ruleId === 'L001' || f.ruleId === 'L002'));
console.log('L001/L002 sources', focus.length);
for (const s of focus) {
  console.log(`  ${s.name} [${s.id}] => ${s.findings.filter((f) => f.ruleId === 'L001' || f.ruleId === 'L002').map((f) => `${f.ruleId}:${f.field}`).join(' ')}`);
}
