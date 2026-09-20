/** 探针：<js>-only 与 @js: 两种写法下 `result` 绑定是否都等于 content */
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';

const variables = createVariableStore();
const env = { baseUrl: 'https://x.test/', variables, jsEval: createJsEvaluator({ variables }) };
const probe = 'JSON.stringify({ r: result === undefined ? "undefined" : String(result).slice(0,20), t: typeof result, c: String(this.content).slice(0,10) })';

for (const [label, rule] of [
  ['<js> 形式', `<js>${probe}</js>`],
  ['@js: 形式', `@js:${probe}`],
  ['{{}} 形式', `{{${probe}}}`],
] as const) {
  const r = new AnalyzeRule(env).setContent('PHA+ZGF0YTwvcD4=');
  try {
    console.log(label, '→', await r.getString(rule));
  } catch (e) {
    console.log(label, '→ 抛错', (e as Error).message.slice(0, 90));
  }
}
