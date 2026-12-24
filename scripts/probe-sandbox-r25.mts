#!/usr/bin/env node
/**
 * R25 sandbox 只读探针（`docs/ref/sandbox-audit-2026-12-18.md` 的可复算证据）。
 *
 * 口径：
 *  · **只读**：只调用 `packages/core/src/sandbox/*` 的现有导出，不改任何 `packages/` 源码；
 *  · **不联网**：10 个 fixture 全部自造（算术 / JSON / 正则 / 哈希 / base64 / 循环）；
 *  · **可安全中断**：死循环与内存炸弹各自跑在**子进程**里，父进程硬超时后 `SIGKILL`，
 *    CI 不会被拖死；
 *  · `--json` 输出与 markdown 表同源（同一份 results 对象），可直接复算。
 *
 * 用法：
 *   node --import tsx scripts/probe-sandbox-r25.mts
 *   node --import tsx scripts/probe-sandbox-r25.mts --json
 *   # 子进程内部入口（父进程使用，不要手调）
 *   node --import tsx scripts/probe-sandbox-r25.mts --child=loop
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool.ts';
import { createHybridJsEvaluator, createJsEvaluator } from '../packages/core/src/selector/js.ts';
import { createVariableStore } from '../packages/core/src/store.ts';
import { javaMemberDiagLog } from '../packages/core/src/selector/java-member-diag.ts';

const SELF = fileURLToPath(import.meta.url);

/** R29：注入表唯一真源 = `__yueduWebGlobals()` 源码（不手抄，表改了探针自动跟）。 */
function injectedNames(): string[] {
  const src = readFileSync(new URL('../packages/core/src/sandbox/worker-pool.ts', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('function __yueduWebGlobals()'), src.indexOf('function __yueduLibScopeFor'));
  return [...body.matchAll(/^\s+([A-Za-z_$][\w$]*): /gm)].map((m) => m[1] as string);
}

/** 10 条自造 fixture：覆盖纯计算/字符串/JSON/正则/摘要/编码/时间，均不发网络请求。 */
const FIXTURES: Array<[string, string]> = [
  ['arith', '1+2*3'],
  ['json', 'var o=JSON.parse(\'{"a":[1,2,3]}\'); o.a[1]'],
  ['regex', '"a1b2".replace(/\\d/g, "#")'],
  ['md5', 'java.md5Encode("abc")'],
  ['base64', 'java.base64Encode("hello")'],
  ['uri', 'java.encodeURI("中文 a")'],
  ['loop-sum', 'var s=0; for (var i=0;i<10000;i++) s+=i; s'],
  ['str-build', 'var s=""; for (var i=0;i<1000;i++) s+=String(i%10); s.length'],
  ['time', 'java.timeFormat(1700000000000)'],
  ['sort', 'var a=[5,3,1,4,2]; a.sort(function(x,y){return x-y}); a.join(",")'],
];

type Json = Record<string, unknown>;

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)] as number;
}

