// 用途：统计语料中「JS 规则里 .select('[未加引号值]')」的规模（类BP 的真实影响面）
// 用法：node tmp/scan-js-select-attr.mjs
import fs from 'node:fs';
import path from 'node:path';
const DIR = 'data/sources/book-482';
const SEL = /\.select\s*\(\s*(['"`])((?:[^\\]|\\.)*?)\1\s*\)/g;
const IDENT = /\[[A-Za-z_][\w:.-]*[!~^$*]?=[^"'\[\]]+\]/g;
const OK = /^\[[A-Za-z_][\w:.-]*[!~^$*]?=[-\w\u00a0-\uffff]+\]$/;
let srcs = 0;
const hits = new Map();
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.json'))) {
  let o; try { o = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { continue; }
  const found = [];
  const walk = (v) => {
    if (typeof v === 'string') {
      if (!v.includes('.select(')) return;
      SEL.lastIndex = 0; let m;
      while ((m = SEL.exec(v))) {
        for (const a of m[2].match(IDENT) ?? []) if (!OK.test(a)) found.push(a);
      }
      return;
    }
    if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  walk(o);
  if (found.length) { srcs++; for (const h of found) hits.set(h, (hits.get(h) ?? 0) + 1); }
}
console.log('语料文件数                    :', fs.readdirSync(DIR).filter((x) => x.endsWith('.json')).length);
console.log('JS 规则 select() 含未加引号值源数 :', srcs);
console.log('--- 明细 ---');
for (const [k, n] of [...hits.entries()].sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(4), k);
