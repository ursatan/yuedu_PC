/** 复刻 documentNeedsL1：看七猫各段脚本里 document 的**名单外**用法 */
import { readFileSync } from 'node:fs';

const src = JSON.parse(readFileSync('data/sources/book-482/https___api-bc.wtzw.com_____API.json', 'utf-8'));
const s = Array.isArray(src) ? src[0] : src;
const lib = String(s.jsLib ?? '');
const MEMBERS = 'documentElement|body|head|title|getElementsByTagName|getElementById|querySelector|querySelectorAll';
const RE = new RegExp(`\\bdocument\\s*\\.\\s*(?:${MEMBERS})\\b`, 'g');

const parts: Array<[string, string]> = [
  ['exploreUrl', String(s.exploreUrl ?? '')],
  ['ruleExplore.bookList', String(s.ruleExplore?.bookList ?? '')],
  ['ruleExplore.bookUrl', String(s.ruleExplore?.bookUrl ?? '')],
];
for (const [label, code] of parts) {
  const blob = lib + code;
  const stripped = blob.replace(RE, ' ');
  const hits = [...stripped.matchAll(/.{0,30}\bdocument\b.{0,30}/g)].slice(0, 4).map((m) => m[0].replace(/\s+/g, ' '));
  console.log(`\n## ${label}: 名单外剩余 ${hits.length} 处`);
  for (const h of hits) console.log('   …', h);
}