async function caseNormal(): Promise<Json> {
  const pool = createWorkerSandboxPool({ size: 4, defaultTimeoutMs: 5000 });
  // 预热 1 次：把 worker 线程启动 / WORKER_SRC 编译成本排除在 P50/P95 之外（单独报）。
  const warm0 = Date.now();
  await pool.eval({ code: '1', vm: true });
  const warmupMs = Date.now() - warm0;
  const rows: Array<{ name: string; ms: number; value: string }> = [];
  for (const [name, code] of FIXTURES) {
    const t0 = Date.now();
    const v = await pool.eval({ code, vm: true });
    rows.push({ name, ms: Date.now() - t0, value: JSON.stringify(v) });
  }
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  const total = times.reduce((a, b) => a + b, 0);
  /**
   * 隔离面（R29 校准）：**在 vm realm 内**求值并与注入表交叉核对。`pool.eval({vm:true})` 本就走
   * `runInContext` ⇒ R25 那两格一直是 realm 值；`console` 由 Node 注入每个 vm context（空 context
   * 基线实测 `object`）、不在表内 ⇒ 判据取「注入表 ∪ vm 基线」，表外且基线没有才 `exit 1`。
   */
  const NAMES = ['console', 'process', 'require', 'Buffer', 'fetch'];
  const tj = (ns: string[]) => `[${ns.map((n) => `typeof ${n}`).join(',')}].join(',')`;
  const realm = String(await pool.eval({ code: tj(NAMES), vm: true })).split(',');
  const base = String(runInContext(tj(NAMES), createContext({}))).split(',');
  const table = injectedNames();
  const diff = NAMES.filter((n, i) => (realm[i] !== 'undefined') !== (table.includes(n) || base[i] !== 'undefined'))
    .map((n) => `${n}: realm=${realm[NAMES.indexOf(n)]} vm基线=${base[NAMES.indexOf(n)]} 表=${table.includes(n) ? '有' : '无'}`);
  return {
    case: 'normal',
    poolSize: 4,
    fixtures: rows,
    warmupMs,
    workerTasks: rows.length,
    l1Tasks: 0,
    p50Ms: pct(times, 50),
    p95Ms: pct(times, 95),
    avgMs: Math.round((total / times.length) * 100) / 100,
    maxMs: times[times.length - 1] ?? 0,
    /** 注入表 N 项 + realm 实测五项 + 差异（空数组 = 一致） */
    surface: { table, realm, base, diff, nonVm: String(await pool.eval({ code: tj(NAMES), vm: false })).split(',') },
  };
}

async function caseLoop(): Promise<Json> {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 800 });
  let ticks = 0;
  const heartbeat = setInterval(() => { ticks += 1; }, 10);
  heartbeat.unref?.();
  const t0 = Date.now();
  let cut = false;
  let code = '';
  let message = '';
  try {
    await pool.eval({ code: 'while(true){}', vm: true, timeoutMs: 800 });
  } catch (e) {
    cut = true;
    code = String((e as { code?: string }).code ?? '');
    message = String((e as Error).message ?? e);
  }
  const cutMs = Date.now() - t0;
  clearInterval(heartbeat);
  const alive0 = Date.now();
  const after = await pool.eval({ code: '6*7', vm: true, timeoutMs: 1000 });
  const afterMs = Date.now() - alive0;
  return {
    case: 'loop',
    budgetMs: 800,
    cut,
    cutMs,
    errorCode: code,
    message,
    heartbeatTicks: ticks,
    mainResponsive: after === 42,
    afterEvalMs: afterMs,
  };
}

async function caseBomb(): Promise<Json> {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 5000, memoryLimitMb: 48 });
  const rss0 = process.memoryUsage().rss;
  const t0 = Date.now();
  const bomb = pool
    .eval({
      code: 'var a=[]; for (var i=0;i<1e6;i++){ a.push(new Array(10000).fill(i)); } a.length',
      vm: true,
      timeoutMs: 5000,
    })
    .then((v) => ({ kind: 'resolved', value: JSON.stringify(v) }))
    .catch((e) => ({ kind: 'rejected', value: String((e as Error).message ?? e) }));
  const bombOut = await Promise.race([
    bomb,
    new Promise<{ kind: string; value: string }>((r) => setTimeout(() => r({ kind: 'guard', value: 'no-settle-8s' }), 8000)),
  ]);
  const bombMs = Date.now() - t0;
  // 崩溃后池是否还能接活：给 3s，超时即视为「任务静默丢失 / 槽位泄漏」。
  const t1 = Date.now();
  const after = await Promise.race([
    pool
      .eval({ code: '7*6', vm: true, timeoutMs: 1000 })
      .then((v) => ({ kind: 'resolved', value: JSON.stringify(v) }))
      .catch((e) => ({ kind: 'rejected', value: String((e as Error).message ?? e) })),
    new Promise<{ kind: string; value: string }>((r) => setTimeout(() => r({ kind: 'guard', value: 'no-settle-3s' }), 3000)),
  ]);
  return {
    case: 'bomb',
    memoryLimitMb: 48,
    bomb: bombOut,
    bombMs,
    after: after.kind === 'resolved' ? after : { kind: after.kind, value: after.value },
    afterMs: Date.now() - t1,
    poolRecovered: after.kind === 'resolved' && after.value === '42',
    rssDeltaMb: Math.round(((process.memoryUsage().rss - rss0) / 1048576) * 10) / 10,
  };
}

