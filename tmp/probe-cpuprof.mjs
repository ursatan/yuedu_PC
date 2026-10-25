/**
 * 解析 .cpuprofile：按 self time 聚合，输出热点排行。
 * 用法：node tmp/probe-cpuprof.mjs <file.cpuprofile> [topN]
 */
import fs from 'node:fs';

const file = process.argv[2];
const topN = Number(process.argv[3] ?? 30);
/** inclusive 模式：只统计「采样栈里出现过 pkgFilter 且其上若干层仍在 pkgFilter」的时间 */
const mode = process.argv[4] ?? 'self';
const pkgFilter = process.argv[5] ?? 'packages/';
const prof = JSON.parse(fs.readFileSync(file, 'utf8'));

const byId = new Map();
for (const n of prof.nodes) byId.set(n.id, n);

const total = prof.samples.length || 1;
const dur = (prof.endTime - prof.startTime) / 1000;
const self = new Map();
for (const s of prof.samples) self.set(s, (self.get(s) ?? 0) + 1);

// 重建 parent 链（samples 是 node id，timeDeltas 可选）
const parentOf = new Map();
for (const n of prof.nodes) for (const c of n.children ?? []) parentOf.set(c, n.id);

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

if (mode === 'incl') {
  /**
   * inclusive：**把每个采样的时间记给「栈里最深的那层属于 pkgFilter 的帧」**
   * ⇒ 得到「每段本仓代码及其调用出去的时间」排行（能看出长尾散在哪）。
   */
  const agg = new Map();
  for (let i = 0; i < prof.samples.length; i++) {
    let id = prof.samples[i];
    const seen = [];
    while (id !== undefined && byId.has(id)) {
      const cf = byId.get(id).callFrame;
      const url = (cf.url || '').replace(/\\/g, '/');
      if (url.includes(pkgFilter)) {
        seen.push(`${cf.functionName || '(anonymous)'} @ ${url.replace(/^file:\/\/\/F:\/yuedu_PC\//, '')}:${cf.lineNumber + 1}`);
      }
      id = parentOf.get(id);
    }
    if (!seen.length) continue;
    const ms = dur / prof.samples.length;
    for (const k of seen.slice(0, 1)) agg.set(k, (agg.get(k) ?? 0) + ms);
  }
  const list = [...agg].sort((a, b) => b[1] - a[1]);
  console.log(`--- inclusive top (depthest frame in ${pkgFilter}) ---`);
  for (const [k, ms] of list.slice(0, topN)) {
    console.log(`${ms.toFixed(0).padStart(6)}ms  ${k}`);
  }
  process.exit(0);
}

console.log('--- self time top ---');
for (const r of rows.slice(0, topN)) {
  if (r.ms < 20) break;
  console.log(`${r.ms.toFixed(0).padStart(6)}ms ${((r.cnt / total) * 100).toFixed(1).padStart(5)}%  ${r.key}`);
}
