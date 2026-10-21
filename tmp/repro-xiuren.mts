// 复现 秀人集v26 ruleContent（@js: + 反引号模板串内 {{@@...##...}}）在引擎里的变换
import fs from 'node:fs';
import { splitSourceRule, resolvePlaceholders, splitClean } from '../packages/core/src/selector/rule-analyzer.ts';

const raw = JSON.parse(fs.readFileSync('tmp/src-___.json', 'utf8'));
const ruleStr: string = raw.ruleContent;

console.log('规则前 80 字:', JSON.stringify(ruleStr.slice(0, 80)));

// 模拟 evaluateContent 前的 pre-pass（evalFn 一律抛错 = 源里 @@ 形式本引擎求不了）
const throwEval = async () => { throw new Error('unsupported'); };
const getVar = () => '';

const after = await resolvePlaceholders(ruleStr, '', throwEval as never, getVar, undefined, { nonPrimitive: 'drop' });
console.log('\n=== pre-pass 后是否改变:', after !== ruleStr);
console.log('pre-pass 后含 {{ ?', after.includes('{{'));

// splitSourceRule → 找 Js 段
const segs = splitSourceRule(after, false);
console.log('\n=== 段数:', segs.length, '模式:', segs.map((s) => s.mode).join(','));

for (const seg of segs) {
  if (seg.mode !== 'Js') continue;
  console.log('\n--- Js 段 rawRule 前 120:', JSON.stringify(seg.rawRule.slice(0, 120)));
  const clean = splitClean(seg.rawRule);
  console.log('clean.rule 前 160:', JSON.stringify(clean.rule.slice(0, 160)));
  console.log('clean.rule 尾部 60:', JSON.stringify(clean.rule.slice(-60)));
  console.log('replaceRegex:', JSON.stringify(clean.replaceRegex), 'replacement:', JSON.stringify(clean.replacement));
  console.log('clean.rule 长度:', clean.rule.length, '（原文长', seg.rawRule.length, '）');
  // 试解析
  try {
    new Function(clean.rule);
    console.log('new Function(clean.rule) => 解析通过');
  } catch (e) {
    console.log('new Function(clean.rule) => 语法错:', (e as Error).message);
  }
}
