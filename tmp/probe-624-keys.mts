import vm from 'node:vm';
const ctx = vm.createContext({});
console.log('初始 Reflect.ownKeys(ctx) =', JSON.stringify(Reflect.ownKeys(ctx)).slice(0, 120));
ctx.java = { a: 1 };
console.log('注入后 Reflect.ownKeys(ctx) =', JSON.stringify(Reflect.ownKeys(ctx)).slice(0, 200));
console.log('context 内 Object.keys(globalThis) 数量 =', vm.runInContext('Object.keys(globalThis).length', ctx));
console.log('context 内 Object.keys 前 6 =', JSON.stringify(vm.runInContext('Object.keys(globalThis).slice(0,6)', ctx)));
// 覆盖内置后再看枚举
ctx.Array = 1;
console.log('覆盖 Array 后 ownKeys =', JSON.stringify(Reflect.ownKeys(ctx)).slice(0, 200));
console.log('context 内 typeof Array =', vm.runInContext('typeof Array', ctx));
delete (ctx as Record<string, unknown>).Array;
console.log('delete ctx.Array 后 context 内 typeof Array =', vm.runInContext('typeof Array', ctx));
// 从 context 内部删除/枚举（更可靠的一面）
console.log('context 内 delete globalThis.Array 后 =', vm.runInContext('delete globalThis.Array; typeof Array', ctx));
console.log('context 内 globalThis.Array = Array 恢复 =', vm.runInContext('globalThis.Array = Array; typeof Array', ctx));
