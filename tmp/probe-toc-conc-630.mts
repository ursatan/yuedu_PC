/**
 * `#630` **目录并发自适应：先把边界测出来**。
 *
 * 要回答两件事：
 *  ① worker 路由：并发提高还有多少收益？（决定"高一档"取多少）
 *  ② L1 路由：并发提高到多少会重现 `#480-a` 的调度雪崩？（决定安全上限）
 *
 * 观测：
 *  · 总耗时 / 每章
 *  · **事件循环最大延迟**（10ms 定时器的实际间隔最大值）—— 这就是 stall 看门狗看到的量，
 *    是「主线程被同步求值占满」的直接证据，比 wall time 可信得多
 *  · `blockCounters()` 的 l1-eval 计数（验证路由分组是否真的按预期走）
 *  · RSS 增量（并发高会不会爆内存）
 *
 * 路由分组（PROBE_ROUTE）：
 *  · worker（默认）：原样
 *  · l1       ：jsLib 末尾追加一行 `var JavaImporter = ...`，触发 `libNeedsJavaBridge`
 *              ⇒ createHybridJsEvaluator 里 `if (libNeedsJavaBridge …) return l1(...)`
 *              ⇒ 整批目录求值走 L1 同步路径（正是 `#480-a` 当年雪崩的那条路）
 *
 * 用法：
 *   npx tsx tmp/probe-toc-conc-630.mts                 # 扫并发（worker 路由）
 *   PROBE_ROUTE=l1 npx tsx tmp/probe-toc-conc-630.mts  # 扫并发（L1 路由）
 *   PROBE_CONCS=4,8,16 npx tsx tmp/probe-toc-conc-630.mts
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';

import {
  blockCounters,
  resetBlocks,
  createMemoryKeyValueStore,
  createTraceSink,
  createVariableStore,
  createWorkerSandboxPool,
} from '../packages/core/src/index';
import type { EngineContext } from '../packages/core/src/contract/engine';

import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';

const SRC_PATH = 'data/sources/book-482/https___api-bc.wtzw.com_____API.json';
const BOOK_ID = 1784832;

const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex');
const KEY = 'd3dGiJc651gSQ8w1';
const sign = (o: Record<string, unknown>) =>
  md5(Object.keys(o).sort().reduce((p, n) => p + n + '=' + String(o[n]), '') + KEY);

const H: Record<string, unknown> = {
  'app-version': '80400',
  platform: 'android',
  reg: '0',
  AUTHORIZATION: '',
  'application-id': 'com.****.reader',
  'net-env': '1',
  channel: 'unknown',
  'qm-params': '',
};
H['sign'] = sign(H);
const P: Record<string, unknown> = { id: BOOK_ID, imei_ip: '2937357107', teeny_mode: 0 };
P['sign'] = sign(P);
const qs = Object.entries(P)
  .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
  .join('&');
const BOOK_URL = `https://api-bc.wtzw.com/api/v5/book/detail?${qs},{"headers":${JSON.stringify(H)}}`;

const CONCS = (process.env['PROBE_CONCS'] ?? '0,4,16,32')
  .split(',')
  .map((x) => Number(x.trim()))
  .filter((x) => x >= 0);
const ROUTE = process.env['PROBE_ROUTE'] ?? 'worker';

/** 事件循环延迟监测：这就是 stall 看门狗看到的量 */
function startLagProbe(): () => number {
  let maxLag = 0;
  let last = performance.now();
  const t = setInterval(() => {
    const now = performance.now();
    const lag = now - last;
    if (lag > maxLag) maxLag = lag;
    last = now;
  }, 10);
  t.unref?.();
  return () => {
    clearInterval(t);
    return maxLag;
  };
}

async function buildRule() {
  const raw = JSON.parse(fs.readFileSync(SRC_PATH, 'utf8')) as Record<string, unknown>;
  if (ROUTE === 'l1') {
    // 触发 libNeedsJavaBridge ⇒ 整批走 L1（见 java-bridge.needsJavaBridgeL1）
    raw['jsLib'] = `${String(raw['jsLib'] ?? '')}\nvar JavaImporter = JavaImporter || null;`;
  }
  const compiled = compileBookSource(raw as never);
  if (!compiled.ok || !compiled.rule) throw new Error('compile 失败: ' + JSON.stringify(compiled.issues));
  return compiled.rule;
}

const http = {
  async request(url: string, opts?: { method?: string; headers?: Record<string, string>; body?: string }) {
    const init: RequestInit = { method: opts?.method ?? 'GET', headers: { ...H, ...(opts?.headers ?? {}) } as never };
    if (opts?.body) init.body = opts.body;
    const r = await fetch(url, init);
    const body = await r.text();
    const hdrs: Record<string, string> = {};
    r.headers.forEach((v, k) => (hdrs[k] = v));
    return { status: r.status, headers: hdrs, body, url: r.url || url };
  },
};

async function runOnce(conc: number): Promise<{
  ms: number;
  chapters: number;
  per: number;
  maxLag: number;
  l1: number;
  l1Ms: number;
  rssDelta: number;
}> {
  // conc=0 ⇒ **不设** `YUEDU_TOC_CONC`，走 `#630` 的自适应（引擎自己探测路由后选档）
  if (conc > 0) process.env['YUEDU_TOC_CONC'] = String(conc);
  else delete process.env['YUEDU_TOC_CONC'];
  const rule = await buildRule();
  const sandbox = createWorkerSandboxPool({ size: 4, defaultTimeoutMs: 20_000 });
  const ctx: EngineContext = {
    reqId: `conc-${conc}`,
    sourceId: 'wtzw',
    signal: new AbortController().signal,
    http: http as never,
    sandbox,
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: createMemoryKeyValueStore(),
  };

  // ⚠️ blockCounters 是**进程级累计**，不 reset 就会把上一档的计数加进来（假对比）
  resetBlocks();
  const stop = startLagProbe();
  const rss0 = process.memoryUsage().rss;
  const t0 = performance.now();
  const det = (await new LegadoEngine().detail(
    rule,
    { action: 'detail', id: JSON.stringify({ bookUrl: BOOK_URL }) },
    ctx,
  )) as unknown as { chapters?: unknown[] };
  const ms = performance.now() - t0;
  const maxLag = stop();
  const rssDelta = Math.round((process.memoryUsage().rss - rss0) / 1024 / 1024);
  const chapters = (det as { chapters?: unknown[] }).chapters?.length ?? 0;
  const counters = blockCounters().find((c) => c.kind === 'l1-eval');
  await sandbox.dispose?.();
  return {
    ms,
    chapters,
    per: chapters ? ms / chapters : 0,
    maxLag,
    l1: counters?.n ?? 0,
    l1Ms: counters?.totalMs ?? 0,
    rssDelta,
  };
}

console.log(`=== #630 并发扫描 | 路由=${ROUTE} | pool size=4 | 章数≈1612 ===`);
console.log('conc  总耗时    每章     事件循环最大延迟   l1-eval(累计n/ms)   ΔRSS');
for (const c of CONCS) {
  const r = await runOnce(c);
  console.log(
    `${(c === 0 ? 'auto' : String(c)).padStart(4)}  ${r.ms.toFixed(0).padStart(6)}ms  ${r.per.toFixed(2)}ms  ` +
      `${r.maxLag.toFixed(0).padStart(10)}ms  ${String(r.l1).padStart(8)}/${String(r.l1Ms).padStart(6)}ms  ` +
      `${String(r.rssDelta).padStart(5)}MB  章数=${r.chapters}`,
  );
}
process.exit(0);
