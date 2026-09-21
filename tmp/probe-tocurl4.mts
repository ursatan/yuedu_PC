/** 探针：pre-pass（resolvePlaceholders）对 {{baseUrl}}##$##d1.html 的实际产出 */
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';
import { resolvePlaceholders, resolvePlaceholdersSync } from '../packages/core/src/selector/rule-analyzer';

const BASE = 'https://www.shuww.com/book/77343/';
const variables = createVariableStore();
const env = { baseUrl: BASE, variables, jsEval: createJsEvaluator({ variables }) };

const RAW = '{{baseUrl}}##$##d1.html';
const CONTENT = '<p>content</p>';

const asyncAfter = await resolvePlaceholders(
  RAW,
  CONTENT,
  env.jsEval,
  (k) => (variables.get(k) as string | undefined) ?? '',
);
console.log('async pre-pass →', JSON.stringify(asyncAfter), '| 变化:', asyncAfter !== RAW);

const syncAfter = resolvePlaceholdersSync(
  RAW,
  CONTENT,
  (() => '') as never,
  (k) => (variables.get(k) as string | undefined) ?? '',
);
console.log('sync  pre-pass →', JSON.stringify(syncAfter), '| 变化:', syncAfter !== RAW);

// env.jsEval 对裸标识符 baseUrl 的行为
for (const expr of ['baseUrl', 'typeof baseUrl', 'book.name']) {
  let v: unknown;
  try {
    v = await env.jsEval(expr, { $: CONTENT });
  } catch (e) {
    v = 'throw: ' + (e as Error).message.slice(0, 60);
  }
  console.log(`env.jsEval(${JSON.stringify(expr)}) →`, JSON.stringify(v));
}
