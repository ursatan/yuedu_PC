/** 真泄漏 vs 未回收垃圾：每轮循环后再 gc() 复测 */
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
  const noGc = mb();
  global.gc?.();
  global.gc?.();
  const afterGc = mb();
  console.log(
    `${label.padEnd(28)} 未 GC=${(noGc - before).toFixed(1)}MB  强制 GC 后=${(afterGc - before).toFixed(1)}MB` +
      `（${(((afterGc - before) / rounds) * 1024).toFixed(0)}KB/次）`,
  );
}

await bench('parseHtml ×200', () => parseHtml('<div class="x">hello</div>'), 200);
await bench('jsEval("x")', () => jsEval('"x"', { result: el, baseUrl: BASE }));
await bench('CSS+JS 两段', () => new AnalyzeRule(env).setContent(el as never, BASE).getString('text\n@js:"x"'), 50);
await bench('CSS 段单独', () => new AnalyzeRule(env).setContent(el as never, BASE).getString('text'), 50);
process.exit(0);
