/** 探针：跑语料那条清洗规则，看 ## 替换段到底有没有生效（不同输入各是什么结果） */
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';
import { readFileSync } from 'node:fs';
import { splitClean } from '../packages/core/src/selector/rule-analyzer';

const src = JSON.parse(readFileSync('data/sources/book-482/https___www.shuhuangxs.com.json', 'utf-8')) as Record<string, unknown>;
const raw = String((src['ruleToc'] as Record<string, unknown>)['chapterName']);
const rule = raw.replace(/^text\n/, '$.chapterName\n');

const c = splitClean(rule);
console.log('splitClean → replaceRegex=%j replacement=%j replaceFirst=%s', c.replaceRegex, c.replacement, c.replaceFirst);
console.log('求值部分尾部:', JSON.stringify(c.rule.slice(-60)));

for (const name of ['第1章 剑来·上', '第1章剑来 ·上', '第1章剑来·上', '正文 第一章']) {
  const variables = createVariableStore();
  const env = { baseUrl: 'https://x.com/', variables, jsEval: createJsEvaluator({ variables }) };
  const r = new AnalyzeRule(env).setContent(JSON.stringify({ chapterName: name }));
  try {
    const out = await r.getString(rule);
    console.log('  输入 %j → %j', name, out);
  } catch (e) {
    console.log('  输入 %j → 抛错 %s', name, (e as Error).message.slice(0, 60));
  }
}
