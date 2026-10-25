/**
 * 解析 .cpuprofile：按 self time 聚合，输出热点排行。
 * 用法：node tmp/probe-cpuprof.mjs <file.cpuprofile> [topN]
 */
import fs from 'node:fs';

const file = process.argv[2];
const topN = Number(process.argv[3] ?? 30);
const prof = JSON.parse(fs.readFileSync(file, 'utf8'));

const byId = new Map();
for (const n of prof.nodes) byId.set(n.id, n);

const self = new Map();
const total = prof.samples.length || 1;
for (const s of prof.samples) self.set(s, (self.get(s) ?? 0) + 1);

const dur = (prof.endTime - prof.startTime) / 1000;
const rows = [];
for (const [id, cnt] of self) {
  const n = byId.get(id);
  if (!n) continue;
  const cf = n.callFrame;
  const name = cf.functionName || '(anonymous)';
  const url = (cf.url || '').replace(/^file:\/\/\/F:\/yuedu_PC\//, '').replace(/\\/g, '/');
  const key = `${name} @ ${url}:${cf.lineNumber + 1}`;
  rows.push({ key, cnt, ms: (cnt / total) * dur });
}
rows.sort((a, b) => b.ms - a.ms);

console.log(`samples=${total} 墙钟≈${dur.toFixed(0)}ms  file=${file.split(/[\\/]/).pop()}`);
console.log('--- self time top ---');
for (const r of rows.slice(0, topN)) {
  if (r.ms < 20) break;
  console.log(`${r.ms.toFixed(0).padStart(6)}ms ${((r.cnt / total) * 100).toFixed(1).padStart(5)}%  ${r.key}`);
}
