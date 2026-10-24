/**
 * `#624` 真隔离可行性探针：`node:vm` 独立上下文能不能挡住 `#612` 审计出的残留面
 * （`process` / `Buffer` / `Function` / `globalThis.process` / `Function('return process')()`）。
 *
 * 同时量三件工程上必须先知道的事：
 *   ① 宿主函数能不能穿过上下文边界被脚本调用（`java.*` 全靠它）；
 *   ② 跨上下文对象的 `Array.isArray` / `instanceof` 表现（引擎大量按返回值的形态分流）；
 *   ③ `createContext` 的开销（每条规则都要新建一次，量级决定能不能上）。
 */
import vm from 'node:vm';

const results: string[] = [];

// —— ① 残留面是否消失 ——
const ctx = vm.createContext({});
function inVm(code: string): string {
  try {
    return String(vm.runInContext(`String(${code})`, ctx));
  } catch (e) {
    return 'THROW:' + String((e as Error).message).slice(0, 80);
  }
}
results.push(`typeof process                = ${inVm('typeof process')}`);
results.push(`typeof globalThis.process     = ${inVm('typeof globalThis.process')}`);
results.push(`typeof require                = ${inVm('typeof require')}`);
results.push(`typeof Buffer                 = ${inVm('typeof Buffer')}`);
results.push(`Function('return process')()  = ${inVm("typeof Function('return typeof process')()")}`);
results.push(`({}).constructor escape       = ${inVm("typeof ({}).constructor('return typeof process')()")}`);

// —— ② 宿主函数穿过边界 ——
const host = vm.createContext({
  java: {
    ajax: (u: string) => `HOST-AJAX:${u}`,
    toast: () => undefined,
  },
  result: 'R',
});
const cross = vm.runInContext('java.ajax("https://x") + "|" + result', host) as string;
results.push(`宿主函数跨上下文调用          = ${cross}`);

// —— ③ 跨上下文对象形态 ——
const arr = vm.runInContext('[1,2,3]', host) as unknown;
results.push(`Array.isArray(vm 数组)        = ${Array.isArray(arr)}`);
results.push(`vm 数组 instanceof Array      = ${arr instanceof Array}`);
const obj = vm.runInContext('({a:1})', host) as unknown;
results.push(`vm 对象 instanceof Object     = ${obj instanceof Object}`);
results.push(`JSON.stringify(vm 对象)       = ${JSON.stringify(obj)}`);
const err = (() => {
  try {
    vm.runInContext('throw new Error("boom")', host);
    return 'no-throw';
  } catch (e) {
    return `宿主可见=${e instanceof Error} msg=${(e as Error).message}`;
  }
})();
results.push(`vm 抛错到宿主                 = ${err}`);

// —— ④ 开销 ——
const t0 = process.hrtime.bigint();
const N = 2000;
for (let i = 0; i < N; i++) vm.createContext({});
const t1 = process.hrtime.bigint();
results.push(`createContext ×${N}           = ${Number(t1 - t0) / 1e6}ms（单次 ${(Number(t1 - t0) / 1e6 / N).toFixed(3)}ms）`);

console.log(results.join('\n'));
