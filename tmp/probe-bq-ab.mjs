/**
 * 用途：类BQ 端到端 A/B —— 同一份源，在两个服务实例（旧 bundle / 新 bundle）上跑「搜索→详情」，
 *       对比 `kind`（源自 `[property~=category|status|update_time]@content##\s.*`）等字段。
 * 用法：BASE=http://127.0.0.1:3402 node tmp/probe-bq-ab.mjs 看漫画
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:3402';
const NAME = process.argv[2] ?? '看漫画';

const all = (await (await fetch(`${BASE}/api/sources?kind=legado`)).json()).sources;
const src = all.find((s) => (s.name ?? '').includes(NAME));
if (!src) {
  console.log('找不到源', NAME);
  process.exit(1);
}

async function api(body, ms = 70_000) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  return r.json();
}

const s = await api({ sourceId: src.id, action: 'search', keyword: process.env.KW ?? '剑' });
const first = (s.items ?? [])[0];
console.log(`源=${src.name}  搜索 items=${(s.items ?? []).length}`);
if (!first) {
  console.log('搜索无结果，无法继续：', JSON.stringify(s).slice(0, 200));
  process.exit(0);
}
console.log(`首项 title=${first.title}`);
const d = await api({ sourceId: src.id, action: 'detail', id: JSON.stringify(first.payload ?? {}) });
const pick = {};
for (const k of ['title', 'author', 'kind', 'intro', 'lastChapter', 'cover', 'tocUrl', 'wordCount']) {
  if (k in d) pick[k] = String(d[k] ?? '').slice(0, 60);
}
console.log('详情字段：', JSON.stringify(pick, null, 1));
if (process.env.DUMP) {
  console.log('响应全部键：', Object.keys(d).join(', '));
  console.log('原始：', JSON.stringify(d).slice(0, 900));
}
