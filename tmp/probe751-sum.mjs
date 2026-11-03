/**
 * #751 汇总：读两配置 JSONL → 分布表 / 功能一致性 / 异常差异。
 *
 * 用法：node tmp/probe751-sum.mjs
 * 输出：tmp/probe751-sum.json + 控制台表
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const load = (f) => {
  if (!existsSync(f)) return [];
  return readFileSync(f, 'utf-8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
};
const w0 = load('tmp/probe751-w0.jsonl');
const w1 = load('tmp/probe751-w1.jsonl');
/**
 * `/api/diag?reset=1` **不清 `blocks`**（只清 net/l1）⇒ 每条记录里的 blocks 是进程启动以来的
 * 累计快照。这里按文件顺序做差，得到「该源本次三段」的真实增量（含启动首条的基线开销）。
 */
const deltas = (rows) => {
  const prev = {};
  for (const r of rows) {
    const cur = r.diag?.blocks ?? {};
    const d = {};
    for (const [k, b] of Object.entries(cur)) {
      const p = prev[k] ?? { n: 0, totalMs: 0, maxMs: 0 };
      d[k] = { n: num(b.n) - num(p.n), totalMs: num(b.totalMs) - num(p.totalMs), maxMs: num(b.maxMs) };
    }
    r.diag = r.diag ?? {};
    r.diag.blocksDelta = d;
    for (const [k, b] of Object.entries(cur)) prev[k] = b;
  }
  return rows;
};
const byId = (rows) => new Map(rows.map((r) => [r.id, r]));

const addMap = (dst, src) => { for (const [k, v] of Object.entries(src ?? {})) dst[k] = (dst[k] ?? 0) + v; };
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
deltas(w0);
deltas(w1);

const summarize = (rows) => {
  const s = {
    n: rows.length,
    l1: { routedWorker: 0, routedL1: 0, eligible: 0 },
    reasons: {},
    drops: { count: 0, bindings: {} },
    timeout: { n: 0, maxMs: 0 },
    curl: { fallback: 0, blocked: 0, reasons: {} },
    blocks: {},
    wallMs: 0,
    phases: { homeOk: 0, catOk: 0, detOk: 0, homeOptions: 0, items: 0, chapters: 0 },
  };
  for (const r of rows) {
    const l1 = r.diag?.l1 ?? {};
    s.l1.routedWorker += num(l1.routed?.worker);
    s.l1.routedL1 += num(l1.routed?.l1);
    s.l1.eligible += num(l1.eligible);
    addMap(s.reasons, l1.reasons);
    s.drops.count += num(l1.drops?.count);
    addMap(s.drops.bindings, l1.drops?.bindings);
    s.timeout.n += num(l1.timeout?.n);
    s.timeout.maxMs = Math.max(s.timeout.maxMs, num(l1.timeout?.maxMs));
    s.curl.fallback += num(l1.curl?.fallback);
    s.curl.blocked += num(l1.curl?.blocked);
    addMap(s.curl.reasons, l1.curl?.reasons);
    for (const [k, b] of Object.entries(r.diag?.blocksDelta ?? {})) {
      const cur = s.blocks[k] ?? (s.blocks[k] = { n: 0, totalMs: 0, maxMs: 0 });
      cur.n += num(b.n); cur.totalMs += num(b.totalMs); cur.maxMs = Math.max(cur.maxMs, num(b.maxMs));
    }
    s.wallMs += num(r.wallMs);
    const home = r.phases?.find((p) => p.action === 'home');
    const cat = r.phases?.find((p) => p.action === 'category');
    const det = r.phases?.find((p) => p.action === 'detail');
    if (home?.ok) s.phases.homeOk += 1;
    if (cat?.ok && cat.items > 0) s.phases.catOk += 1;
    if (det?.ok && det.chapters > 0) s.phases.detOk += 1;
    s.phases.homeOptions += num(home?.options);
    s.phases.items += num(cat?.items);
    s.phases.chapters += num(det?.chapters);
  }
  return s;
};

const a = summarize(w0);
const b = summarize(w1);

