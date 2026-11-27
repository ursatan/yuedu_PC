/** RULE_PARSE 失败聚类（probe-failures.json → 模式分布） */
const { existsSync } = require('node:fs');
const SRC = 'F:/yuedu_PC/probe-failures.json';
if (!existsSync(SRC)) {
  console.error('[cluster-rp] 缺少探针数据: ' + SRC);
  console.error('[cluster-rp] 该文件是 scripts/probe-legado.mjs 的产出，不属于仓库内容。');
  console.error('[cluster-rp] 请先在仓库根目录运行: node scripts/probe-legado.mjs');
  process.exit(1);
}
const f = require(SRC);
const rp = f.filter((x) => x.error.startsWith('RULE_PARSE'));
console.log('RULE_PARSE 总数:', rp.length);
const patterns = new Map();
for (const x of rp) {
  const msg = x.error.replace(/^RULE_PARSE@parse:\s*/, '');
  let key;
  if (/without 'new'/.test(msg)) key = "构造器无 new: " + (msg.match(/constructor (\w+)/)?.[1] ?? '?');
  else if (/is not a function/.test(msg)) key = 'not a function: ' + (msg.match(/(\S+) is not a function/)?.[1] ?? '');
  else if (/is not defined/.test(msg)) key = 'not defined: ' + (msg.match(/(\w+) is not defined/)?.[1] ?? '');
  else if (/Cannot read propert/.test(msg)) key = "空值访问: " + (msg.match(/reading '(\w+)'/)?.[1] ?? msg.slice(0, 40));
  else if (/Invalid selector|is not a valid/.test(msg)) key = 'CSS 非法: ' + msg.slice(0, 50);
  else key = msg.slice(0, 70);
  const rec = patterns.get(key) ?? { n: 0, samples: [] };
  rec.n++;
  if (rec.samples.length < 3) rec.samples.push(`${x.name}[${x.action}]`);
  patterns.set(key, rec);
}
const sorted = [...patterns.entries()].sort((a, b) => b[1].n - a[1].n);
for (const [k, rec] of sorted) console.log(`[${rec.n}] ${k}\n   · ` + rec.samples.join('\n   · '));
