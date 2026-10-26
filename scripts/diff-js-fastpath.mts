/**
 * `#633` **语料对拍**：把所有「短、纯表达式」的 `@js:` 规则，用**快路**与 **worker** 各算一遍，逐条比字符串。
 *
 * 目的：快路是「在宿主用模板缓存执行」，必须证明它和真链路（worker）**结果完全一致**，
 * 否则不能翻默认。不一致的会打印出来并 exit 1。
 *
 * 用法：`npx tsx scripts/diff-js-fastpath.mts`
 *      `SRC_DIR=data/sources/book-482 npx tsx scripts/diff-js-fastpath.mts`
 */
import fs from 'node:fs';
import path from 'node:path';

import { createWorkerSandboxPool } from '../packages/core/src/index';
import { createFastExprRunner } from '../packages/core/src/selector/fast-expr';
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createJsEvaluator } from '../packages/core/src/selector/js';

const DIR = process.env['SRC_DIR'] ?? 'data/sources/book-482';

/** 从任意 JSON 里收集所有 `@js:` / `<js>` 代码片段 */
function collectJs(v: unknown, out: Set<string>): void {
  if (typeof v === 'string') {
    const s = v.trim();
    if (s.startsWith('@js:')) out.add(s.slice(4));
    for (const m of s.matchAll(/<js>([\s\S]*?)<\/js>/g)) out.add(m[1] as string);
    return;
  }
  if (Array.isArray(v)) {
    for (const x of v) collectJs(x, out);
    return;
  }
  if (v && typeof v === 'object') {
    for (const x of Object.values(v as Record<string, unknown>)) collectJs(x, out);
  }
}

const codes = new Set<string>();
let files = 0;
for (const f of fs.readdirSync(DIR)) {
  if (!f.endsWith('.json')) continue;
  files += 1;
  try {
    collectJs(JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')), codes);
  } catch {
    /* 坏 JSON 跳过 */
  }
}
console.log(`扫描 ${files} 个源文件，收集 @js 片段 ${codes.size} 条`);

const fast = createFastExprRunner();
const javaHost = (createJsEvaluator({}) as unknown as { __yueduFastExpr?: unknown }).__yueduFastExpr
  ? undefined
  : undefined;
void javaHost;

/**
 * 快路需要宿主 `java` 桩。`createJsEvaluator` 内部持有它 —— 这里通过
 * `__yueduFastExpr` 直接调用（同一份桩），不另造。
 */
const l1 = createJsEvaluator({});
const fastViaL1 = (l1 as unknown as { __yueduFastExpr?: (c: string) => { ok: boolean; value?: unknown } })
  .__yueduFastExpr;
if (!fastViaL1) {
  console.error('拿不到 __yueduFastExpr（fast-expr 未挂上）');
  process.exit(1);
}

const pool = createWorkerSandboxPool({ size: 4, defaultTimeoutMs: 15_000 });
/**
 * ★ 基准必须是**混合求值器**（真链路的路由入口），不是裸 `pool.eval`：
 * 裸 eval 不会取「脚本完成值」，恒返回 undefined（实测），拿它对拍会全是假差异。
 * 用 `YUEDU_JS_FASTPATH=0` 关掉快路 ⇒ 这就是本轮改动之前的真实行为。
 */
process.env['YUEDU_JS_FASTPATH'] = '0';
const baseline = createHybridJsEvaluator({ pool } as never) as unknown as (
  c: string,
  b: Record<string, unknown>,
) => unknown;

let eligible = 0;
let skipped = 0;
let mismatched = 0;
let errored = 0;
const samples: string[] = [];

for (const code of codes) {
  const r = fastViaL1(code);
  if (!r.ok) {
    skipped += 1;
    continue;
  }
  eligible += 1;
  let w: unknown;
  try {
    w = await baseline(code, {});
  } catch (e) {
    errored += 1;
    if (samples.length < 8) samples.push(`[worker 抛错] ${code.slice(0, 90)} :: ${String(e).slice(0, 120)}`);
    continue;
  }
  const a = typeof r.value === 'object' ? JSON.stringify(r.value) : String(r.value);
  const b = typeof w === 'object' ? JSON.stringify(w) : String(w);
  if (a !== b) {
    mismatched += 1;
    if (samples.length < 8) {
      samples.push(`[不一致]\n  code : ${code.replace(/\s+/g, ' ').slice(0, 160)}\n  fast : ${a.slice(0, 120)}\n  worker: ${b.slice(0, 120)}`);
    }
  }
}

await pool.dispose?.();
console.log(`\n快路命中 ${eligible} 条 · 跳过（不满足白名单）${skipped} 条`);
console.log(`不一致 ${mismatched} 条 · worker 抛错 ${errored} 条`);
for (const s of samples) console.log('\n' + s);
if (mismatched || errored) {
  console.log('\n❌ 有差异 ⇒ 不得翻默认');
  process.exitCode = 1;
} else {
  console.log('\n✅ 一致');
}
