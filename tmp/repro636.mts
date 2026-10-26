/** #636 第二层复现：用 L1 + 真 lib 跑包子漫画 searchUrl 的真实嵌套 eval 链 */
import fs from 'node:fs';
import { createVariableStore } from '../packages/core/src/index';
import { createJsEvaluator } from '../packages/core/src/selector/js';

const lib = fs.readFileSync('tmp/jslib636/jsLib.js', 'utf8') + '\n' + fs.readFileSync('tmp/jslib636/common.js', 'utf8');
const variables = createVariableStore();

const overlays = JSON.parse(fs.readFileSync('data/imported-sources.json', 'utf8'));
const arr = Array.isArray(overlays) ? overlays : (overlays.sources ?? Object.values(overlays));
const rec = (arr as any[]).find((x) => (x.id ?? '') === 'https___www.baozimh.com') ?? (arr as any[]).find((x) => JSON.stringify(x).includes('baozimh'));
const raw = rec.raw ?? rec;
console.log('源:', raw.bookSourceName, '| loginUrl:', String(raw.loginUrl).slice(0, 80));

const source = {
  bookSourceUrl: raw.bookSourceUrl,
  bookSourceName: raw.bookSourceName,
  loginUrl: String(raw.loginUrl ?? ''),
  getVariable: () => '',
  setVariable: () => {},
  getLoginInfoMap: () => null,
  getKey: () => '',
  getTag: () => '',
};

const ev = createJsEvaluator({ lib, variables } as never) as unknown as (c: string, b: Record<string, unknown>) => unknown;

const CASES: Array<[string, string]> = [
  ['① typeof Get', `typeof Get + '/' + typeof Reload`],
  ['② 一层 eval', `eval("typeof Get")`],
  ['③ 三层 eval', `eval("eval(\\"eval('typeof Get')\\")")`],
  ['④ 真 searchUrl 规则', String(raw.searchUrl).replace(/^<js>/, '').replace(/<\/js>$/, '')],
];
for (const [name, code] of CASES) {
  try {
    const v = ev(code, { source, key: '我的', page: 1, baseUrl: 'https://www.baozimh.com' });
    console.log(name, '⇒ OK', String(v).slice(0, 100));
  } catch (e) {
    console.log(name, '⇒ ERR', String((e as Error).message).slice(0, 200));
  }
}
