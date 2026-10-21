/**
 * `#387` 语料面：JS 源码位（`@js:` 体 / `<js>` 段）里出现 `{{}}` 插值的量级。
 *
 * ⚠️ 本文件是 **2026-10-21 重建版**。原版在清理 tmp/ 时被永久删除（当时没入 git），
 *    `docs/live/notes-387-rss-login.md` §5 记的原版输出是 **183 处 / 109 源**。
 *    重建版**未能复现该数字**（口径不可考：原版可能扫了更大的语料或含 exploreUrl），
 *    因此本文档只保证「怎么数」是确定的，数字以本版实测为准：
 *      · 纯 JS 段口径：81 处 / 39 源
 *      · 整条规则口径（含选择器前缀）：119 处 / 60 源
 *    ⇒ 183/109 仅作历史取证，不要用它的比例去推结论。
 *
 * 用法：node tmp/scan-js-brace.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';

const dir = 'data/sources/book-482';
const RULE_KEYS = ['ruleSearch', 'ruleExplore', 'ruleBookInfo', 'ruleToc', 'ruleContent'];

/** 从一条规则串里取出所有 JS 源码位（`@js:` 之后的整体 + 每个 `<js>…</js>` 体） */
function jsBodies(rule) {
  const out = [];
  if (/^\s*@js:/.test(rule)) out.push(rule.replace(/^\s*@js:/, ''));
  for (const m of rule.matchAll(/<js>([\s\S]*?)<\/js>/g)) out.push(m[1]);
  return out;
}

const segHit = { n: 0, src: new Set() }; // 含 {{ 的 JS 段
const ruleHit = { n: 0, src: new Set() }; // 含 {{ 且带 @js:/<js> 的整条规则
let sources = 0;

for (const f of readdirSync(dir)) {
  if (!f.endsWith('.json') || f.includes('.bak')) continue;
  let o;
  try {
    o = JSON.parse(readFileSync(dir + '/' + f, 'utf8'));
  } catch {
    continue;
  }
  sources++;
  const fields = [String(o.searchUrl ?? '')];
  for (const k of RULE_KEYS) fields.push(...Object.values(o[k] ?? {}));
  for (const rule of fields.map(String)) {
    for (const body of jsBodies(rule)) {
      if (/\{\{/.test(body)) {
        segHit.n++;
        segHit.src.add(o.bookSourceName);
      }
    }
    if (/@js:|<js>/.test(rule) && /\{\{[\s\S]*?\}\}/.test(rule)) {
      ruleHit.n++;
      ruleHit.src.add(o.bookSourceName);
    }
  }
}

console.log('语料源数', sources);
console.log(`纯 JS 段口径：含 \`{{\` 的段 ${segHit.n} 处 / ${segHit.src.size} 源`);
console.log(`整条规则口径：${ruleHit.n} 处 / ${ruleHit.src.size} 源`);
console.log('');
console.log('原版记录（09-28）：183 处 / 109 源 —— 见 docs/live/notes-387-rss-login.md §5');
