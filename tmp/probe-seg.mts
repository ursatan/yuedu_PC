/**
 * 复合规则段间传递的最小复现（①宜搜 / 51漫画 目录）。
 *   `<js>A</js>$.content<js>B</js>`  —— 段1 返回 JSON 字符串/StrResponse，段2 用 JSONPath 取字段
 *   `<js>A</js>\n$[*]`              —— 51漫画目录形态
 */
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { createJsEvaluator } from '../packages/core/src/selector/js';
import { createVariableStore } from '../packages/core/src/index';

const variables = createVariableStore();
const javaExtra: Record<string, unknown> = {};
const jsEval = createJsEvaluator({ variables, javaExtra });
const env = { variables, javaExtra, jsEvalSync: jsEval, jsEval } as never;

const mk = (doc: unknown) => new AnalyzeRule(env).setContent(doc);

// ①a 段1 返回 JSON 字符串
console.log('①a <js>str</js>$.content        →', JSON.stringify(mk('{"x":1}').syncGetString('<js>JSON.stringify({content:"FROM-JS"})</js>$.content')));
// ①b 文档本身是 JSON 字符串，直接 $.content
console.log('①b 文档JSON串 $.content           →', JSON.stringify(mk('{"content":"FROM-DOC"}').syncGetString('$.content')));
// ①c 段1 返回 **StrResponse 风格**（String 包装对象 + 方法）
const SRC = 'var r = new String(JSON.stringify({content:"FROM-WRAP"})); r.body = function(){return String(this);}; JSON.stringify({content:"FROM-WRAP"});';
console.log('①c <js>StrResponse</js>$.content  →', JSON.stringify(mk('<js>1</js>' as never).syncGetString('<js>' + SRC + '</js>$.content')));
// 51漫画形态：<js>JSON.stringify(array)</js>\n$[*]
console.log('⑤ <js>arr</js>\\n$[*]              →', JSON.stringify(mk('x').syncGetString('<js>JSON.stringify([{title:"A"},{title:"B"}])</js>\n$[*]')));
// 段模式探测：看 splitSourceRule 把 "$.content" 判成什么
const { splitSourceRule } = await import('../packages/core/src/selector/rule-analyzer');
console.log('\n分段（$.content）:', JSON.stringify(splitSourceRule('<js>1</js>$.content', true).map((s) => ({ m: s.mode, r: String(s.rawRule).slice(0, 20) }))));
console.log('分段（$[*]）     :', JSON.stringify(splitSourceRule('<js>1</js>\n$[*]', true).map((s) => ({ m: s.mode, r: String(s.rawRule).slice(0, 20) }))));
