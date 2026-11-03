import { readFileSync } from 'node:fs';
const load = (f) => readFileSync(f, 'utf-8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const w0 = load('tmp/probe751-w0.jsonl');
const w1 = load('tmp/probe751-w1.jsonl');
const m1 = new Map(w1.map((r) => [r.id, r]));
const n = (x) => Number(x ?? 0);
const pc = (r, a) => {
  const p = r.phases?.find((x) => x.action === a);
  return a === 'home' ? n(p?.options) : a === 'category' ? n(p?.items) : n(p?.chapters);
};
const st = (r) => r.phases?.map((p) => p.status).join('/') ?? '';
console.log('| # | 源 id | 桶 | w0 opt/items/ch | w1 opt/items/ch | w1 eligible | L1→worker | wall w0→w1 | 备注 |');
console.log('|-|-|-|-|-|-|-|-|-|');
let i = 0;
for (const r0 of w0) {
  const r1 = m1.get(r0.id);
  if (!r1) continue;
  i += 1;
  const l0 = r0.diag?.l1 ?? {}, l1 = r1.diag?.l1 ?? {};
  const same = ['home', 'category', 'detail'].every((a) => pc(r0, a) === pc(r1, a) && n(r0.phases?.find((p) => p.action === a)?.status) === n(r1.phases?.find((p) => p.action === a)?.status));
  const moved = same ? Math.max(0, n(l0.routed?.l1) - n(l1.routed?.l1)) : '—';
  const note = st(r0) !== st(r1) ? '状态不同' : pc(r0, 'detail') !== pc(r1, 'detail') ? '目录数不同' : (n(l1.eligible) > 0 ? '有判据命中' : '');
  console.log(
    `| ${i} | \`${r0.id.replace(/\|/g, '\\|')}\` | ${r0.bucket} | ${pc(r0, 'home')}/${pc(r0, 'category')}/${pc(r0, 'detail')} | ${pc(r1, 'home')}/${pc(r1, 'category')}/${pc(r1, 'detail')} | ${n(l1.eligible)} | ${moved} | ${n(r0.wallMs)}→${n(r1.wallMs)} | ${note} |`,
  );
}
