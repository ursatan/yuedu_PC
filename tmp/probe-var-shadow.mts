/**
 * 探针：同名 `var` 遮蔽注入绑定（书荒小说正文 `result.match` 报 undefined 的根因）。
 * 脚本结构照抄语料：`var bes = result.match(...)` 前面没有赋值，但 else 分支里有 `var result = []`。
 */
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';

const CODE =
  'var bes = result.match(/PHA\\+[A-Za-z0-9+\\/]+={0,2}/g);\n' +
  'if (!bes) {\n' +
  "  var txt = 'NO-MATCH';\n" +
  '} else {\n' +
  '  var out = [];\n' +
  '  for (var i = 0; i < bes.length; i++) { var result = []; out.push(bes[i]); }\n' +
  "  var txt = out.join('|');\n" +
  '}\n' +
  'txt;';

const variables = createVariableStore();
const env = { baseUrl: 'https://x.test/', variables, jsEval: createJsEvaluator({ variables }) };
const r = new AnalyzeRule(env).setContent('PHA+ZGF0YTwvcD4=');
for (const [label, rule] of [
  ['<js> 形式', `<js>${CODE}</js>`],
  ['@js: 形式', `@js:${CODE}`],
] as const) {
  try {
    console.log(label, '→', JSON.stringify(await r.getString(rule)));
  } catch (e) {
    console.log(label, '→ 抛错', (e as Error).message.slice(0, 110));
  }
}
