/**
 * 专项探针：武芊漫画的 `@put:{comic_id:$..comic_id}` / `{{$..comic_id}}` 为何取空。
 * 直接抓真实详情响应，用我们的规则层求值，打印每个中间值。
 */
import { jsonGetString } from '../packages/core/src/selector/jsonpath';
import { createVariableStore } from '../packages/core/src/store';
import { createJsEvaluator } from '../packages/core/src/selector/js';
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { parseHtml } from '../packages/core/src/dom';

const URL_DETAIL = 'https://comic.mkzcdn.com/comic/info/?comic_id=214233';
const H = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36' };

const resp = await fetch(URL_DETAIL, { headers: H });
const text = await resp.text();
console.log('详情响应: status=', resp.status, 'len=', text.length);
console.log('前 200 字符:', text.slice(0, 200).replace(/\s+/g, ' '));
let obj: unknown;
try {
  obj = JSON.parse(text);
  console.log('JSON.parse OK；顶层键 =', Object.keys(obj as object).slice(0, 20).join(','));
} catch (e) {
  console.log('JSON.parse 失败:', String(e));
}
if (obj) {
  const paths = ['$..comic_id', '$.comic_id', '$.data.comic_id', '$.data..comic_id', '$.data.title'];
  for (const p of paths) {
    console.log(`  jsonGetString(${p}) =`, JSON.stringify(jsonGetString(p, obj, {} as never)));
  }
}

// 用 AnalyzeRule 走一遍（模拟引擎行为）
const env = {
  variables: createVariableStore(),
  jsEval: createJsEvaluator({ variables: createVariableStore(), dom: parseHtml } as never),
} as never;

const ar = new AnalyzeRule(env).setContent(obj, URL_DETAIL);
console.log('\n--- AnalyzeRule 求值 ---');
for (const r of ['$..comic_id', '$.comic_id', '@put:{comic_id:$..comic_id}', '@put:{comic_id:$.comic_id}']) {
  try {
    const v = await ar.getString(r, false);
    console.log(`  getString(${JSON.stringify(r)}) =`, JSON.stringify(v).slice(0, 120));
  } catch (e) {
    console.log(`  getString(${JSON.stringify(r)}) 抛错:`, String(e).slice(0, 120));
  }
}
console.log('  变量表 comic_id =', JSON.stringify((env as { variables: { get(k: string): unknown } }).variables.get('comic_id')));
process.exit(0);
