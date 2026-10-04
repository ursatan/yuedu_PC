/**
 * `#257` **沙箱作用域回归脚本** —— 钉死「`with(Proxy)` 里必须再套一层 IIFE」这条修法。
 *
 * ## 为什么单独立一个脚本（而不只放在 `js-replace.test.ts` 里）
 * ① 它是 `#257` 收尾时**用真数据校验才暴露**的缺陷，成因是**作用域链顺序**（不是某个函数写错），
 *    所以这里既断言**真实现**的行为，也把「**为什么必须这么写**」的三写法对照一起跑出来 ——
 *    下次有人想「简化掉那层 IIFE」时，本脚本会直接红。
 * ② `apps/web/tests/js-replace.test.ts` 的 ④-b 用例只覆盖结果；本脚本额外证明
 *    **「不是换个写法也碰巧能过」**（见下面 A 组：旧写法对同一脚本确实报错）。
 *
 * ## 背景（真缺陷）
 * 库内**启用中**的 `'#04 星号修复#JS'` 脚本自带 `function M(x){…}` / `function N(x,y){…}`，
 * 在真语料上求值报 **`M is not a function`** ⇒ 整条规则被跳过（单测 24/24 全绿也没抓到）。
 * 真因：`with` 的对象环境插在**最内层**，而脚本的 `var`/`function` 声明进的是**变量环境**
 * （= 外层 `new Function` 的函数环境，**比 `with` 更靠外**）⇒ `has` 恒真的 Proxy 把
 * **脚本自己声明的每一个名字**都解析走了。
 * 修法：在 `with` 内**再套一层 IIFE** ⇒ 脚本的变量环境变成 IIFE 的函数环境（**比 `with` 更内层**）
 * ⇒ 解析顺序变成「IIFE 的声明 → Proxy → 全局」。
 * ⚠️ **不能**改成「把 `has` 改成只认自有属性」—— 那会让「不声明就赋值」**漏到 `globalThis`**
 * （上游 `ScriptBindings` per-match 隔离就没了）⇒ 见下面 C 组。
 *
 * ## 跑法
 * ```bash
 * npx tsx scripts/probe-257-shadow-scope.mts
 * ```
 * （`tsx` 直跑，**不需要**起服务端、不碰网络、不碰用户库。）
 */
import assert from 'node:assert/strict';

import { createJsEvaluator, type JsMatchArgs } from '../apps/web/src/utils/js-replace';

let pass = 0;
let fail = 0;
function check(fn: () => void, msg: string): void {
  try {
    fn();
    pass += 1;
    console.log('  ✅', msg);
  } catch (e) {
    fail += 1;
    console.log('  ❌', msg);
    console.log('     ', String((e as Error)?.message ?? e).split('\n')[0]);
  }
}

const R = { ruleId: 257, ruleName: 'shadow-scope' };
const ev = (script: string, match = 'x'): string =>
  createJsEvaluator(R)(script, { match, groups: [match] } as JsMatchArgs);

/* -------------------------------------------------------------------------- */
/* A. 机制对照：证明「IIFE 那层」是必需的（★ 防空转 —— 否则可能是碰巧能过）      */
/* -------------------------------------------------------------------------- */
console.log('\n===== A. 三写法对照（旧写法必须红，否则说明这层 IIFE 是多余的）=====');

/** 旧写法：`with` 直接包 `eval`（`#257` 修复前的实现） */
function oldRunner(script: string): (scope: object) => unknown {
  return new Function('__scope', `with (__scope) { return eval(${JSON.stringify(script)}); }`) as (
    s: object,
  ) => unknown;
}
/** 当前写法：`with` 里再套一层 IIFE（= `utils/js-replace.ts` 的 `getRunner`） */
function newRunner(script: string): (scope: object) => unknown {
  return new Function(
    '__scope',
    `with (__scope) { return (function () { return eval(${JSON.stringify(script)}); })(); }`,
  ) as (s: object) => unknown;
}

