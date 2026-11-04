import fs from 'node:fs';

const PROF = process.argv[2] ?? 'tmp/prof770/one.cpuprofile';
const raw = JSON.parse(fs.readFileSync(PROF, 'utf8'));
const nodes = new Map(raw.nodes.map((n) => [n.id, n]));
const selfById = new Map();
const gc = { samples: 0, ms: 0 };
const idle = { samples: 0, ms: 0 };
let total = 0;

for (let i = 0; i < raw.samples.length; i += 1) {
  const id = raw.samples[i];
  const dt = (raw.timeDeltas?.[i] ?? 0) / 1000; // us → ms
  const n = nodes.get(id);
  if (!n) continue;
  selfById.set(id, (selfById.get(id) ?? 0) + dt);
  total += dt;
  if (n.callFrame.functionName === '(garbage collector)') { gc.samples += 1; gc.ms += dt; }
  if (n.callFrame.functionName === '(idle)' || n.callFrame.functionName === '(program)') { idle.samples += 1; idle.ms += dt; }
}

// 子树 inclusive（同 id 只算一次自身，避免递归重复）
const incl = new Map();
const calcIncl = (id, stack = new Set()) => {
  if (incl.has(id)) return incl.get(id);
  if (stack.has(id)) return 0;
  const n = nodes.get(id);
  if (!n) return 0;
  stack.add(id);
  let sum = selfById.get(id) ?? 0;
  for (const c of n.children ?? []) sum += calcIncl(c, stack);
  stack.delete(id);
  incl.set(id, sum);
  return sum;
};
for (const id of nodes.keys()) calcIncl(id);

// 合并同函数（name|url|line）
const merged = new Map();
for (const [id, self] of selfById) {
  const cf = nodes.get(id)?.callFrame;
  if (!cf) continue;
  const key = `${cf.functionName || '(anonymous)'} | ${cf.url}:${cf.lineNumber}`;
  const m = merged.get(key) ?? { name: cf.functionName || '(anonymous)', url: cf.url, line: cf.lineNumber, self: 0, incl: 0, samples: 0 };
  m.self += self;
  m.incl += incl.get(id) ?? 0;
  m.samples += 1;
  merged.set(key, m);
}

const rows = [...merged.values()].sort((a, b) => b.self - a.self);
const nonIdle = total - idle.ms;
console.log(`duration=${((raw.endTime - raw.startTime) / 1000).toFixed(0)}ms samples=${raw.samples.length} totalSelf=${total.toFixed(0)}ms idle=${idle.ms.toFixed(0)}ms(${(idle.ms / total * 100).toFixed(1)}%) gc=${gc.ms.toFixed(0)}ms(${(gc.ms / total * 100).toFixed(1)}%, 非idle中 ${(gc.ms / nonIdle * 100).toFixed(1)}%) 非idle=${nonIdle.toFixed(0)}ms`);
console.log('self_ms | incl_ms | 占非idle | samples | function @ url:line');
for (const r of rows.slice(0, 22)) {
  const short = (r.url || '(native)').replace(/^.*[\\/](?=[^\\/]*$)/, '');
  console.log(`${r.self.toFixed(1).padStart(8)} | ${r.incl.toFixed(1).padStart(8)} | ${(r.self / nonIdle * 100).toFixed(1).padStart(5)}% | ${String(r.samples).padStart(5)} | ${r.name} @ ${short}:${r.line}`);
}
