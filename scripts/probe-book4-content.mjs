/** content 规则探针：解码章节页 + ruleContent（隔离问题） */
import { readFileSync } from 'node:fs';
import { AnalyzeRule } from '../packages/core/src/selector/analyze.js';
import { createJsEvaluator, createHybridJsEvaluator } from '../packages/core/src/selector/js.js';

const dec = readFileSync('data/b4-chapter-dec.html', 'utf-8');
const variables = new Map();
const javaExtra = {};
const env = {
  baseUrl: 'https://book4.cc/x',
  variables,
  javaExtra,
  jsEvalSync: createJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '' }),
  jsEval: createHybridJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '', pool: undefined, renderer: undefined }),
};

const RULE = 'article > .entry-content > p@html\n##<p style.*|.*<a href.*';
const withClean = await new AnalyzeRule(env).setContent(dec, env.baseUrl).getString(RULE);
console.log('withClean len:', withClean.length);
const noClean = await new AnalyzeRule(env).setContent(dec, env.baseUrl).getString('article > .entry-content > p@html');
console.log('noClean len:', noClean.length, '| head:', JSON.stringify(noClean.slice(0, 60)));
