/**
 * 按名字 dump 一个书源的规则（排查用）。
 *
 * 用法：node tmp/dump-source.mjs 宜搜小说 [字段过滤词]
 *   过滤词可选：只打印键名/值里含该词的项（如 `intro`、`content`、`init`）。
 *
 * 为什么要有这个工具：排查必须"看规则原文"，而 482 个源里按名字找 + 逐字段打印
 * 每次手写 python 太慢（而且 json 里 HTML 实体要反转义）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'data/sources/book-482';
const name = process.argv[2];
const filter = process.argv[3] ?? '';
if (!name) {
  console.error('用法: node tmp/dump-source.mjs <源名关键词> [字段过滤词]');
  process.exit(1);
}

const unescape = (s) =>
  String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

const files = readdirSync(DIR).filter((f) => f.endsWith('.json'));
let hit = 0;
for (const f of files) {
  let d;
  try {
    d = JSON.parse(readFileSync(join(DIR, f), 'utf-8'));
  } catch {
    continue;
  }
  const nm = String(d.bookSourceName ?? '');
  if (!nm.includes(name)) continue;
  hit++;
  console.log('='.repeat(100));
  console.log(`### ${nm} | ${d.bookSourceUrl} | type=${d.bookSourceType} | group=${d.bookSourceGroup ?? ''}`);
  console.log(`    file: ${f}`);
  const dumpObj = (label, o) => {
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if (v === '' || v == null) continue;
      const key = `${label}.${k}`;
      const val = unescape(typeof v === 'string' ? v : JSON.stringify(v));
      if (filter && !(key.toLowerCase().includes(filter.toLowerCase()) || val.toLowerCase().includes(filter.toLowerCase()))) continue;
      console.log(`  ${key} = ${JSON.stringify(val)}`);
    }
  };
  for (const k of ['header', 'searchUrl', 'exploreUrl', 'loginUrl']) {
    if (d[k]) {
      const val = unescape(String(d[k]));
      if (filter && !(k.toLowerCase().includes(filter.toLowerCase()) || val.toLowerCase().includes(filter.toLowerCase()))) continue;
      console.log(`  ${k} = ${JSON.stringify(val)}`);
    }
  }
  dumpObj('Search', d.ruleSearch);
  dumpObj('Explore', d.ruleExplore);
  dumpObj('BookInfo', d.ruleBookInfo);
  dumpObj('Toc', d.ruleToc);
  dumpObj('Content', d.ruleContent);
  if (d.jsLib) console.log(`  jsLib = ${JSON.stringify(unescape(String(d.jsLib)).slice(0, 400))}`);
}
if (!hit) console.log(`未找到匹配「${name}」的源`);
else console.log(`\n命中 ${hit} 个源`);