const makeScope = (bindings: Record<string, unknown>, hasAll: boolean): object =>
  new Proxy(bindings, {
    has: (_t, k) => typeof k !== 'symbol' && (hasAll ? k !== 'eval' : Object.prototype.hasOwnProperty.call(_t, k)),
    get: (t, k) => {
      if (typeof k === 'symbol') return undefined;
      if (Object.prototype.hasOwnProperty.call(t, k)) return (t as Record<string, unknown>)[k];
      const g = globalThis as unknown as Record<string, unknown>;
      return k in g ? g[k] : undefined;
    },
    set: (t, k, v) => {
      if (typeof k === 'symbol') return false;
      (t as Record<string, unknown>)[k] = v;
      return true;
    },
  });

/** 跑一次并把异常也变成可比较的字符串（旧写法对无保护的调用**直接抛**，那正是 `#04` 的症状） */
const tryRun = (runner: (s: string) => (scope: object) => unknown, script: string): string => {
  try {
    return String(runner(script)(makeScope({}, true)));
  } catch (e) {
    return `💥${(e as Error)?.message ?? e}`;
  }
};

/** 无保护地调用自己声明的函数 —— 库内 `'#04 星号修复#JS'` 就是这个形态（第一行就 `M(/…/)`） */
const SRC_CALL = 'function M(){ return "M-ok" } ; M()';
/** 带 `typeof` 保护的版本，用于把「shadow 成 undefined」这件事直接看出来 */
const SRC_TYPEOF = 'function M(){ return "M-ok" } ; typeof M + ":" + (typeof M === "function" ? M() : "-")';

const oldCall = tryRun(oldRunner, SRC_CALL);
const newCall = tryRun(newRunner, SRC_CALL);
const oldTypeof = tryRun(oldRunner, SRC_TYPEOF);
const newTypeof = tryRun(newRunner, SRC_TYPEOF);
console.log(`  旧写法（with 直接包 eval）   · 直接调用 = ${JSON.stringify(oldCall)}`);
console.log(`  当前写法（with 里再套 IIFE） · 直接调用 = ${JSON.stringify(newCall)}`);
console.log(`  旧写法                      · typeof   = ${JSON.stringify(oldTypeof)}`);
console.log(`  当前写法                    · typeof   = ${JSON.stringify(newTypeof)}`);

check(
  () => assert.match(oldCall, /💥.*M is not a function/),
  `A ★ 旧写法确实坏：报 \`M is not a function\`（与库内 \`#04 星号修复#JS\` 的真症状一字不差）`,
);
check(
  () => assert.equal(newCall, 'M-ok'),
  `A ★ 当前写法能调用它（${newCall}）`,
);
check(
  () => assert.match(oldTypeof, /^undefined/),
  `A ★ 旧写法下 \`typeof M\` = \`undefined\`（名字被 shadow，不是「声明没生效」）`,
);

/** C 组提前跑：证明「把 `has` 改成只认自有属性」不是可行替代 */
const SRC_IMPLICIT = 'zzImplicit = 42; String(zzImplicit)';
const hasOwnOut = String(newRunner(SRC_IMPLICIT)(makeScope({}, false)));
check(
  () => {
    assert.equal(hasOwnOut, '42');
    assert.ok(
      Object.prototype.hasOwnProperty.call(globalThis, 'zzImplicit'),
      '期望「只认自有属性」方案会把隐式赋值漏到 globalThis',
    );
  },
  'A ★★ 「has 只认自有属性」方案会让隐式赋值**漏到 globalThis** ⇒ 不是可行替代（见 C 组）',
);
delete (globalThis as unknown as Record<string, unknown>).zzImplicit;

/* -------------------------------------------------------------------------- */
/* B. 真实现：声明可见 / 绑定可读 / 全局可读 / 不跨匹配                        */
/* -------------------------------------------------------------------------- */
console.log('\n===== B. 钉死真实现（`createJsEvaluator`）=====');