const normErr = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const cmpRows = [];
const paired = [];
for (const [id, r0] of byId(w0)) {
  const r1 = byId(w1).get(id);
  if (!r1) continue;
  paired.push([r0, r1]);
  const diff = [];
  for (const action of ['home', 'category', 'detail']) {
    const p0 = r0.phases?.find((p) => p.action === action);
    const p1 = r1.phases?.find((p) => p.action === action);
    const count0 = action === 'home' ? p0?.options : action === 'category' ? p0?.items : p0?.chapters;
    const count1 = action === 'home' ? p1?.options : action === 'category' ? p1?.items : p1?.chapters;
    if (num(count0) !== num(count1)) diff.push(`${action}: count ${count0}≠${count1}`);
    if (action === 'detail') {
      const f0 = (p0?.fields ?? []).join(','), f1 = (p1?.fields ?? []).join(',');
      if (f0 !== f1) diff.push(`detail: fields [${f0}]≠[${f1}]`);
    }
    if (normErr(p0?.error) !== normErr(p1?.error)) diff.push(`${action}: err "${normErr(p0?.error)}"≠"${normErr(p1?.error)}"`);
    if (num(p0?.status) !== num(p1?.status)) diff.push(`${action}: status ${p0?.status}≠${p1?.status}`);
  }
  const s0 = r0.phases?.map((p) => p.status).join('/');
  const s1 = r1.phases?.map((p) => p.status).join('/');
  if (diff.length) cmpRows.push({ id, name: r0.name, bucket: r0.bucket, worker: r1.worker, status: `${s0} vs ${s1}`, diff, eligible: r1.diag?.l1?.eligible ?? 0 });
}

/**
 * 「可比子集」：输出条数与状态码完全一致的源。
 * 只有这样，两配置的 worker/L1 段数才在同一负载下可比（否则 w1 多抓到 981 章会
 * 凭空多出 981 次 L1 求值，把总量污染成「w1 更慢」）。
 */
const phaseCount = (r, action) => {
  const p = r.phases?.find((x) => x.action === action);
  return action === 'home' ? num(p?.options) : action === 'category' ? num(p?.items) : num(p?.chapters);
};
const comparable = [];
for (const [r0, r1] of paired) {
  let same = true;
  for (const action of ['home', 'category', 'detail']) {
    const p0 = r0.phases?.find((p) => p.action === action);
    const p1 = r1.phases?.find((p) => p.action === action);
    if (num(p0?.status) !== num(p1?.status) || phaseCount(r0, action) !== phaseCount(r1, action)) same = false;
    if (num(p0?.status) !== 200) same = false; // 失败段不可比
  }
  if (!same) continue;
  comparable.push({
    id: r0.id, bucket: r0.bucket,
    dWorker: num(r1.diag?.l1?.routed?.worker) - num(r0.diag?.l1?.routed?.worker),
    dL1: num(r0.diag?.l1?.routed?.l1) - num(r1.diag?.l1?.routed?.l1),
    eligible: num(r1.diag?.l1?.eligible),
    dWall: num(r1.wallMs) - num(r0.wallMs),
    l1el0: num(r0.diag?.blocksDelta?.['l1-eval']?.totalMs), l1el1: num(r1.diag?.blocksDelta?.['l1-eval']?.totalMs),
    sh0: num(r0.diag?.blocksDelta?.['sync-http']?.totalMs), sh1: num(r1.diag?.blocksDelta?.['sync-http']?.totalMs),
  });
}
const agg = (rows, k) => rows.reduce((s, x) => s + num(x[k]), 0);

const out = {
  generatedAt: new Date().toISOString(),
  comparable: {
    n: comparable.length,
    dWorker: agg(comparable, 'dWorker'),
    dL1: agg(comparable, 'dL1'),
    eligible: agg(comparable, 'eligible'),
    l1evalW0: agg(comparable, 'l1el0'), l1evalW1: agg(comparable, 'l1el1'),
    syncHttpW0: agg(comparable, 'sh0'), syncHttpW1: agg(comparable, 'sh1'),
    dWall: agg(comparable, 'dWall'),
    moved: comparable.filter((x) => x.dWorker > 0).length,
    rows: comparable,
  },
  w0: a, w1: b,
  pairedCount: paired.length,
  consistent: paired.filter(([r0, r1]) => {
    const d = cmpRows.find((x) => x.id === r0.id);
    return !d;
  }).length,
  diffs: cmpRows,
  hits: paired.filter(([, r1]) => num(r1.diag?.l1?.eligible) > 0)
    .map(([r0, r1]) => ({
      id: r1.id, name: r1.name, bucket: r1.bucket,
      eligible: r1.diag.l1.eligible, worker: r1.diag.l1.routed.worker, l1: r1.diag.l1.routed.l1,
      drops: r1.diag.l1.drops, reasons: r1.diag.l1.reasons,
      w0eligible: r0.diag?.l1?.eligible ?? 0, w0worker: r0.diag?.l1?.routed?.worker ?? 0,
      beats: r1.wallMs, w0wall: r0.wallMs,
    })),
};
writeFileSync('tmp/probe751-sum.json', JSON.stringify(out, null, 2), 'utf-8');

