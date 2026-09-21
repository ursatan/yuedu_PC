/** 探针：`{{baseUrl}}##$##d1.html` 正确绑定 baseUrl 后的求值 */
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';
import { splitSourceRule, splitClean } from '../packages/core/src/selector/rule-analyzer';

const BASE = 'https://www.shuww.com/book/77343/';
const variables = createVariableStore();
const env = { baseUrl: BASE, variables, jsEval: createJsEvaluator({ variables }) };

const CASES = [
  '{{baseUrl}}',
  '{{baseUrl}}x',
  '{{baseUrl}}##$##d1.html',
  '{{baseUrl}}##$##.html',
  '{{baseUrl}}/d1.html',
];
for (const raw of CASES) {
  const segs = splitSourceRule(raw);
  const modes = segs.map((s) => s.mode).join(',');
  const pieces = segs[0]?.pieces ? JSON.stringify(segs[0].pieces) : '';
  let out: unknown;
  try {
    out = await new AnalyzeRule(env).setContent('<p>content</p>', BASE).getString(raw);
  } catch (e) {
    out = 'throw: ' + (e as Error).message.slice(0, 80);
  }
  console.log(JSON.stringify(raw), '| modes=' + modes, '| out=' + JSON.stringify(out));
  if (pieces) console.log('    pieces=' + pieces, '| splitClean(raw)=' + JSON.stringify(splitClean(raw)));
}
