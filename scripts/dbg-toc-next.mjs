import { readFileSync } from 'node:fs';
import { AnalyzeRule } from '../packages/core/src/selector/analyze.js';
import { createJsEvaluator, createHybridJsEvaluator } from '../packages/core/src/selector/js.js';
const variables = new Map(); const javaExtra = {};
const env = {
  baseUrl: 'https://www.shudugu.org/167/', variables, javaExtra,
  jsEvalSync: createJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '' }),
  jsEval: createHybridJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '', pool: undefined, renderer: undefined }),
  toAbsolute: (u) => { try { return new URL(u, 'https://www.shudugu.org/167/').href; } catch { return u; } },
};
const html = readFileSync('data/sudugu-book.html', 'utf-8');
const ar = new AnalyzeRule(env).setContent(html, env.baseUrl);
for (const rule of ['text.下一页@href', 'text.下一页']) {
  const v = await ar.getString(rule, true);
  console.log(JSON.stringify(rule), '→', JSON.stringify(v));
}
const els = await ar.getElements('#list@ul@li@a');
console.log('章节元素:', els.length);
const first = new AnalyzeRule(env).setContent(els[0], env.baseUrl);
console.log('name(text):', await first.getString('text'), '| href:', await first.getString('href', true));
