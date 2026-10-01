// 用途：扫描语料，统计「属性选择器未加引号值」的规模（#129 类缺陷）
// 用法：node tmp/scan-attr-quote.mjs
import fs from 'node:fs';
import path from 'node:path';

const DIR = 'data/sources/book-482';
// [name op= value]  value 未加引号（首字符非引号）
const RE = /\[\s*([A-Za-z_][\w:.-]*)\s*(!=|\^=|\$=|\*=|\~=|=)\s*([^"'\[\]][^"'\[\]]*)\]/g;
// CSS 标识符允许：字母数字 - _ 以及非 ASCII；其余（如 ':' '.' '#' ' ' 等）需引号
const IDENT_OK = /^[-\w\u00a0-\uffff]+$/;

const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'));
let hitSources = 0;
const byRule = new Map();
const colonSources = new Set();
for (const f of files) {
  let o;
  try { o = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { continue; }
  const hits = [];
  const walk = (v) => {
    if (typeof v === 'string') {
      RE.lastIndex = 0;
      let m;
      while ((m = RE.exec(v))) {
        const val = m[3];
        if (!IDENT_OK.test(val)) {
          hits.push(m[0]);
          if (val.includes(':')) colonSources.add(f);
        }
      }
      return;
    }
    if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  walk(o);
  if (hits.length) {
    hitSources++;
    for (const h of hits) byRule.set(h, (byRule.get(h) ?? 0) + 1);
  }
}
console.log('语料文件数        :', files.length);
console.log('命中「未加引号值」源数 :', hitSources);
console.log('其中值含冒号的源数     :', colonSources.size);
console.log('--- 出现次数 Top 15 ---');
for (const [k, n] of [...byRule.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(String(n).padStart(4), k);
