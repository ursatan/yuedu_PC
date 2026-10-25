import { createJsEvaluator } from '../packages/core/src/selector/js';
const lib = 'function start() { return "LIB-START"; }';
const code = 'let start = start(); start';
for (const chain of [false, true]) {
  process.env['YUEDU_JS_CHAINSCOPE'] = chain ? '1' : '0';
  const ev = createJsEvaluator({ lib, bindings: {} as never });
  try {
    const r = ev(code, {});
    console.log(`chain=${chain} =>`, JSON.stringify(r));
  } catch (e) {
    console.log(`chain=${chain} => THROW`, (e as Error).message);
  }
}
