/**
 * 七猫目录解析性能探针（真网络 + 真 worker 池）
 *
 * 目的：把「详情页目录 15~20s」拆成可归因的段：
 *   ① 抓 bookUrl（v5 detail）
 *   ② 抓 tocUrl（chapter-list，1612 章 / 232KB）
 *   ③ 逐章求值（1612 章 × chapterName/chapterUrl(JS)/updateTime）
 *   ④ 组装返回
 *
 * 用法：npx tsx tmp/probe-toc-perf-engine.mts [并发数]
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';

import {
  blockCounters,
  createMemoryKeyValueStore,
  createTraceSink,
  createVariableStore,
  createWorkerSandboxPool,
} from '../packages/core/src/index';
import type { EngineContext, HttpRequestOptions, HttpResponse } from '../packages/core/src/contract/engine';

import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';

const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex');
const KEY = 'd3dGiJc651gSQ8w1';
const signOf = (o: Record<string, unknown>) =>
  md5(Object.keys(o).sort().reduce((p, n) => p + n + '=' + String(o[n]), '') + KEY);

const BASE_HEADERS: Record<string, string> = {
  'app-version': '80400',
  platform: 'android',
  reg: '0',
  AUTHORIZATION: '',
  'application-id': 'com.****.reader',
  'net-env': '1',
  channel: 'unknown',
  'qm-params': '',
};
BASE_HEADERS['sign'] = signOf(BASE_HEADERS);

function qmBookUrl(id: number): string {
  const params: Record<string, unknown> = { id, imei_ip: '2937357107', teeny_mode: 0 };
  params['sign'] = signOf(params);
  const qs = Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
  return `https://api-bc.wtzw.com/api/v5/book/detail?${qs}`;
}

const netLog: Array<{ url: string; ms: number; bytes: number; status: number }> = [];
const http = {
  async request(url: string, opts?: HttpRequestOptions): Promise<HttpResponse> {
    const t0 = performance.now();
    const headers: Record<string, string> = { ...BASE_HEADERS, ...((opts?.headers ?? {}) as Record<string, string>) };
    const init: RequestInit = { method: opts?.method ?? 'GET', headers };
    if (opts?.body) init.body = opts.body as string;
    const r = await fetch(url, init);
    const body = await r.text();
    const ms = performance.now() - t0;
    const hdrs: Record<string, string> = {};
    r.headers.forEach((v, k) => (hdrs[k] = v));
    netLog.push({ url, ms, bytes: body.length, status: r.status });
    return { status: r.status, headers: hdrs, body, url: r.url || url };
  },
};

const src = JSON.parse(
  fs.readFileSync('data/sources/book-482/https___api-bc.wtzw.com_____API.json', 'utf8'),
) as Record<string, unknown>;

const compiled = compileBookSource(src as never);
if (!compiled.ok || !compiled.rule) {
  console.error('compile 失败', JSON.stringify(compiled.issues));
  process.exit(1);
}
const rule = compiled.rule;
/**
 * `PROBE_NOLIB=1`：**清空 jsLib**（56,735 B）。
 *
 * 目的：判定「每次求值重建 lib 作用域」占多少。lib 固定不变，而 `#624` 的
 * `realm.reset()` 每次求值后把 realm 全局复位 ⇒ 复用的 libScope 会失效 ⇒ 只能每次重跑。
 * 若清空 lib 后单章成本显著下降，则这笔钱就是剩余缺口的主项。
 */
