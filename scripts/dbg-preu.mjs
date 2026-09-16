import { AnalyzeRule } from '../packages/core/src/selector/analyze.js';
import { createJsEvaluator, createHybridJsEvaluator } from '../packages/core/src/selector/js.js';

const variables = new Map();
const javaExtra = { refreshTocUrl: () => '' };
const env = {
  baseUrl: 'https://fid.test/',
  variables,
  javaExtra,
  bookData: { bookUrl: 'https://fid.test/book/1/', name: '书' },
  sourceData: { bookSourceUrl: 'https://fid.test', bookSourceName: '保真测试源' },
  jsEvalSync: createJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '' }),
  jsEval: createHybridJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '', pool: undefined, renderer: undefined }),
  toAbsolute: (u) => u,
};

const ar = new AnalyzeRule(env);

// 1) runJs 是否带 bindings
try {
  const r = await ar.runJs("java.refreshTocUrl() + '|' + source.bookSourceName + '|' + book.bookUrl");
  console.log('runJs 返回:', JSON.stringify(r));
} catch (e) {
  console.log('runJs ERR:', String(e?.message ?? e).slice(0, 160));
}

// 2) 赋值是否写回 env.bookData
try {
  await ar.runJs("book.bookUrl = 'https://fid.test/book/9/'");
  console.log('改写后 bookData.bookUrl:', env.bookData.bookUrl);
} catch (e) {
  console.log('赋值 ERR:', String(e?.message ?? e).slice(0, 160));
}

// 3) title binding（content 阶段 env.chapterData）
env.chapterData = { title: '第1章' };
try {
  const t = await ar.runJs('title');
  console.log('title binding:', JSON.stringify(t));
} catch (e) {
  console.log('title ERR:', String(e?.message ?? e).slice(0, 160));
}

// 4) <js> 规则里用 title/source
const v = await new AnalyzeRule(env).setContent('<div class="con">x</div>', env.baseUrl).getString('<js>title + " @ " + source.bookSourceName</js>');
console.log('<js> 规则结果:', JSON.stringify(v));
