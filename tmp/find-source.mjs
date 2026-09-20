/**
 * 从任意源存储 JSON 里按名字/URL 找源并打印规则（结构自适应：递归收集所有含 bookSourceUrl 的对象）。
 * 用法：node tmp/find-source.mjs <名字片段|url片段> [存储文件...]
 */
import { readFileSync, existsSync } from 'node:fs';

const needle = process.argv[2];
const files = process.argv.slice(3).length
  ? process.argv.slice(3)
  : ['data/imported-sources.json', 'data/sources/book-482'];

const found = [];
function walk(node, file) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const x of node) walk(x, file);
    return;
  }
  if (typeof node['bookSourceUrl'] === 'string') found.push({ file, src: node });
  for (const v of Object.values(node)) walk(v, file);
}

for (const f of files) {
  if (f.endsWith('/') || !existsSync(f)) continue;
  try {
    walk(JSON.parse(readFileSync(f, 'utf-8')), f);
  } catch {
    /* 非 JSON（目录）跳过 */
  }
}

const hit = found.find((x) => String(x.src['bookSourceName'] ?? '').includes(needle)) ??
  found.find((x) => String(x.src['bookSourceUrl'] ?? '').includes(needle));
console.log(`扫描到 ${found.length} 个源定义；匹配：${hit ? '有' : '无'}`);
if (!hit) process.exit(1);
const s = hit.src;
console.log(`### ${s['bookSourceName']}  |  ${s['bookSourceUrl']}  |  ${hit.file}`);
for (const sect of ['ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent', 'ruleExplore']) {
  const r = s[sect];
  if (!r || typeof r !== 'object') continue;
  console.log(`[${sect}]`);
  for (const [k, v] of Object.entries(r)) console.log(`  ${k} = ${JSON.stringify(String(v))}`);
}
for (const k of ['jsLib', 'header', 'loginUrl', 'loginUi', 'loginCheckJs']) {
  if (s[k]) console.log(`[${k}] ${JSON.stringify(String(s[k]))}`);
}
