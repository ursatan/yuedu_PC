/**
 * 泄漏二分（第二轮）：把「组合规则」拆成「段结构」与「JS 体」两个变量分别量。
 * 用法：pnpm exec tsx --expose-gc tmp/probe-leak2.mts <源名>
 */
import { readFileSync } from 'node:fs';
import { AnalyzeRule, createJsEvaluator, createVariableStore, parseHtml } from '../packages/core/src/index';

const html = readFileSync('tmp/sw-toc-d1.html', 'utf8');
const BASE = 'https://www.shuww.com/book/37491/d1.html';
const variables = createVariableStore();
const jsEval = createJsEvaluator({ variables });
const env = { baseUrl: BASE, variables, jsEval, jsEvalSync: jsEval };
const dom = parseHtml(html, BASE);
const ca = new AnalyzeRule(env).setContent(dom.root as never, BASE);
const els = await ca.getElements('.ph_list.0@.br-b-1@a');
console.log('元素数', els.length);
const mb = () => process.memoryUsage().heapUsed / 1048576;

const RULES: Array<[string, string]> = [
  ['单 CSS 段 text', 'text'],
  ['纯替换段', 'onclick##read_tz\\((\\d+)\\);##$1'],
  ['纯 JS 段', '@js:\nurl=baseUrl.replace(/d\\d+/,result)'],
  ['替换段 + 空 JS 体', 'onclick##read_tz\\((\\d+)\\);##$1\n@js:\n"x"'],
  ['CSS 段 + 空 JS 体', 'text\n@js:\n"x"'],
  ['组合（真实）', 'onclick##read_tz\\((\\d+)\\);##$1\n@js:\nurl=baseUrl.replace(/d\\d+/,result)'],
  ['组合（真实，再跑一次）', 'onclick##read_tz\\((\\d+)\\);##$1\n@js:\nurl=baseUrl.replace(/d\\d+/,result)'],
  ['{{baseUrl}} 复合段', '{{baseUrl}}##$##d1.html'],
];

for (const [label, rule] of RULES) {
  global.gc?.();
  const before = mb();
  const ROUNDS = 100;
  for (let i = 0; i < ROUNDS; i++) {
    await new AnalyzeRule(env).setContent(els[i % els.length] as never, BASE).getString(rule);
  }
  const after = mb();
  console.log(`${label.padEnd(22)} → ${(after - before).toFixed(1)}MB（${(((after - before) / ROUNDS) * 1024).toFixed(0)}KB/次）`);
}
process.exit(0);
