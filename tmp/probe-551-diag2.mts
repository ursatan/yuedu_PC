import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { createVariableStore } from '../packages/core/src/store';
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
const variables = createVariableStore({});
const javaExtra: Record<string, unknown> = {};
const env: any = { variables, javaExtra, jsEval: createHybridJsEvaluator({ variables, javaExtra }) };
const JSON_TEXT = `{"data":{"books":[{"bookName":"雪中悍刀行"},{"bookName":"道君"}]},"code":0,"msg":"ok"}`;
const ar = new AnalyzeRule(env).setContent(JSON_TEXT);
for (const p of ['$.data', '$.code', '$.msg', '$.nope', '$.data.books[0]']) {
  const v = await ar.getElement(p);
  console.log(p, '=> getElement:', JSON.stringify(v));
}
// HTML 上 JSON 规则会怎样（不该被误判）
const ar2 = new AnalyzeRule(env).setContent('<div class="a">x</div>');
console.log('HTML + $.a =>', JSON.stringify(await ar2.getElement('$.a')));