function captureWarn<T>(fn: () => Promise<T>): Promise<{ out: T; warns: string[] }> {
  const warns: string[] = [];
  const orig = console.warn;
  console.warn = (...a: unknown[]) => { warns.push(a.map((x) => String(x)).join(' ')); };
  return fn().finally(() => { console.warn = orig; }).then((out) => ({ out, warns }));
}

async function caseC5(): Promise<Json> {
  const sourceLabel = '探针源(https___probe.local)';
  const fields = { bookSourceName: '探针源', bookSourceUrl: 'https://probe.local' };
  // —— L1 参照：同一源标签，5 次调用 ——
  javaMemberDiagLog.reset();
  const l1 = createJsEvaluator({ variables: createVariableStore(), sourceLabel });
  const l1run = await captureWarn(async () => {
    const got: unknown[] = [];
    for (let i = 0; i < 5; i += 1) got.push(l1(`java.utf8ToGbk('中文')`, {}));
    return got;
  });
  const l1diag = l1run.warns.filter((w) => w.includes('[java-member]'));
  // —— worker 路径：pool + hybrid（source 字段快照是 worker 侧唯一的源身份来源）——
  javaMemberDiagLog.reset();
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 5000 });
  const ev = createHybridJsEvaluator({ variables: createVariableStore(), pool, sourceLabel });
  const wrun = await captureWarn(async () => {
    const got: unknown[] = [];
    for (let i = 0; i < 5; i += 1) got.push(await Promise.resolve(ev(`java.utf8ToGbk('中文')`, { __yueduSourceFields: fields })));
    await new Promise((r) => setTimeout(r, 80)); // 等 fire-and-forget 的 diag RPC 落日志
    return got;
  });
  const wdiag = wrun.warns.filter((w) => w.includes('[java-member]'));
  const stats = (ev as unknown as Record<string, unknown>)['__yueduRouteStats'] as Json;
  return {
    case: 'c5',
    returns: wrun.out,
    allEmpty: (wrun.out as unknown[]).every((v) => v === ''),
    workerDiagCount: wdiag.length,
    workerDiagLines: wdiag,
    workerRoute: stats,
    l1Reference: { returns: l1run.out, diagCount: l1diag.length, diagLines: l1diag },
  };
}

const CHILD_CASES: Record<string, () => Promise<Json>> = {
  normal: caseNormal,
  loop: caseLoop,
  bomb: caseBomb,
  c5: caseC5,
};

/**
 * 每个用例的父进程硬超时（ms）：子进程再慢也被 SIGKILL，CI 不卡死。
 *
 * R30：`bomb` / `c5` 从 30s 放宽到 60s —— 这两例都要**建 worker + 等崩溃恢复**，
 * 与 `pnpm -r typecheck`（vue-tsc 满载 5 核）并跑时实测 2/2 假红（R29 记录），
 * 串行时只要 6–8s。放宽只吃掉「假红」的余量，**不改判据**：超时仍 exit 1，
 * 隔离面 diff 仍整跑 exit 1（见 main 末尾）。
 */
const HARD_TIMEOUT: Record<string, number> = { normal: 60_000, loop: 20_000, bomb: 60_000, c5: 60_000 };

