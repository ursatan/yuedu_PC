/**
 * `#887` 复现尝试：`POST /api/sources/:id/login` 期间主线程是否出现 ≥5s stall。
 *
 * 只打隔离实例（3418），不碰 3000。观测：该实例自己的 `stall-report.log`。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE ?? 'http://127.0.0.1:3418';
const DATA = process.env.DATA ?? 'F:/yuedu_PC/tmp/probeTmp/iso-887';
const IDS = [
  'https___8kyingku56111786.buzz',
  'https___www.copymanga.site',
  'https___mapi.hotmangasd.com',
  'https___blind.nxnmihyk.cc',
];
const ROUNDS = Number(process.env.ROUNDS ?? 2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });

function stalls() {
  const f = join(DATA, 'stall-report.log');
  if (!existsSync(f)) return { n: 0, lines: [] };
  const lines = [];
  for (const ln of readFileSync(f, 'utf-8').split(/\r?\n/)) {
    const m = /\[stall\]\s+stall\s+ms=(\d+)\s+inflight=(.*?)\s+blocks=/.exec(ln);
    if (m) lines.push({ ms: Number(m[1]), inflight: m[2].slice(0, 100) });
  }
  return { n: lines.length, lines };
}

// 启动瞬间的历史条数（隔离目录是新建的，正常应为 0）
const base = stalls().n;
console.log(`${now()} 基线 stall=${base}（data=${DATA}）`);

for (let r = 1; r <= ROUNDS; r++) {
  for (const id of IDS) {
    const t = Date.now();
    let status = 0;
    let body = '';
    try {
      const res = await fetch(`${BASE}/api/sources/${encodeURIComponent(id)}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(120_000),
      });
      status = res.status;
      body = (await res.text()).slice(0, 120);
    } catch (e) {
      body = `ERR ${e?.message ?? e}`;
    }
    const s = stalls();
    console.log(
      `${now()} r${r} ${id.slice(6, 34).padEnd(28)} ${String(Date.now() - t).padStart(7)}ms status=${status} stallTotal=${s.n - base} ${body ? `| ${body}` : ''}`,
    );
  }
}

const s = stalls();
console.log(`\n=== 结束：stall=${s.n - base}（基线 ${base}）===`);
for (const x of s.lines) console.log(`  ms=${x.ms} inflight=${x.inflight}`);