const fmt = (x) => String(x).padStart(8);
console.log('\n== 总计 ==');
console.log('config            rows  worker   L1   eligible   drops  timeout  curlBlock  wallMs');
for (const [k, s] of [['w0', a], ['w1', b]]) {
  console.log(
    `${k.padEnd(6)}${fmt(s.n)}${fmt(s.l1.routedWorker)}${fmt(s.l1.routedL1)}${fmt(s.l1.eligible)}${fmt(s.drops.count)}${fmt(s.timeout.n)}${fmt(s.curl.blocked)}${fmt(s.wallMs)}`,
  );
}
console.log('\n== reasons ==');
const keys = new Set([...Object.keys(a.reasons), ...Object.keys(b.reasons)]);
for (const k of [...keys].sort()) console.log(`  ${k.padEnd(16)} w0=${a.reasons[k] ?? 0}  w1=${b.reasons[k] ?? 0}`);
console.log('\n== blocks（全样本累计）==');
const bkeys = new Set([...Object.keys(a.blocks), ...Object.keys(b.blocks)]);
for (const k of [...bkeys].sort()) {
  const x = a.blocks[k] ?? { n: 0, totalMs: 0, maxMs: 0 };
  const y = b.blocks[k] ?? { n: 0, totalMs: 0, maxMs: 0 };
  console.log(`  ${k.padEnd(16)} w0 n=${x.n} ${Math.round(x.totalMs)}ms max=${Math.round(x.maxMs)} | w1 n=${y.n} ${Math.round(y.totalMs)}ms max=${Math.round(y.maxMs)}`);
}
console.log('\n== drops 明细 ==');
console.log('w0', JSON.stringify(a.drops), '\nw1', JSON.stringify(b.drops));
console.log('w0 curl', JSON.stringify(a.curl), '\nw1 curl', JSON.stringify(b.curl));
console.log('\n== 可比子集（条数/状态一致的源）==');
console.log(`n=${out.comparable.n} 移动段(worker+)=${out.comparable.moved}  dWorker=${out.comparable.dWorker} dL1=${out.comparable.dL1} eligible=${out.comparable.eligible}`);
console.log(`l1-eval totalMs w0=${Math.round(out.comparable.l1evalW0)} → w1=${Math.round(out.comparable.l1evalW1)}  sync-http w0=${Math.round(out.comparable.syncHttpW0)} → w1=${Math.round(out.comparable.syncHttpW1)}  dWall=${out.comparable.dWall}`);
for (const x of comparable.filter((c) => c.dWorker > 0 || c.dL1 > 0).sort((p, q) => q.dL1 - p.dL1).slice(0, 20)) {
  console.log(`  ${x.id} [${x.bucket}] dWorker=${x.dWorker} dL1=${x.dL1} elig=${x.eligible} l1eval ${Math.round(x.l1el0)}→${Math.round(x.l1el1)}ms syncHttp ${Math.round(x.sh0)}→${Math.round(x.sh1)}ms dWall=${x.dWall}`);
}

console.log('\n== 功能一致性 ==');
console.log(`paired=${paired.length} consistent=${out.consistent} diff=${cmpRows.length}`);
for (const d of cmpRows.slice(0, 30)) console.log(`  ${d.id} [${d.bucket}] status=${d.status} ${d.diff.join(' | ')}`);
console.log(`\n== D1 命中（w1 eligible>0）: ${out.hits.length} ==`);
for (const h of out.hits.slice(0, 40)) {
  console.log(`  ${h.id} [${h.bucket}] elig=${h.eligible} worker=${h.worker} l1=${h.l1} drop=${JSON.stringify(h.drops.bindings)} reasons=${JSON.stringify(h.reasons)} wall w0=${h.w0wall} w1=${h.beats}`);
}
