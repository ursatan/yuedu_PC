/** 探针：tocUrl = `{{baseUrl}}##$##d1.html` 的求值（Legado 期望 = baseUrl + "d1.html"） */
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';
import { splitSourceRule, splitClean, resolvePlaceholdersSync } from '../packages/core/src/selector/rule-analyzer';

const RAW = '{{baseUrl}}##$##d1.html';
const BASE = 'https://www.shuww.com/book/77343/';
const variables = createVariableStore();
const env = { baseUrl: BASE, variables, jsEval: createJsEvaluator({ variables }) };

const segs = splitSourceRule(RAW);
console.log('segments =', JSON.stringify(segs.map((s) => ({ mode: s.mode, raw: s.rawRule, pieces: s.pieces }))).slice(0, 400));

// 逐段模拟：先看 splitClean 切出的三件套
for (const s of segs) {
  console.log('  rawRule →', JSON.stringify(s.rawRule));
  console.log('  splitClean →', JSON.stringify(splitClean(s.rawRule)));
}

const r = new AnalyzeRule(env).setContent('PHA+ZGF0YTwvcD4=');
console.log('resolvedText =', JSON.stringify(resolvePlaceholdersSync(RAW, '<p>x</p>', (() => '') as never, (k) => (variables.get(k) as string | undefined) ?? (k === 'baseUrl' ? BASE : undefined) ?? '')));
try {
  console.log('getString →', JSON.stringify(await r.getString(RAW)));
} catch (e) {
  console.log('getString 抛错 →', (e as Error).message.slice(0, 160));
}
