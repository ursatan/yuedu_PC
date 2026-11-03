/**
 * `#754` 服务级压测探针：一次「K 个并发 detail」→ 墙钟 / 章数 / diag 增量 / stall / RSS。
 *
 * 用法：
 *   node tmp/probe754-bench.mjs --base http://127.0.0.1:3651 --book "<bookUrl>" \
 *     --data tmp/probe751-w0 --log tmp/probe751-logs/3651.log --k 4 --tag host-cold
 *
 * 口径：
 *   · diag：先 `?reset=1`（清 net/l1），再取 blocks 基线；请求后取快照做差（blocks 的 reset 不清，必须做差）；
 *   · stall：读 `DATA_DIR/stall-report.log` 中 `[stall] stall ms=` 的条数与最大值（只统计本轮新增行）；
 *   · `[toc]`：从服务日志里取本轮新增的 `[toc] … 章目录 …s` 行（每请求一行）。
 */
import { existsSync, readFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';

const arg = (name, def = '') => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? def : def;
};
const BASE = arg('base', 'http://127.0.0.1:3651').replace(/\/$/, '');
const BOOK = arg('book') || (existsSync(arg('bookfile', 'tmp/probe754-book.txt'))
  ? readFileSync(arg('bookfile', 'tmp/probe754-book.txt'), 'utf8').trim()
  : '');
const DATA = path.resolve(arg('data', 'tmp/probe751-w0'));
const LOG = path.resolve(arg('log', 'tmp/probe751-logs/3651.log'));
const K = Number(arg('k', '4'));
const TAG = arg('tag', 'run');
const OUT = arg('out', 'tmp/probe754-bench.jsonl');
const SID = arg('source', 'https___api-bc.wtzw.com_____API');
const TIMEOUT = Number(arg('timeout', '180000'));

const diag = async (reset = false) => {
  const r = await fetch(`${BASE}/api/diag${reset ? '?reset=1' : ''}`, { signal: AbortSignal.timeout(15000) });
  return r.json();
};
const blocksOf = (d) => {
  const out = {};
  for (const b of d?.blocks ?? []) out[b.kind] = { n: b.n, totalMs: b.totalMs, maxMs: b.maxMs };
  return out;
};
const blockDelta = (a, b) => {
  const out = {};
  for (const k of Object.keys(a)) {
    const x = a[k];
    const y = b[k] ?? { n: 0, totalMs: 0, maxMs: 0 };
    if (x.n - y.n > 0) out[k] = { n: x.n - y.n, totalMs: +(x.totalMs - y.totalMs).toFixed(1), maxMs: +x.maxMs.toFixed(1) };
  }
  return out;
};

const readLines = (file) => {
  try { return existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []; } catch { return []; }
};
const stallFile = path.join(DATA, 'stall-report.log');
const stallsBefore = readLines(stallFile).length;
const logBefore = readLines(LOG).length;

const base = await diag(true);
const b0 = blocksOf(base);

const t0 = Date.now();
const results = await Promise.all(
  Array.from({ length: K }, async () => {
    const s = Date.now();
    try {
      const r = await fetch(`${BASE}/api/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sourceId: SID, action: 'detail', id: BOOK }),
        signal: AbortSignal.timeout(TIMEOUT),
      });
      const text = await r.text();
      let j = {};
      try { j = JSON.parse(text); } catch { /* 非 JSON */ }
      return {
        ms: Date.now() - s,
        status: r.status,
        chapters: Array.isArray(j?.chapters) ? j.chapters.filter((c) => !c?.isVolume).length : -1,
        title: String(j?.title ?? ''),
        error: String(j?.error ?? j?.tocError ?? (r.status >= 400 ? text : '')).slice(0, 180),
      };
    } catch (e) {
      return { ms: Date.now() - s, status: 0, chapters: -1, title: '', error: `LOCAL:${String(e?.message ?? e).slice(0, 150)}` };
    }
  }),
);
const wall = Date.now() - t0;

const after = await diag(false);
const b1 = blocksOf(after);

const stalls = readLines(stallFile).slice(stallsBefore).filter((l) => l.includes('[stall] stall ms='));
const stallMax = stalls.reduce((m, l) => Math.max(m, Number((/stall ms=(\d+)/.exec(l) ?? [])[1] ?? 0)), 0);
const tocLines = readLines(LOG).slice(logBefore).filter((l) => l.includes('[toc]') && l.includes('章目录'));

const row = {
  tag: TAG,
  worker: after?.dom?.enabled ? 1 : 0,
  warmup: after?.dom?.warmup ?? null,
  activeWorkers: after?.dom?.active ?? 0,
  warmed: after?.dom?.warmed ?? 0,
  reclaimed: after?.dom?.reclaimed ?? 0,
  k: K,
  wallMs: wall,
  reqs: results,
  chaptersOk: results.filter((r) => r.chapters >= 0).map((r) => r.chapters),
  diag: { blocks: blockDelta(b1, b0), l1: after?.l1 ?? null, net: after?.net ?? null },
  stall: { n: stalls.length, maxMs: stallMax, lines: stalls.slice(0, 6).map((l) => l.trim().slice(0, 220)) },
  toc: tocLines.slice(-K).map((l) => l.trim().slice(0, 220)),
  mem: after?.mem ?? null,
};
appendFileSync(OUT, `${JSON.stringify(row)}\n`, 'utf-8');
console.log(
  `[${TAG}] wall=${(wall / 1000).toFixed(2)}s req=${results.map((r) => `${r.ms}ms/${r.chapters}章${r.error ? '✗' : ''}`).join(' ')} ` +
    `stall=${stalls.length}/${stallMax}ms rss=${row.mem?.rssMB ?? '-'}MB active=${row.activeWorkers} ` +
    `blocks=${JSON.stringify(row.diag.blocks)}`,
);
for (const l of row.toc) console.log(`  ${l}`);
for (const l of row.stall.lines) console.log(`  ${l}`);
