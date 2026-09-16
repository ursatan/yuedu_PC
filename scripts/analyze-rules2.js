// RULE_PARSE 完整错误模式聚类（基于 rp-detail.json）
const d = require(process.cwd() + '/rp-detail.json');
const patterns = new Map();
for (const x of d) {
  const msg = (x.full + ' | ' + x.input).replace(/^RULE_PARSE@parse:\s*/, '');
  let key;
  if (/without 'new'/.test(msg)) key = '构造器无 new: ' + (msg.match(/constructor (\w+)/)?.[1] ?? '?');
  else if (/is not a function/.test(msg)) key = 'not a function: ' + (msg.match(/(\S+) is not a function/)?.[1] ?? '');
  else if (/is not defined/.test(msg)) key = 'not defined: ' + (msg.match(/(\w+) is not defined/)?.[1] ?? '');
  else if (/Cannot read propert/.test(msg)) key = '空值: ' + (msg.match(/Cannot read propert[^"|]*/)?.[0] ?? '').slice(0, 60);
  else if (/L1|暂不支持/.test(msg)) key = 'L1 不支持';
  else if (/Unexpected|SyntaxError|Invalid|lexer|parser/i.test(msg)) key = '语法: ' + msg.slice(0, 60);
  else key = msg.slice(0, 80);
  const rec = patterns.get(key) ?? { n: 0, samples: [] };
  rec.n++;
  if (rec.samples.length < 3) rec.samples.push(x.name + ' [' + x.action + ']');
  patterns.set(key, rec);
}
const sorted = [...patterns.entries()].sort((a, b) => b[1].n - a[1].n);
console.log('RULE_PARSE 采样', d.length, '，模式分布：');
for (const [k, rec] of sorted) {
  console.log(`[${rec.n}] ${k}\n   · ` + rec.samples.join('\n   · '));
}