check(
  () => assert.equal(ev('function M(){ return "M-ok" } ; typeof M + ":" + M()'), 'function:M-ok'),
  'B1 ★ 脚本自己声明的 `function` 可见且可调用（`#04 星号修复#JS` 的症状就是这条）',
);
check(
  () => assert.equal(ev('function f(){ return result } ; f()', 'ab'), 'ab'),
  'B2 函数体内能读到绑定 `result`',
);
check(
  () => {
    assert.equal(ev('var v = 7; String(v)'), '7');
    assert.equal(ev('const c = 8; String(c)'), '8');
    assert.equal(ev('let l = 9; String(l)'), '9');
  },
  'B3 `var` / `const` / `let` 声明都可见',
);
check(
  () => {
    assert.equal(ev('String.fromCharCode(65)'), 'A');
    assert.equal(ev('JSON.stringify([1,2])'), '[1,2]');
    assert.equal(ev('Math.max(1,5)'), '5');
  },
  'B4 `globalThis` 上的东西仍可读（Math / JSON / String…）',
);
check(
  () => assert.equal(ev('zk = { a: "1" }; zk[result]', 'a'), '1'),
  'B5 宽松模式：「不声明就赋值」可用（`R = result` / `zk = {...}` 这类规则写法）',
);
check(
  () => {
    assert.equal(ev('c = (typeof c === "number" ? c : 0) + 1; String(c)'), '1');
    assert.equal(ev('c = (typeof c === "number" ? c : 0) + 1; String(c)'), '1', '第二次必须看不到第一次');
  },
  'B6 per-match 全新作用域：同一个脚本连续两次求值，第二次看不到第一次的赋值',
);
check(
  () => {
    assert.equal(ev('var w = 1; String(typeof w)'), 'number');
    assert.equal(ev('String(typeof w)'), 'undefined', '上一个匹配里声明的 w 不能留到这一个');
  },
  'B7 声明也不跨匹配残留（IIFE 的函数环境每次调用都是新的）',
);

/* -------------------------------------------------------------------------- */
/* C. 不污染 globalThis（上游 ④ 的 per-match 隔离）                            */
/* -------------------------------------------------------------------------- */
console.log('\n===== C. per-match 隔离 ⇒ 绝不污染 globalThis =====');
const G = globalThis as unknown as Record<string, unknown>;
check(
  () => {
    assert.ok(!Object.prototype.hasOwnProperty.call(G, 'zzNoPollute'), '求值前就不该有');
    ev('zzNoPollute = 1; result');
    assert.ok(!Object.prototype.hasOwnProperty.call(G, 'zzNoPollute'), '求值后也不得残留');
    assert.ok(!Object.prototype.hasOwnProperty.call(G, 'q4b'), '带其他名字也一样');
  },
  'C ★ `zk = ...` 这类隐式赋值**落在 per-match Proxy 上**，不挂 globalThis',
);

check(
  () => {
    assert.equal(ev('var v2 = 1; q4b = 2; String(v2) + ":" + typeof q4b'), '1:number');
    assert.ok(!Object.prototype.hasOwnProperty.call(G, 'q4b'));
  },
  'C ★ 「声明可见」与「隐式赋值不落全局」**同时**成立（这正是旧写法/`hasOwn` 方案各缺一半的地方）',
);

/* -------------------------------------------------------------------------- */
/* D. 真实规则骨架：`'#04 星号修复#JS'` 的 `function M/N` 必须跑得通             */
/* -------------------------------------------------------------------------- */
console.log('\n===== D. 真实规则骨架（库内启用中的 `#04 星号修复#JS`）=====');
check(
  () => {
    const src = [
      'R=result;',
      'function M(x) {return R.search(x)==-1?false:true};',
      'function N(x,y) {return R.replace(y?y:z,x)};',
      'if ( M("ꁘ") ) { z=/ꁘ+/; M(/ꁘꁘ/) ? N("他妈") : R }',
      'else { R }',
    ].join('\n');
    assert.equal(ev(src, '他ꁘꁘ的'), '他他妈的');
  },
  'D ★ 该规则的两个函数声明 + 隐式赋值 `R`/`z` + 三元链末句，全都能跑（修复前报 `M is not a function`）',
);

console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
if (fail > 0) {
  console.log('⚠️ 红了先看：① 本文件头部「背景（真缺陷）」那段；② 上面 A 组的旧写法输出。');
  console.log('   常见误改 = 把 `getRunner` 里的 IIFE 去掉（会让 B1/B7 红），');
  console.log('   或把 `makeScope` 的 `has` 改成「只认自有属性」（会让 C 组红、且污染 globalThis）。');
}
process.exitCode = fail ? 1 : 0;
