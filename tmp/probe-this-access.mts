import { createJsEvaluator } from '../packages/core/src/selector/js';
const lib = 'function libFn(x){ return "L:" + x; }';
const cases: [string, string][] = [
  ['code fn decl + this.foo()', 'function foo(){ return "F"; }\nthis.foo()'],
  ['code var-fn + this.f()', 'var f = function(){ return "VF"; };\nthis.f()'],
  ['code fn decl + bare foo()', 'function foo(){ return "F"; }\nfoo()'],
  ['lib fn + this.libFn()', 'this.libFn("x")'],
  ['lib fn + bare libFn()', 'libFn("x")'],
];
for (const chain of [false, true]) {
  process.env['YUEDU_JS_CHAINSCOPE'] = chain ? '1' : '0';
  const ev = createJsEvaluator({ lib, bindings: {} as never }) as (c: string, b: Record<string, unknown>) => unknown;
  console.log(`--- chain=${chain} ---`);
  for (const [label, code] of cases) {
    try { console.log(`  ${label} =>`, JSON.stringify(ev(code, {}))); }
    catch (e) { console.log(`  ${label} => THROW ${(e as Error).message.split('｜')[0]}`); }
  }
}
