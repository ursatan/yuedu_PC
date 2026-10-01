// 用途：统计语料里 jsoup 属性运算符 ~=（正则）/ !=（取反）的规模与形态（类BQ 影响面）
// 用法：node tmp/scan-jsoup-attr-ops.mjs
import fs from 'node:fs';
import path from 'node:path';
const DIR = 'data/sources/book-482';
const BRACKET = /\[([^\[\]]*)\]/g;
const META = /[\\^$.*+?()\[\]{}|]/;
const tilde = new Map();
const neq = new Map();
let tildeSrc = new Set(), neqSrc = new Set(), metaPat = 0;
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.json'))) {
  const o = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
  const walk = (v) => {
    if (typeof v === 'string') {
      BRACKET.lastIndex = 0; let m;
      while ((m = BRACKET.exec(v))) {
        const inner = m[1];
        const t = /^([\w:.-]+)\s*~=\s*(.+)$/s.exec(inner.trim());
        if (t) { const k = `[${t[1]}~=${t[2]}]`; tilde.set(k, (tilde.get(k) ?? 0) + 1); tildeSrc.add(f); if (META.test(t[2])) metaPat++; }
        const n = /^([\w:.-]+)\s*!=\s*(.+)$/s.exec(inner.trim());
        if (n) { const k = `[${n[1]}!=${n[2]}]`; neq.set(k, (neq.get(k) ?? 0) + 1); neqSrc.add(f); }
      }
      return;
    }
    if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  walk(o);
}
console.log('~= 总出现次数        :', [...tilde.values()].reduce((a, b) => a + b, 0), '｜涉及源:', tildeSrc.size);
console.log('  其中模式含正则元字符:', metaPat, '（这些只能按正则算，CSS 分词必错）');
console.log('!= 总出现次数        :', [...neq.values()].reduce((a, b) => a + b, 0), '｜涉及源:', neqSrc.size);
console.log('--- ~= 明细（按次数） ---');
for (const [k, n] of [...tilde.entries()].sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(4), k);
console.log('--- != 明细 ---');
for (const [k, n] of [...neq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(String(n).padStart(4), k);
