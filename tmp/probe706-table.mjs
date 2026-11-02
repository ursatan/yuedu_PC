// 从 tmp/706-apply-report.json 生成 rounds 文档要用的 35 行明细表（避免手抄错）。
import fs from 'node:fs';
const r = JSON.parse(fs.readFileSync('tmp/706-apply-report.json', 'utf8'));
const CH = { '\u200B': 'ZWSP(U+200B)', '\u200C': 'ZWNJ(U+200C)', '\u200D': 'ZWJ(U+200D)', '\uFEFF': 'BOM(U+FEFF)' };
const rows = r.results.map((x) => {
  const oldNew =
    x.ruleId === 'L002'
      ? `\`${CH[x.search] ?? '?'} ×${x.occurrences}\` → \`⟨删除⟩\``
      : `\`${x.search}\` → \`${x.replace}\``;
  return `| ${x.n} | ${x.ruleId} | ${x.source} | \`${x.dbId || '-'}\` | \`${x.field}\` | ${oldNew} | ${x.status}${x.note ? '（' + x.note.replace(/\|/g, '/') + '）' : ''} |`;
});
const md = [
  '| # | 类型 | 源名称 | 源 id | 字段路径 | 旧值 → 新值 | 结果 |',
  '|---|---|---|---|---|---|---|',
  ...rows,
].join('\n');
fs.writeFileSync('tmp/706-table.md', md);
console.log(md);
