/**
 * #751 两配置样本矩阵：逐源 reset → home / category / detail → 读 diag 增量。
 *
 * 用法：node tmp/probe751-run.mjs --base http://127.0.0.1:3641 --out tmp/probe751-w0.jsonl --samples tmp/d2-sample-751.json
 *
 * 记录每个源：
 *   · phases[]：每段 action / 墙钟 ms / 条数 / error（服务端 502 的 error 原文）
 *   · diag：l1 全量快照 + blocks 增量（l1-eval / sync-http / l1-timeout / curl 等）
 *   · 结果条数：home 分类数、category 卡片数、detail 字段与目录章数
 *
 * 断点续跑：已有 out 文件时，按 `${worker}|${id}` 去重跳过。
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const arg = (name, def = '') => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? def : def;
};
const BASE = arg('base', 'http://127.0.0.1:3641').replace(/\/$/, '');
const OUT = arg('out', 'tmp/probe751-w0.jsonl');
const SAMPLES = arg('samples', 'tmp/d2-sample-751.json');
const REQ_TIMEOUT = Number(arg('timeout', '120000'));
const ONLY = arg('only', '');

const samples = JSON.parse(readFileSync(SAMPLES, 'utf-8')).filter((s) => !ONLY || s.id === ONLY);
const done = new Set();
if (existsSync(OUT)) {
  for (const line of readFileSync(OUT, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try { const j = JSON.parse(line); done.add(j.id); } catch { /* ignore */ }
  }
}
console.log(`[probe751-run] base=${BASE} samples=${samples.length} done=${done.size} out=${OUT}`);

const brief = (s, n = 200) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);
const urlOf = (i) => String(i?.url ?? i?.bookUrl ?? i?.payload?.bookUrl ?? '');
const chapUrlOf = (c) => String(c?.payload?.chapterUrl ?? c?.payload?.url ?? c?.url ?? '');

let worker = null;
const diag = async (reset = false) => {
  const r = await fetch(`${BASE}/api/diag${reset ? '?reset=1' : ''}`, { signal: AbortSignal.timeout(10_000) });
  const j = await r.json();
  if (worker == null) worker = j?.l1?.workerEnabled ? 1 : 0;
  return j;
};

const post = async (body) => {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/api/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQ_TIMEOUT),
    });
    const text = await r.text();
    let j = {};
    try { j = JSON.parse(text); } catch { /* 非 JSON */ }
    return { ms: Date.now() - t0, status: r.status, j, raw: r.status >= 400 ? brief(text) : '' };
  } catch (e) {
    return { ms: Date.now() - t0, status: 0, j: {}, raw: `LOCAL:${brief(e?.message ?? e, 120)}` };
  }
};

const blocksOf = (snap) => {
  const out = {};
  for (const b of snap?.blocks ?? []) out[b.kind] = { n: b.n, totalMs: b.totalMs, maxMs: b.maxMs };
  return out;
};

const rows = [];
for (const s of samples) {
  if (done.has(s.id)) continue;
  await diag(true); // reset l1 + blocks + net
  const wall0 = Date.now();
  const phases = [];

  const home = await post({ sourceId: s.id, action: 'home' });
  const groups = Array.isArray(home.j?.filters) ? home.j.filters : [];
  const opts = [];
  for (const g of groups) {
    for (const o of g?.options ?? []) if (o?.value && !o?.header) opts.push(o.value);
  }
  phases.push({
    action: 'home',
    ms: home.ms,
    status: home.status,
    ok: home.status === 200 && !home.j?.error,
    groups: groups.length,
    options: opts.length,
    error: brief(home.j?.error ?? home.raw),
  });

  let firstUrl = '';
  if (opts.length) {
    const cat = await post({ sourceId: s.id, action: 'category', filters: { explore: opts[0] } });
    const items = Array.isArray(cat.j?.items) ? cat.j.items : [];
    firstUrl = urlOf(items[0]);
    phases.push({
      action: 'category',
      ms: cat.ms,
      status: cat.status,
      ok: cat.status === 200 && !cat.j?.error,
      items: items.length,
      firstUrl: brief(firstUrl, 120),
      error: brief(cat.j?.error ?? cat.raw),
    });
  } else {
    phases.push({ action: 'category', ms: 0, status: 0, ok: false, items: 0, skipped: '无可选分类', error: '' });
  }

  if (firstUrl) {
    const det = await post({ sourceId: s.id, action: 'detail', id: firstUrl });
    const chapters = (Array.isArray(det.j?.chapters) ? det.j.chapters : []).filter((c) => !c?.isVolume);
    const fields = ['title', 'author', 'coverUrl', 'intro', 'kind', 'lastChapter'].filter((k) => det.j?.[k]);
    phases.push({
      action: 'detail',
      ms: det.ms,
      status: det.status,
      ok: det.status === 200 && !det.j?.error,
      chapters: chapters.length,
      firstChapter: brief(chapUrlOf(chapters[0]), 120),
      fields,
      error: brief(det.j?.error ?? det.j?.tocError ?? det.raw),
    });
  } else {
    phases.push({ action: 'detail', ms: 0, status: 0, ok: false, chapters: 0, skipped: '无 bookUrl', error: '' });
  }

  const snap = await diag(false);
  const row = {
    id: s.id,
    name: s.name,
    bucket: s.bucket,
    features: s.features,
    worker,
    wallMs: Date.now() - wall0,
    phases,
    diag: { l1: snap?.l1 ?? null, blocks: blocksOf(snap) },
  };
  appendFileSync(OUT, `${JSON.stringify(row)}\n`, 'utf-8');
  rows.push(row);
  const cat = phases.find((p) => p.action === 'category');
  const det = phases.find((p) => p.action === 'detail');
  const l1 = row.diag.l1 ?? {};
  console.log(
    `[${s.id}] ${s.bucket} wall=${row.wallMs}ms home=${phases[0].ms}/${phases[0].options}opt ` +
    `cat=${cat?.ms ?? '-'}/${cat?.items ?? '-'} det=${det?.ms ?? '-'}/${det?.chapters ?? '-'} ` +
    `elig=${l1.eligible ?? 0} w=${l1.routed?.worker ?? 0} l1=${l1.routed?.l1 ?? 0} ` +
    `drop=${l1.drops?.count ?? 0} to=${l1.timeout?.n ?? 0} curl=${l1.curl?.blocked ?? 0}/${l1.curl?.fallback ?? 0} ` +
    `reason=${JSON.stringify(l1.reasons ?? {})}`,
  );
}

console.log(`[probe751-run] done rows=${rows.length} total=${done.size + rows.length} worker=${worker}`);
