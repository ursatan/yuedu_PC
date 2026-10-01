/** 类BS 前置验证：复合段 evaluator 能不能把 URL 中间的 @get:{k} 解出来 */
import { AnalyzeRule, createJsEvaluator, createVariableStore, parseHtml } from '../packages/core/src/index';
import type { AnalyzeEnv } from '../packages/core/src/index';

const variables = createVariableStore();
variables.set('bid', '354235511');
variables.set('id', '77');

const env: AnalyzeEnv = {
  baseUrl: 'https://example.com/book/1.html',
  variables,
  jsEval: createJsEvaluator({ variables }),
};

const r = new AnalyzeRule(env).setContent(parseHtml('<html><body><p>x</p></body></html>').root);

const cases = [
  'https://n.cmread.com/nap/p/catalogForWap.jsp?cm=0000&bid=@get:{bid}&order=0&bid=@get:{bid}&order=0',
  'https://h5.17k.com/list/@get:{id}.html',
  'https://x.com/y?a={{1+1}}',
  'https://plain.example.com/list.html',
  '{{baseUrl}}/chapters?paging=0',
];
let pass = 0;
let fail = 0;
for (const c of cases) {
  let out = '';
  try {
    out = String(await r.getString(c, false)).trim();
  } catch (e) {
    out = `(抛错) ${(e as Error).message}`;
  }
  const still = /@get:\{|\{\{/.test(out);
  if (still) fail++;
  else pass++;
  console.log(`${still ? '❌ 仍残留' : '✅ 已解析'}  in=${c}\n              out=${out}`);
}
console.log(`\n===== ${pass} 已解析 / ${fail} 仍残留 =====`);
