/** 探针：书荒小说 content 规则里 `result` 为什么是 undefined（源码分段 + 绑定面） */
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';
import { splitSourceRule } from '../packages/core/src/selector/rule-analyzer';
import { readFileSync } from 'node:fs';

const d = JSON.parse(readFileSync('data/sources/book-482/https___www.shuhuangxs.com.json', 'utf-8')) as Record<string, unknown>;
const raw = String((d['ruleContent'] as Record<string, unknown>)['content']);
console.log('规则长度', raw.length, '| 以 </js> 结尾:', /<\/js>\s*$/.test(raw));
console.log('规则头:', JSON.stringify(raw.slice(0, 60)));
console.log('规则尾:', JSON.stringify(raw.slice(-80)));
const segs = splitSourceRule(raw);
console.log('segment 数:', segs.length, '| modes:', segs.map((s) => s.mode).join(','));

const variables = createVariableStore();
const env = { baseUrl: 'https://www.shuhuangxs.com/', variables, jsEval: createJsEvaluator({ variables }) };
const r = new AnalyzeRule(env).setContent('PHA+ZGF0YTwvcD4=');
try {
  const out = await r.getString(raw);
  console.log('求值结果:', JSON.stringify(String(out)).slice(0, 120));
} catch (e) {
  console.log('求值抛错:', (e as Error).message.slice(0, 160));
}
