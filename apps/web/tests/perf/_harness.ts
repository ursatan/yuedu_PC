/**
 * 性能基线脚本的**公用小工具**（只给 `tests/perf/**` 用，不进 `src/` 生产路径）。
 *
 * 设计约束（任务书 Task 4）：
 *  · 只读：不改任何被测代码，不在生产路径里加计时器；
 *  · 指标能取到的才取，取不到的**必须**记成「不可观测」并写清原因，不许编数；
 *  · 输出一份 JSON 快照（不入库，随 REPORT 给）。
 *
 * ⚠️ 这里所有耗时都来自**本文件自己的 `performance.now()` 采样**，被测函数一行没改。
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface Stats {
  /** 采样次数 */
  n: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
  /** 变异系数（σ / mean）：用来判「这个指标能不能当门槛」 */
  cv: number;
}

/** 指标值：能取到就是数字/字符串，取不到就统一写成 `不可观测` + 原因 */
export type Metric = number | string | { value: number | string; note: string };

export const UNOBSERVABLE = (why: string): Metric => ({ value: '不可观测', note: why });

function round(n: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/** 跑 `fn` `reps` 次，返回耗时统计（毫秒） */
export function measure(fn: () => void, reps: number, warmup = 3): Stats {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < reps; i += 1) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  const n = samples.length;
  const mean = samples.reduce((a, b) => a + b, 0) / n;
  const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const sd = Math.sqrt(variance);
  samples.sort((a, b) => a - b);
  return {
    n,
    meanMs: round(mean),
    p50Ms: round(samples[Math.min(n - 1, Math.floor(n * 0.5))]!),
    p95Ms: round(samples[Math.min(n - 1, Math.floor(n * 0.95))]!),
    minMs: round(samples[0]!),
    maxMs: round(samples[n - 1]!),
    cv: round(mean > 0 ? sd / mean : 0, 4),
  };
}

/** 变异系数门槛：> 15% 的指标在 CI 上会抖，不适合当门槛（本轮只记录，不设卡） */
export const CV_GATE = 0.15;

export function cvVerdict(s: Stats): string {
  return s.cv <= CV_GATE
    ? `稳定（CV ${(s.cv * 100).toFixed(1)}% ≤ ${CV_GATE * 100}%）⇒ 可以当门槛`
    : `波动大（CV ${(s.cv * 100).toFixed(1)}% > ${CV_GATE * 100}%）⇒ 不适合作门槛，只做趋势参考`;
}

export interface Snapshot {
  chain: string;
  what: string;
  env: { node: string; platform: string; arch: string; cpus: number };
  generatedAt: string;
  metrics: Record<string, Metric>;
  stats: Record<string, Stats>;
  judgement: Record<string, string>;
  notes: string[];
}

/** 组装快照骨架（环境信息一次取齐，便于跨机对照） */
export function baseSnapshot(chain: string, what: string): Snapshot {
  return {
    chain,
    what,
    env: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpus: os.cpus().length,
    },
    generatedAt: new Date().toISOString(),
    metrics: {},
    stats: {},
    judgement: {},
    notes: [],
  };
}

/** 打印一段人读的表格（JSON 里也有同样内容） */
export function printTable(snap: Snapshot): void {
  console.log(`\n== ${snap.chain} ==  ${snap.what}`);
  for (const [k, s] of Object.entries(snap.stats)) {
    console.log(
      `  ${k.padEnd(22)} n=${String(s.n).padStart(5)}  mean=${String(s.meanMs).padStart(9)}ms` +
      `  p50=${String(s.p50Ms).padStart(9)}ms  p95=${String(s.p95Ms).padStart(9)}ms` +
      `  max=${String(s.maxMs).padStart(9)}ms  CV=${(s.cv * 100).toFixed(1)}%`,
    );
  }
  for (const [k, v] of Object.entries(snap.metrics)) {
    if (typeof v === 'object' && v !== null && 'value' in v) {
      console.log(`  ${k.padEnd(22)} = ${String(v.value)}  （${v.note}）`);
    } else {
      console.log(`  ${k.padEnd(22)} = ${String(v)}`);
    }
  }
  for (const n of snap.notes) console.log(`  · ${n}`);
}

/** 写 JSON 快照（路径取 `argv[2]`，缺省写到系统临时目录 —— 不落进仓库） */
export async function writeSnapshot(snap: Snapshot, argv: string[]): Promise<string> {
  const out = argv[2] ?? path.join(os.tmpdir(), `yuedu-perf-${snap.chain}.json`);
  await fs.writeFile(out, `${JSON.stringify(snap, null, 2)}\n`, 'utf8');
  return out;
}
