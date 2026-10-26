/** 把 ruleSearch.js 里「eval(Reload(de.js))」换成 eval("")，看后续 Get 是否还报未定义 */
import fs from 'node:fs';
import { createVariableStore } from '../packages/core/src/index';
import { createJsEvaluator } from '../packages/core/src/selector/js';

const lib = fs.readFileSync('tmp/jslib636/jsLib.js', 'utf8') + '\n' + fs.readFileSync('tmp/jslib636/common.js', 'utf8');
let code = fs.readFileSync('tmp/jslib636/ruleSearch.js', 'utf8');
const before = code.length;
code = code.replace(/Reload\(cache_api\+"de\.js"\)/g, '""');
console.log('替换 de.js 后长度', before, '→', code.length);

const l1 = createJsEvaluator({ lib, variables: createVariableStore() } as never);
const src = { getVariable: () => '{}', getKey: () => '', loginUrl: '' };
try {
  const v = l1(code, { source: src, key: '我的', page: 1, baseUrl: 'https://www.baozimh.com', cache_api: 'https://qyyuapi.com/sy/js/包子漫画/' } as never);
  console.log('结果:', typeof v, String(v).slice(0, 200));
} catch (e) {
  console.log('ERR:', String((e as Error).message).slice(0, 160));
}
