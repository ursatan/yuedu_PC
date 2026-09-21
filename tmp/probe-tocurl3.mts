/** 探针：逐步骤打印 composite 规则在字符串路径的实际走向 */
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';
import { splitSourceRule, splitClean } from '../packages/core/src/selector/rule-analyzer';

const BASE = 'https://www.shuww.com/book/77343/';
const variables = createVariableStore();
const env = { baseUrl: BASE, variables, jsEval: createJsEvaluator({ variables }) };

const RAW = '{{baseUrl}}##$##d1.html';
const r = new AnalyzeRule(env).setContent('<p>content</p>', BASE) as unknown as Record<string, unknown>;
console.log('this.baseUrl =', JSON.stringify(r['baseUrl']), '| this.isJson =', r['isJson']);

const segs = splitSourceRule(RAW, false);
console.log('segments =', JSON.stringify(segs));

const made = BASE + '##$##d1.html';
console.log('made =', JSON.stringify(made));
console.log('splitClean(made) =', JSON.stringify(splitClean(made)));
console.log('splitClean("##$##d1.html") =', JSON.stringify(splitClean('##$##d1.html')));

const sync = new AnalyzeRule(env).setContent('<p>content</p>', BASE).syncGetString(RAW);
console.log('syncGetString →', JSON.stringify(sync));
const asyncOut = await new AnalyzeRule(env).setContent('<p>content</p>', BASE).getString(RAW);
console.log('getString     →', JSON.stringify(asyncOut));

// 单独验证 syncEval 里 baseUrl 绑定是否可用
const evalOnly = await new AnalyzeRule(env)
  .setContent('<p>content</p>', BASE)
  .runJs('String(baseUrl) + " | " + String(typeof baseUrl)');
console.log('jsEval baseUrl →', JSON.stringify(evalOnly));
