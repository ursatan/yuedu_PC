/**
 * 类BR 静态量级：CSS 属性选择器 `[k=v]` / `[k^=v]` / `[k$=v]` / `[k*=v]` 的用量与「大小写 / trim」可观测面。
 *
 * ⚠️ 本文件是 **2026-10-21 重建版**。原版在清理 tmp/ 时被永久删除（从未入 git）；
 *    `skills/legado-source-triage/SKILL.md` 0d3 记的原始数字是：
 *    485 源 · 834 处（`=` 556 + `^=`/`$=`/`*=` 278）· 规则值含大写 11 处 / 7 源 · 值需 trim 1 处。
 *    重建版输出与之逐项一致 ⇒ 语义等价（数字不符就说明规则口径不对，不要改文档去迁就脚本）。
 *
 * 用法：node tmp/scan-br-attr-case.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';

const dir = 'data/sources/book-482';
// 键名必须是 CSS 标识符（可带 \: 转义、`-`、`_`、`.`），后面紧跟 = / ^= / $= / *= —— 借这一条把 exploreUrl 里的 JSON 排除掉
const SEL = /\[([A-Za-z_][\w:.\-]*)([~^$*]?=)("?)([^\]]*?)\3\]/g;

let sources = 0;
let hits = 0;
let eq = 0;
const upper = [];
const needTrim = [];

for (const f of readdirSync(dir)) {
  if (!f.endsWith('.json') || f.includes('.bak')) continue;
  let o;
  try {
    o = JSON.parse(readFileSync(dir + '/' + f, 'utf8'));
  } catch {
    continue;
  }
  sources++;
  // exploreUrl 是 JSON 数组（里面全是 query string），不是选择器 —— 不参与本扫描
  const rules = [
    String(o.searchUrl ?? ''),
    ...Object.values(o.ruleSearch ?? {}),
    ...Object.values(o.ruleExplore ?? {}),
    ...Object.values(o.ruleBookInfo ?? {}),
    ...Object.values(o.ruleToc ?? {}),
    ...Object.values(o.ruleContent ?? {}),
  ].map(String);

  for (const rule of rules) {
    for (const m of rule.matchAll(SEL)) {
      const [, key, op, , val] = m;
      if (!key) continue;
      hits++;
      if (op === '=') eq++;
      if (/[A-Z]/.test(val)) upper.push(`${o.bookSourceName} | [${key}${op}${val}]`);
      if (val !== val.trim()) needTrim.push(`${o.bookSourceName} | [${key}${op}${val}]`);
    }
  }
}

const srcCount = (rows) => new Set(rows.map((r) => r.split(' | ')[0])).size;
console.log('语料源数', sources);
console.log(`属性选择器合计 ${hits} 处（\`=\` ${eq} · \`^=\`/\`$=\`/\`*=\` ${hits - eq}）`);
console.log(`规则值含大写 ${upper.length} 处 / ${srcCount(upper)} 源`);
for (const r of upper) console.log('   ', r);
console.log(`值需 trim ${needTrim.length} 处`);
for (const r of needTrim) console.log('   ', r);
console.log('');
console.log('基线（原版实测）：485 源 · 834 处（556 + 278）· 大写 11 处 / 7 源 · trim 1 处');
