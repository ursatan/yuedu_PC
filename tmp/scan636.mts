import fs from 'node:fs';
import { resolveJsLibText } from '../packages/core/src/selector/js-lib';

const jsLib = JSON.stringify({
  包子漫画: 'https://qyyuapi.com/sy/js/包子漫画/jsLib.js',
  通用: 'https://qyyuapi.com/js/common.js',
});
const a = fs.readFileSync('tmp/jslib636/jsLib.js', 'utf8');
const b = fs.readFileSync('tmp/jslib636/common.js', 'utf8');
const text = resolveJsLibText(jsLib, (u) => (u.includes('common') ? b : a))!;
console.log('len', text.length, '| 与实测 221139 同?', text.length === 221139);

// 复刻 js.ts 的 scanDecls 函数正则（见 scanDecls 注释）
const fnRe = /(?:^|[;{}(),=\n])\s*function\s+([A-Za-z_$][\w$]*)\s*\(/g;
const fns = new Set<string>();
let m: RegExpExecArray | null;
while ((m = fnRe.exec(text))) fns.add(m[1]!);
console.log('函数数', fns.size, '| 含 Get:', fns.has('Get'), '| 含 Reload:', fns.has('Reload'), '| 含 Map:', fns.has('Map'));
console.log('片段（jsLib 与 common 交界）:', JSON.stringify(text.slice(a.length - 40, a.length + 40)));
