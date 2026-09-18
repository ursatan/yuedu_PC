/** 复现晋江 header 规则求值失败：拿完整错误栈 */
import { readFileSync, readdirSync } from 'node:fs';
import { createJsEvaluator } from '../packages/core/src/selector/js';
import { createVariableStore } from '../packages/core/src/store';

const dir = 'data/sources/book-482';
const file = readdirSync(dir).find((f) => f.includes('jjwxc'));
if (!file) throw new Error('找不到晋江源');
const raw = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8')) as Record<string, unknown>;
const lib = String(raw['jsLib'] ?? '');
const header = String(raw['header'] ?? '');
const code = header.startsWith('@js:') ? header.slice(4) : header;

const ev = createJsEvaluator({
  variables: createVariableStore(),
  lib,
  getSourceHeaders: () => ({ 'User-Agent': 'UA' }),
});

console.log('--- 只求 header 规则（带 lib）---');
try {
  const out = ev(code, { baseUrl: String(raw['bookSourceUrl'] ?? '') });
  console.log('OK:', String(out).slice(0, 120));
} catch (e) {
  const er = e as Error;
  console.log('抛错:', er.message);
  console.log((er.stack ?? '').split('\n').slice(0, 6).join('\n'));
}

console.log('--- 单独看 this.getHeaderMap 是否可用 ---');
try {
  console.log(String(ev('JSON.stringify({hgm: typeof this.getHeaderMap, src: typeof this.source, login: typeof this.source?.getLoginHeader})', { baseUrl: 'https://m.jjwxc.net/' })));
} catch (e) {
  console.log('抛错:', (e as Error).message);
}

console.log('--- lib 里 this. 的顶层（非函数内）用法 ---');
const lines = lib.split('\n');
lines.forEach((l, i) => {
  if (/\bthis\.\w+/.test(l) && /^\s*(?!(function|\/\/|\*|\/\*))/.test(l) && !/\(\s*\)\s*\{/.test(l)) {
    console.log(`  L${i + 1}: ${l.trim().slice(0, 110)}`);
  }
});
