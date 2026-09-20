/**
 * 语料普查：「只有 ##替换##、没有选择器」的规则（Legado AnalyzeRule.kt:343 的跳过分支）。
 *
 * 语义：rule 为空 且 replaceRegex 非空 → **不做 mode 求值**，直接把当前 result（元素/对象）
 * `toString()` 后过替换正则。典型形态：
 *   ruleSearch.bookUrl = '##href="//m.qidian.com/chapter/(\\d+)/0/"##{{ho}}/book/$1/###'
 * 用法：pnpm exec tsx tmp/probe-clean-census.mts
 */
import { readFileSync, readdirSync } from 'node:fs';
import { splitClean } from '../packages/core/src/selector/rule-analyzer';

const DIR = 'data/sources/book-482';
const SECTIONS = ['ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent', 'ruleExplore'];
const decode = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

let total = 0;
const hits: Array<{ src: string; field: string; raw: string }> = [];
for (const f of readdirSync(DIR)) {
  if (!f.endsWith('.json')) continue;
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) as Record<string, unknown>;
  } catch {
    continue;
  }
  if (typeof d['bookSourceUrl'] !== 'string') continue;
  total++;
  for (const sect of SECTIONS) {
    const r = d[sect];
    if (!r || typeof r !== 'object') continue;
    for (const [k, v] of Object.entries(r as Record<string, unknown>)) {
      if (typeof v !== 'string') continue;
      const clean = splitClean(decode(v));
      if (clean.rule.trim() === '' && clean.replaceRegex) {
        hits.push({ src: String(d['bookSourceName'] ?? f), field: `${sect}.${k}`, raw: decode(v).slice(0, 120) });
      }
    }
  }
}
console.log(`扫描 ${total} 源；「无选择器 + 有替换」的规则 ${hits.length} 处`);
const byField = new Map<string, number>();
for (const h of hits) byField.set(h.field, (byField.get(h.field) ?? 0) + 1);
console.log('按字段：', [...byField.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}=${n}`).join(' '));
console.log('按源数：', new Set(hits.map((h) => h.src)).size);
for (const h of hits.slice(0, 12)) console.log(`  ${h.src} | ${h.field} | ${h.raw.replace(/\s+/g, ' ')}`);
