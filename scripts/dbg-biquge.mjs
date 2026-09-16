/** 验证 ElementsSingle DSL（class.x@tag.a@href）与新笔趣阁搜索页实际结构 */
import { AnalyzeRule } from '../packages/core/src/selector/analyze.js';
import { createJsEvaluator, createHybridJsEvaluator } from '../packages/core/src/selector/js.js';

const url = 'https://www.biquges123.com/search?keyword=%E6%88%91&page=1';
const res = await fetch(url, {
  headers: {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    Referer: 'https://www.biquges123.com/',
  },
});
const html = await res.text();
console.log('status', res.status, 'len', html.length);
console.log('含 hot_4:', html.includes('hot_4'), '| 含 hot_4_item:', html.includes('hot_4_item'));
const i = html.indexOf('hot_4');
if (i >= 0) console.log('片段:', html.slice(i - 120, i + 500).replace(/\s+/g, ' '));

const variables = new Map();
const javaExtra = {};
const env = {
  baseUrl: url,
  variables,
  javaExtra,
  jsEvalSync: createJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '' }),
  jsEval: createHybridJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '', pool: undefined, renderer: undefined }),
  toAbsolute: (u) => { try { return new URL(u, url).href; } catch { return u; } },
};

const ar = new AnalyzeRule(env).setContent(html, url);
const els = await ar.getElements('class.hot_4@tag.li');
console.log('bookList 元素数:', els.length);
if (els.length) {
  const first = els[0];
  const ia = new AnalyzeRule(env).setContent(first, url);
  for (const rule of ['class.hot_4_item@tag.a@href', '.hot_name@text', 'class.hot_4_item@tag.a', '@href']) {
    let v = '';
    try { v = await ia.getString(rule, false); } catch (e) { v = 'ERR ' + String(e).slice(0, 40); }
    console.log('  规则', JSON.stringify(rule), '->', JSON.stringify(v).slice(0, 100));
  }
  console.log('  行外 HTML:', String(first?.outerHTML ?? first).slice(0, 200).replace(/\s+/g, ' '));
}
