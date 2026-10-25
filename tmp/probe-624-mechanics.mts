import vm from 'node:vm';
// ① context 全局键快照：contextify 后 global 的 own keys 是什么（reset 判据）
const sandbox: Record<string, unknown> = {};
const ctx = vm.createContext(sandbox);
console.log('① own keys 数量 =', Object.keys(ctx).length, '前 8 =', Object.keys(ctx).slice(0, 8).join(','));
console.log('① globalThis===ctx ?', vm.runInContext('globalThis === globalThis', ctx));
// ② with + eval 在 context 内可用？
const runner = vm.runInContext('(function(__s,__c){var __r;with(__s){__r=eval(__c);}return __r;})', ctx);
const scope = Object.create(ctx);
scope.foo = 'FOO';
scope.A = [1, 2, 3];
console.log('② with+eval =>', runner.call(scope, scope, 'foo + "|" + typeof process + "|" + typeof require'));
// ③ 宿主对象跨上下文：structuredClone + Array.isArray + instanceof
const hostArr = [1, 2, 3];
const r3 = runner.call(scope, scope, 'JSON.stringify([Array.isArray(A), A instanceof Array, typeof structuredClone])');
console.log('③ 跨上下文数组:', r3, '（宿主数组 instanceof Array =', hostArr instanceof Array, '）');
try {
  const ctxObj = runner.call(scope, scope, '({a:1, m:new Map([["k","v"]])})');
  console.log('④ structuredClone(vm 对象) =>', JSON.stringify(structuredClone(ctxObj)));
} catch (e) { console.log('④ structuredClone THROW', (e as Error).message); }
// ⑤ 错误跨上下文形态
try { runner.call(scope, scope, 'null.x'); } catch (e) {
  console.log('⑤ e instanceof Error =', e instanceof Error, '| duck message =', (e as {message?: string}).message);
}
// ⑥ 内置名覆盖后可恢复？
ctx.Array = 1;
console.log('⑥ 覆盖后 typeof Array =', vm.runInContext('typeof Array', ctx), '| 可写回 =', (ctx.Array = Array, vm.runInContext('Array.isArray([1])', ctx)));
// ⑦ context 内 console
console.log('⑦ context 内 typeof console =', vm.runInContext('typeof console', ctx));
