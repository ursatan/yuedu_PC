/** 对比两份基线的阶段级变化（只看「由失败变通过」/「由通过变失败」） */
import { readFileSync } from 'node:fs';

const [fileA, fileB] = process.argv.slice(2);
const A = JSON.parse(readFileSync(fileA, 'utf8'));
const B = JSON.parse(readFileSync(fileB, 'utf8'));
const old = new Map(A.sources.map((s) => [s.name, s]));

/** 某阶段的「通过」判定：search 看 ok；其它阶段看 对象存在且 ok !== false */
function passed(stage, s) {
  if (!s) return false;
  if (stage === 'search') return Boolean(s.search?.ok);
  if (stage === 'detail') return Boolean(s.detail && s.detail.ok !== false);
  if (stage === 'toc') return Boolean(s.toc && s.toc.ok !== false);
  return Boolean(s.content && s.content.ok !== false);
}
function detail(stage, s) {
  if (stage === 'search') {
    const x = s?.search;
    return x?.ok ? `n=${x.n}` : String(x?.err ?? x?.error ?? '空');
  }
  const x = s?.[stage];
  if (!x) return '无';
  if (x.err) return String(x.err).slice(0, 60);
  const n = x.n ?? x.chapters?.length ?? x.paragraphs?.length;
  return n === undefined ? 'ok' : `n=${n}`;
}

let worse = 0;
let better = 0;
const rows = [];
for (const s of B.sources) {
  const o = old.get(s.name);
  if (!o) continue;
  const bits = [];
  for (const stage of ['search', 'detail', 'toc', 'content']) {
    const a = passed(stage, o);
    const b = passed(stage, s);
    if (a !== b) {
      if (b) better++;
      else worse++;
      bits.push(`${b ? 'BETTER' : 'WORSE'} ${stage} (${detail(stage, s)})`);
    }
  }
  if (bits.length) rows.push([s.name, bits.join(' | ')]);
}
for (const [name, info] of rows) console.log(`[${info.includes('WORSE') ? 'W' : 'B'}] ${name} :: ${info}`);
console.log(`SUMMARY better=${better} worse=${worse}`);
