import { Worker } from 'node:worker_threads';
const w = new Worker(`
const vm = require('node:vm');
const ctx = vm.createContext({});
const names = ['fetch','performance','URL','URLSearchParams','crypto','structuredClone','TextEncoder','TextDecoder','AbortController','atob','btoa','setTimeout','queueMicrotask','console','Buffer','process','require','global','globalThis','Promise','Map','Set','WeakMap','Symbol','Proxy','Reflect','JSON','Math','Date','RegExp','Error','Uint8Array','ArrayBuffer','BigInt','Intl','navigator','self','window','document','location','localStorage','WebAssembly','SharedArrayBuffer','Atomics','FinalizationRegistry','WeakRef','escape','unescape','encodeURIComponent','decodeURIComponent','parseInt','isNaN','undefined','NaN','Infinity'];
const parent = require('node:worker_threads').parentPort;
const out = {};
for (const n of names) {
  let a = 'X', b = 'X';
  try { a = eval('typeof ' + n); } catch {}
  try { b = vm.runInContext('typeof ' + n, ctx); } catch {}
  out[n] = a + ' -> ' + b;
}
parent.postMessage(out);
`, { eval: true });
w.on('message', (m) => {
  for (const [k, v] of Object.entries(m)) if (v !== 'function -> function' && v !== 'object -> object' && v !== 'undefined -> undefined') console.log(k.padEnd(22), v);
  w.terminate();
});
