/** 探针：非 JS 段产出的 result 形态（bridgeDom 的入参）——判断是否命中 parseHtml-per-item 分支 */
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
console.log('元素数', els.length, '| el 构造器', (el as object)?.constructor?.name);

const ea = new AnalyzeRule(env).setContent(el as never, BASE);
for (const rule of ['text', 'onclick', 'a@text']) {
  const out = await ea.getElements(rule);
  const first = out[0];
  const desc = first === null ? 'null' : typeof first;
  console.log(`getElements(${JSON.stringify(rule)}) → n=${out.length} 首项类型=${desc}`);
}
const syncText = ea.syncGetString('text');
console.log('syncGetString(text) =', JSON.stringify(syncText).slice(0, 80));

// parseHtml 单次留存成本
global.gc?.();
const m0 = process.memoryUsage().heapUsed / 1048576;
for (let i = 0; i < 200; i++) parseHtml('<div class="x">hello world</div>');
const m1 = process.memoryUsage().heapUsed / 1048576;
console.log(`parseHtml × 200 → ${(m1 - m0).toFixed(1)}MB（${(((m1 - m0) / 200) * 1024).toFixed(0)}KB/次）`);
process.exit(0);