function runChild(name: string): Promise<Json> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(process.execPath, ['--import', 'tsx', SELF, `--child=${name}`], {
      // Windows：`new URL('..').pathname` 会带前导 `/`（`/F:/yuedu_PC/`），spawn 的 cwd 非法 ⇒ ENOENT。
      // 必须走 fileURLToPath 才能跨平台（R25 合并时实测）。
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, YUEDU_JS_VM: process.env['YUEDU_JS_VM'] ?? '1' },
    });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => { stdout += String(d); });
    p.stderr.on('data', (d) => { stderr += String(d); });
    const hard = HARD_TIMEOUT[name] ?? 30_000;
    const timer = setTimeout(() => { p.kill('SIGKILL'); }, hard);
    p.on('close', (code, signal) => {
      clearTimeout(timer);
      const line = stdout.split('\n').filter((l) => l.startsWith('__PROBE_JSON__')).pop();
      let result: Json;
      if (line) {
        try { result = JSON.parse(line.slice('__PROBE_JSON__'.length)) as Json; }
        catch (e) { result = { case: name, error: `JSON 解析失败：${String(e)}` }; }
      } else {
        result = { case: name, error: `子进程无结果（code=${code} signal=${signal}）`, stderr: stderr.slice(-2000) };
      }
      resolve({ ...result, childMs: Date.now() - t0, childExit: code, childSignal: signal });
    });
  });
}

/**
 * 子用例失败（硬超时 / 没吐 JSON / 崩溃）时**重试 1 次**（R30）。
 *
 * 为什么：这些用例的耗时由「建 worker + 满载机器」决定，一次 SIGKILL 不代表沙箱坏了；
 * R29 的修正让失败能报出原因，但满载时仍会把 CI 打红。重试用**第二次**的结果，
 * 并保留第一次的错因（`firstError`）便于复盘；两次都失败 ⇒ 原样返回 error ⇒ main 里 exit 1。
 */
async function runChildWithRetry(name: string): Promise<Json> {
  const first = await runChild(name);
  if (!first['error']) return first;
  console.error(`[probe] 子用例 ${name} 首次失败（${String(first['error'])}），重试 1 次`);
  const second = await runChild(name);
  return { ...second, retried: true, firstError: first['error'] };
}

