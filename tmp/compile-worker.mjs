import fs from 'node:fs';
import vm from 'node:vm';
const s = fs.readFileSync('packages/core/src/sandbox/worker-pool.ts', 'utf8');
const i = s.indexOf('const WORKER_SRC = String.raw`') + 'const WORKER_SRC = String.raw`'.length;
const j = s.indexOf('`;', i);
const src = s.slice(i, j);
console.log('WORKER_SRC 长度', src.length);
try { new vm.Script(src); console.log('编译 OK'); } catch (e) {
  console.log('编译失败:', e.message);
  const m = /:(\d+)/.exec(e.stack) || /<anonymous>:(\d+)/.exec(e.stack);
  if (m) { const ln = Number(m[1]); console.log('行', ln, '附近:'); console.log(src.split('\n').slice(Math.max(0,ln-4), ln+3).map((l,n)=>(ln-3+n)+': '+l.slice(0,120)).join('\n')); }
}
