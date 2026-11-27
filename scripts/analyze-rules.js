// RULE_PARSE 错误模式聚类
const { existsSync } = require('node:fs');
const SRC = process.cwd() + '/probe-failures.json';
if (!existsSync(SRC)) {
  console.error('[analyze-rules] 缺少探针数据: ' + SRC);
  console.error('[analyze-rules] 该文件是 scripts/probe-legado.mjs 的产出，不属于仓库内容。');
  console.error('[analyze-rules] 请先在仓库根目录运行: node scripts/probe-legado.mjs');
  process.exit(1);
}
const f = require(SRC);
const rp = f.filter((x) => x.error.startsWith('RULE_PARSE'));
const patterns = new Map();
for (const x of rp) {
  const msg = x.error.replace(/^RULE_PARSE@parse:\s*/, '');
  let key;
  if (/cannot be invoked without 'new'/.test(msg)) {
    key = "构造器无 new 调用: " + (msg.match(/Class constructor (\w+)/)?.[1] ?? '?');
  } else if (/is not a function/.test(msg)) {
    key = 'not a function: ' + (msg.match(/(\S+) is not a function/)?.[1] ?? '');
  } else if (/is not defined/.test(msg)) {
    key = 'not defined: ' + (msg.match(/(\S+) is not defined/)?.[1] ?? '');
  } else if (/L1 沙箱/.test(msg)) {
    key = 'L1 不支持: ' + (msg.match(/java\.\w+/)?.[0] ?? '');
  } else if (/Unexpected token|SyntaxError|Invalid|unexpected/i.test(msg)) {
    key = '语法/解析: ' + msg.slice(0, 60);
  } else if (/Cannot read|null|undefined/.test(msg)) {
    key = '空值访问: ' + msg.slice(0, 60);
  } else {
    key = msg.slice(0, 70);
  }
  const rec = patterns.get(key) ?? { n: 0, samples: [] };
  rec.n++;
  if (rec.samples.length < 3) rec.samples.push(x.name + ' [' + x.action + ']');
  patterns.set(key, rec);
}
const sorted = [...patterns.entries()].sort((a, b) => b[1].n - a[1].n);
console.log('RULE_PARSE 总数:', rp.length, '，模式分布：');
for (const [k, rec] of sorted) {
  console.log(`\n[${rec.n}] ${k}\n   · ` + rec.samples.join('\n   · '));
}