function mdTable(results: Json[]): string {
  const lines: string[] = [];
  // 只取**跑成功**的用例：子进程失败时它只有 `{case, error}`，早先直接取字段会 TypeError
  // 崩在 mdTable 里，把真正的错因（子进程 stderr）吞掉（R29 合并实测：bomb 失败时报
  // "Cannot read properties of undefined (reading 'kind')"，看不出是哪个用例、为什么挂）。
  const pick = (name: string): Json | undefined => results.find((r) => r['case'] === name && !r['error']);
  const normal = pick('normal');
  const loop = pick('loop');
  const bomb = pick('bomb');
  const c5 = pick('c5');
  lines.push('| 组 | 指标 | 值 |');
  lines.push('|---|---|---|');
  for (const r of results.filter((x) => x['error'])) {
    lines.push(`| ${String(r['case'])} | 子进程无结果 | ${String(r['error']).slice(0, 300)} |`);
  }
  if (normal) {
    lines.push(`| 正常任务 | fixtures / worker 任务 / L1 任务 | ${(normal['fixtures'] as unknown[]).length} / ${normal['workerTasks']} / ${normal['l1Tasks']} |`);
    lines.push(`| 正常任务 | 预热（首建 worker） | ${normal['warmupMs']} ms |`);
    lines.push(`| 正常任务 | P50 / P95 / max | ${normal['p50Ms']} / ${normal['p95Ms']} / ${normal['maxMs']} ms |`);
    const sf = normal['surface'] as Json;
    lines.push(`| 隔离面 | vm realm 实测 console/process/require/Buffer/fetch | ${(sf['realm'] as string[]).join('/')} |`);
    lines.push(`| 隔离面 | 注入表 ${(sf['table'] as string[]).length} 项（差异 ${(sf['diff'] as string[]).length} 处） | ${(sf['table'] as string[]).join(',')} |`);
    lines.push(`| 隔离面 | 非 vm（YUEDU_JS_VM=0） | ${(sf['nonVm'] as string[]).join('/')} |`);
    for (const f of normal['fixtures'] as Array<Json>) lines.push(`| 正常任务 | ${f['name']} | ${f['ms']} ms → ${f['value']} |`);
  }
  if (loop) {
    lines.push(`| 死循环 | 是否被切断 | ${loop['cut']}（${loop['errorCode'] || '无错误码'}） |`);
    lines.push(`| 死循环 | 切断耗时 / 预算 | ${loop['cutMs']} ms / ${loop['budgetMs']} ms |`);
    lines.push(`| 死循环 | 主线程心跳 / 后续可响应 | ${loop['heartbeatTicks']} ticks / ${loop['mainResponsive']}（${loop['afterEvalMs']} ms） |`);
  }
  if (bomb) {
    const b = bomb['bomb'] as Json;
    const a = bomb['after'] as Json;
    lines.push(`| 内存炸弹 | worker 结果 / 耗时 | ${b['kind']}：${b['value']} / ${bomb['bombMs']} ms |`);
    lines.push(`| 内存炸弹 | 崩溃后再求值 | ${a['kind']}：${a['value']}（${bomb['afterMs']} ms） |`);
    lines.push(`| 内存炸弹 | 池是否恢复 / RSS Δ | ${bomb['poolRecovered']} / ${bomb['rssDeltaMb']} MB |`);
  }
  if (c5) {
    const l1 = c5['l1Reference'] as Json;
    lines.push(`| C-5 | worker 5 次返回值 | ${JSON.stringify(c5['returns'])}（全空串=${c5['allEmpty']}） |`);
    lines.push(`| C-5 | worker diag 条数 | ${c5['workerDiagCount']} |`);
    lines.push(`| C-5 | L1 参照 diag 条数 | ${l1['diagCount']} |`);
  }
  return lines.join('\n');
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const childArg = argv.find((a) => a.startsWith('--child='));
  if (childArg) {
    const name = childArg.slice('--child='.length);
    const fn = CHILD_CASES[name];
    if (!fn) { console.log(`__PROBE_JSON__${JSON.stringify({ case: name, error: 'unknown case' })}`); process.exit(2); }
    const r = await fn();
    console.log(`__PROBE_JSON__${JSON.stringify(r)}`);
    process.exit(0);
  }
  const json = argv.includes('--json');
  const results: Json[] = [];
  for (const name of ['normal', 'loop', 'bomb', 'c5']) results.push(await runChildWithRetry(name));
  const payload = {
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    env: { YUEDU_JS_VM: process.env['YUEDU_JS_VM'] ?? '1（默认）' },
    cases: results,
  };
  if (json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    const sf = (results.find((r) => r['case'] === 'normal')?.['surface'] ?? {}) as Json;
    console.log('# R25 sandbox 探针（只读 · 本地 · 不联网）\n');
    console.log(`- 生成时间：${payload.generatedAt}`);
    console.log(`- Node：${payload.node}（${payload.platform}）`);
    console.log(`- YUEDU_JS_VM：${payload.env.YUEDU_JS_VM}\n`);
    console.log(mdTable(results));
    console.log(`\n注入表 ${(sf['table'] as string[] | undefined)?.length ?? 0} 项（无 console）`);
    console.log(`realm 实测 console/process/require/Buffer/fetch = ${(sf['realm'] as string[] | undefined)?.join('/') ?? '?'}`);
  }
  /** R29：realm 与注入表不一致 ⇒ 真 bug，整跑 exit 1（不是文案问题）。 */
  const diffs = results.flatMap((r) => ((r['surface'] as Json | undefined)?.['diff'] as string[] | undefined) ?? []);
  if (diffs.length) { for (const d of diffs) console.error(`[probe] 隔离面差异：${d}`); process.exit(1); }
  /** 子用例失败（子进程崩 / 硬超时 / 没吐 JSON）同样是红：不能因为表还能打出来就当通过。 */
  const broken = results.filter((r) => r['error']);
  if (broken.length) {
    for (const b of broken) console.error(`[probe] 子用例失败：${String(b['case'])} → ${String(b['error'])}`);
    process.exit(1);
  }
}

void main();