if (process.env['PROBE_NOLIB'] === '1') {
  (rule as Record<string, unknown>)['jsLib'] = '';
  console.log('(探针：PROBE_NOLIB=1 已清空 jsLib)');
}
/**
 * 对照组：把某些章节字段换成静态值，量「每章固定宿主开销」与「JS 求值开销」各占多少。
 *
 * ⚠️ **必须带 `@js:` 前缀**（`#628` 收尾时踩到）：`compileBookSource` 产出的
 * `ruleToc.chapterUrl` 是**保留 `@js:` 的原文**（实测 `"@js:\nvar cid=…"`）。
 * 早期版本改写时不带前缀 ⇒ 规则退化成「字面量字符串字段」⇒ **一次 JS 都没求值**，
 * 于是所有对照档都报 ~0.45ms/章，把「有 JS」与「没 JS」混为一谈，
 * 得出过「`java.base64Encode` 占 3.8ms/章」的错误归因。改档时必须显式加回前缀。
 *
 *   PROBE_MODE=nojs    chapterUrl 改**字面量**（真的不求值）—— 只量宿主固定开销
 *   PROBE_MODE=bare    只留 chapterName + chapterUrl(字面量)，去掉 updateTime/isVolume/isVip/isPay
 *   PROBE_MODE=jssimple 极简 JS（进 worker 的门槛成本，脚本本身≈0 活）
 */
const JS = '@js:';
if (process.env['PROBE_MODE']) {
  const mode = process.env['PROBE_MODE'];
  const rt = { ...(rule.ruleToc as Record<string, unknown>) };
  if (mode === 'nojs' || mode === 'bare') rt['chapterUrl'] = 'https://x.test/c';
  if (mode === 'jssimple') rt['chapterUrl'] = `${JS}'https://x.test/c'`;
  // 真实脚本但去掉 java 调用：分离「worker 往返」与「java 桩调用」
  if (mode === 'jsnojava') rt['chapterUrl'] = `${JS}var cid='{{$.id}}';var m='{{$.content_md5}}';'data:;base64,'+(cid+'/'+m)+',{"type":"qm"}';`;
  /**
   * 更细的两档（`#628` 收尾定位用）：
   *   jsb64     ：保留 java.base64Encode，但入参是常量 ⇒ 量「过一次 java 代理」的固定成本
   *   jsrealb64 ：与真实规则同形，cmd5 换常量 ⇒ 量「占位符替换 + 编码」但不含 md5 长度差异
   */
  if (mode === 'jsb64') rt['chapterUrl'] = `${JS}'data:;base64,'+java.base64Encode('x')+',{"type":"qm"}';`;
  if (mode === 'jsrealb64') rt['chapterUrl'] = `${JS}var cid='{{$.id}}';'data:;base64,'+java.base64Encode(cid)+',{"type":"qm"}';`;
  if (mode === 'bare') {
    delete rt['updateTime'];
    delete rt['isVolume'];
    delete rt['isVip'];
    delete rt['isPay'];
  }
  (rule as Record<string, unknown>)['ruleToc'] = rt;
  console.log(`(探针：PROBE_MODE=${mode})`);
}
if (process.env['PROBE_TOC_SLICE']) {
  const n = Number(process.env['PROBE_TOC_SLICE']) || 2;
  const rt = { ...(rule.ruleToc as Record<string, unknown>) };
  rt['chapterList'] = `data.chapter_lists[0:${n}]`;
  (rule as Record<string, unknown>)['ruleToc'] = rt;
  console.log(`(探针：目录切片 0:${n} 便于看路由日志)`);
}

const POOL = Math.max(1, Number(process.env['PROBE_POOL'] ?? 4) || 4);
const rawPool = createWorkerSandboxPool({ size: POOL, defaultTimeoutMs: 10_000 });
/**
 * 包一层计时：**分别量宿主侧准备工作与 pool.eval 往返**（不动产品代码）。
 *  · evalMs：await pool.eval 的挂钟（含排队 + worker 执行 + 回传）
 *  · preMs ：调用 pool.eval 之前宿主已经花掉的时间无法在此处单独剥离，
 *           故用「两次 eval 起点之间」作为宿主侧的代理指标。
 */
