/** 七猫 category（explore）各段脚本的路由判定 + 触发原因 */
import { readFileSync } from 'node:fs';
import { needsJavaBridgeL1, WORKER_PACKAGES_PREFIXES } from '../packages/core/src/selector/java-bridge';

const src = JSON.parse(readFileSync('data/sources/book-482/https___api-bc.wtzw.com_____API.json', 'utf-8'));
const s = Array.isArray(src) ? src[0] : src;
const lib = String(s.jsLib ?? '');
const parts: Array<[string, string]> = [
  ['exploreUrl', String(s.exploreUrl ?? '')],
  ['ruleExplore.bookList', String(s.ruleExplore?.bookList ?? '')],
  ['ruleExplore.bookUrl', String(s.ruleExplore?.bookUrl ?? '')],
  ['ruleToc.chapterUrl', String(s.ruleToc?.chapterUrl ?? '')],
  ['ruleContent.content', String(s.ruleContent?.content ?? '')],
];
for (const [label, code] of parts) {
  const blob = lib + code;
  const ver = needsJavaBridgeL1(blob);
  const doc = /\bdocument\s*[.[(]/.test(blob);
  const paths = new Set<string>();
  const re = /\bPackages\s*\.\s*([\w$]+(?:\s*\.\s*[\w$]+)*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(blob)) !== null) paths.add(m[1].replace(/\s+/g, ''));
  const uncovered = [...paths].filter((p) => !WORKER_PACKAGES_PREFIXES.some((pre) => p === pre || p.startsWith(pre + '.')));
  console.log(`${label.padEnd(22)} => ${ver ? 'L1' : 'worker'} | document=${doc} | 未覆盖路径=${uncovered.length ? uncovered.join(',') : '无'}`);
}
