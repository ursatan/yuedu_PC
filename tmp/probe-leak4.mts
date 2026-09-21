/** 泄漏定位（第三轮）：直接量「求值器 + 各种绑定形态」与「CSS 段」的成本 */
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
const el = els[0] as unknown;
const mb = () => process.memoryUsage().heapUsed / 1048576;

async function bench(label: string, fn: () => Promise<unknown> | unknown, rounds = 100) {
  global.gc?.();
  const before = mb();
  for (let i = 0; i < rounds; i++) await fn();
  const after = mb();
  console.log(`${label.padEnd(30)} → ${(after - before).toFixed(1)}MB（${(((after - before) / rounds) * 1024).toFixed(0)}KB/次）`);
}

await bench('jsEval result=单元素', () => jsEval('"x"', { result: el, baseUrl: BASE }));
await bench('jsEval result=元素数组', () => jsEval('"x"', { result: els, baseUrl: BASE }));
await bench('jsEval 无绑定', () => jsEval('"x"'));
await bench('jsEval result=字符串', () => jsEval('"x"', { result: '25651880', baseUrl: BASE }));
await bench('CSS 段 getElements(text)', () => new AnalyzeRule(env).setContent(el as never, BASE).getElements('text'));
await bench('CSS 段 getString(text)', () => new AnalyzeRule(env).setContent(el as never, BASE).getString('text'));
await bench('JS 段（单段规则）', () => new AnalyzeRule(env).setContent(el as never, BASE).getString('@js:"x"'));
await bench('CSS+JS 两段', () => new AnalyzeRule(env).setContent(el as never, BASE).getString('text\n@js:"x"'), 50);
await bench('syncEval 走 jsEvalSync', () => jsEval('"x"', { result: els, baseUrl: BASE }));
process.exit(0);