const EVAL_STATS: number[] = [];
/** 各 binding 的粗略规模（只探两层，避免测量本身扰动结果） */
const BIND_SIZE: Record<string, [number, number]> = {};
let sizeSample = 0;
const gauge = (v: unknown): number => {
  if (v == null) return 0;
  if (typeof v === 'string') return v.length;
  if (typeof v !== 'object') return 1;
  if (Array.isArray(v)) return v.length;
  return Object.keys(v as Record<string, unknown>).length;
};
const sandbox = {
  ...rawPool,
  __yueduWorkerPool: rawPool.__yueduWorkerPool,
  async eval(req: Parameters<typeof rawPool.eval>[0]) {
    if (sizeSample < 3) {
      sizeSample += 1;
      for (const [k, v] of Object.entries((req as { bindings?: Record<string, unknown> }).bindings ?? {})) {
        BIND_SIZE[k] = [gauge(v), 1];
      }
    }
    const t = performance.now();
    try {
      return await rawPool.eval(req);
    } finally {
      EVAL_STATS.push(performance.now() - t);
    }
  },
} as unknown as typeof rawPool;
console.log(`(探针：pool size=${POOL})`);
const ctx: EngineContext = {
  reqId: 'probe-toc-perf',
  sourceId: 'wtzw',
  signal: new AbortController().signal,
  http: http as never,
  sandbox,
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
};

const conc = process.argv[2] ?? '(默认 4)';
console.log(`=== 七猫目录解析性能探针 | YUEDU_TOC_CONC=${process.env['YUEDU_TOC_CONC'] ?? conc} ===`);

const tAll0 = performance.now();
const det = (await new LegadoEngine().detail(
  rule,
  { action: 'detail', id: JSON.stringify({ bookUrl: qmBookUrl(1784832) }) },
  ctx,
)) as unknown as { chapters?: unknown[]; name?: string; tocError?: string };
const tAll = performance.now() - tAll0;

const chapters = det.chapters ?? [];
console.log(`总耗时 ${tAll.toFixed(0)}ms | 章数 ${chapters.length} | 书名 ${String(det.name ?? '')}`);
if (det.tocError) console.log('tocError:', det.tocError);
console.log('--- 网络 ---');
let netSum = 0;
for (const n of netLog) {
  netSum += n.ms;
  console.log(`  ${n.status} ${n.bytes}B ${n.ms.toFixed(0)}ms ${n.url.slice(0, 110)}`);
}
console.log(`  网络合计 ${netSum.toFixed(0)}ms`);

const per = chapters.length ? (tAll - netSum) / chapters.length : 0;
console.log(`--- 求值+组装：${(tAll - netSum).toFixed(0)}ms（${per.toFixed(2)}ms/章） ---`);
if (chapters[0]) console.log('首章:', JSON.stringify(chapters[0]).slice(0, 300));

console.log('--- blockCounters ---');
for (const c of blockCounters()) {
  console.log(`  ${c.kind}: n=${c.n} total=${c.totalMs}ms max=${c.maxMs}ms avg=${(c.totalMs / c.n).toFixed(2)}ms`);
}
const g = globalThis as unknown as { __hybStat?: { n: number; ms: number } };
if (g.__hybStat) {
  const s = g.__hybStat;
  console.log(`--- hybrid worker 往返：n=${s.n} 累计=${s.ms.toFixed(0)}ms 平均=${(s.ms / s.n).toFixed(2)}ms ---`);
}

if (EVAL_STATS.length) {
  const s = [...EVAL_STATS].sort((a, b) => a - b);
  const sum = EVAL_STATS.reduce((a, b) => a + b, 0);
  const p = (q: number) => s[Math.min(s.length - 1, Math.floor(s.length * q))]!;
  console.log(
    `--- pool.eval 往返：n=${EVAL_STATS.length} 累计=${sum.toFixed(0)}ms ` +
      `平均=${(sum / EVAL_STATS.length).toFixed(2)}ms p50=${p(0.5).toFixed(2)} p95=${p(0.95).toFixed(2)} max=${s[s.length - 1]!.toFixed(2)}ms`,
  );
}
if (Object.keys(BIND_SIZE).length) {
  console.log('--- 单次 eval 的 bindings 规模（取第 1 次采样，数值=元素/键/长度数）---');
  const rows = Object.entries(BIND_SIZE).sort((a, b) => b[1][0] - a[1][0]);
  for (const [k, [n]] of rows) console.log(`  ${k}: ${n}`);
}
await rawPool.dispose?.();
process.exit(0);
