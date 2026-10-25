/**
 * `#611` step3 真源码验收（worker 路径）：482 源里 **32 个带内联 jsLib 的真实源**，
 * 逐个对拍 **worker（vm + chain）** 与 **L1（chain）** 两条路径的探针结果。
 *
 * 与 step2 的 L1 验收（tmp/probe-611-real-sources.mts）同判据、同离线口径；
 * 差别只在被验收对象：step2 验 L1 的 chainTo 化，本探针验 worker 侧的同一份语义
 * （外加 vm 真隔离没有切断 java.* 活路）。
 *
 * 离线、确定性：不发网络（探针代码只用 this.* / new Map / typeof java / typeof source）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';

const DIR = 'data/sources/book-482';

function libTextOf(o: Record<string, unknown>): string {
  let libs: unknown = o['jsLib'];
  if (typeof libs === 'string') {
    try {
      libs = JSON.parse(libs);
    } catch {
      /* 当纯文本 */
    }
  }
  const arr = Array.isArray(libs) ? libs : libs ? [libs] : [];
  const out: string[] = [];
  for (const l of arr) {
    const t = typeof l === 'string' ? l : (l as Record<string, unknown>)?.['js'] ?? (l as Record<string, unknown>)?.['value'] ?? '';
    if (typeof t === 'string' && t.length > 200 && !/^\s*https?:\/\//.test(t)) out.push(t);
  }
  return out.join('\n');
}

const CODE = [
  'var out = {};',
  'try { out.h = String(typeof this.getHeaderMap); } catch(e) { out.h = "ERR"; }',
  'try { out.j = String(typeof java); } catch(e) { out.j = "ERR"; }',
  'try { out.s = String(typeof source); } catch(e) { out.s = "ERR"; }',
  'try { out.nm = String(new Map([["a",1]]).get("a")); } catch(e) { out.nm = "ERR:" + e.message; }',
  'try { out.m = String(typeof Map); } catch(e) { out.m = "ERR"; }',
  'try { out.b = String(typeof globalThis); } catch(e) { out.b = "ERR"; }',
  // vm realm 全局没有 global（Node 全局别名）⇒ 用来判定本次求值是否真跑了 vm：
  // 'undefined' = worker+vm；'object' = 守卫回退 L1（宿主）或 YUEDU_JS_VM=0 的 worker 全局。
  'try { out.vm = String(typeof globalThis.global); } catch(e) { out.vm = "ERR"; }',
  'try { out.r = String(typeof require) + "/" + String(typeof process) + "/" + String(typeof Buffer); } catch(e) { out.r = "ERR"; }',
  'JSON.stringify(out);',
].join('\n');

type Eval = (code: string, bindings?: Record<string, unknown>) => unknown | Promise<unknown>;

type Out = {
  h: string; j: string; s: string; nm: string; m: string; b: string;
  vm: string; // 'undefined' = worker+vm 真跑；'object' = 守卫回退 L1（宿主）
  r: string;  // 隔离面：不同路由下设计值不同，见下方 VM_TRIPLE / L1_TRIPLE
};
const SEM_KEYS = ['h', 'j', 's', 'nm', 'm', 'b'] as const;
const VM_TRIPLE = 'undefined/undefined/undefined'; // worker+vm：require/process/Buffer 全不可见
const L1_TRIPLE = 'undefined/object/function';     // 守卫回退 L1（宿主 new Function）：Node 主线程形态，无 require（ESM）

function semOf(out: Out): string {
  return SEM_KEYS.map((k) => k + '=' + out[k]).join(',');
}

const files = readdirSync(DIR).filter((f) => f.endsWith('.json'));
let n = 0;
let same = 0;
let vmSafe = 0;
let guardL1 = 0;
const diffs: string[] = [];
const rLeaks: string[] = [];
const pool = createWorkerSandboxPool({ size: 1 });
for (const f of files) {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(readFileSync(path.join(DIR, f), 'utf8')) as Record<string, unknown>;
  } catch {
    continue;
  }
  const lib = libTextOf(o);
  if (!lib) continue;
  n += 1;
  const w: Eval = createHybridJsEvaluator({
    variables: createVariableStore(),
    pool,
    lib,
  }) as Eval;
  const l1: Eval = createHybridJsEvaluator({ variables: createVariableStore(), lib }) as Eval; // 无 pool ⇒ 纯 L1
  // 求值返回值本身就是 JSON 文本（CODE 末行 JSON.stringify(out)），**不可再外层 stringify**（曾踩：双层序列化后 JSON.parse 得到字符串，ow.r 恒 undefined）
  let rw: unknown;
  let rl: unknown;
  try {
    rw = await Promise.resolve(w(CODE, {}));
  } catch (e) {
    rw = 'THROW:' + (e as Error).message.slice(0, 80);
  }
  try {
    rl = await Promise.resolve(l1(CODE, {}));
  } catch (e) {
    rl = 'THROW:' + (e as Error).message.slice(0, 80);
  }
  // ① 语义字段对拍（worker vm+chain vs L1 chain）
  try {
    const ow = JSON.parse(String(rw)) as Out;
    const ol = JSON.parse(String(rl)) as Out;
    if (semOf(ow) === semOf(ol)) same += 1;
    else diffs.push(`${f}\n  worker=${semOf(ow)}\n  l1   =${semOf(ol)}`);
    // ② 隔离面按路由分流断言（#624 + 路由守卫 #523/#536b/#108）：
    //   · vm='undefined'（真跑 worker+vm）⇒ r 必须是 vm 安全三元组；
    //   · vm='object'（守卫回退 L1）⇒ r 必须是 L1 形态，且**第一段恒 undefined**
    //     （require 不可见；这是宿主 ESM 主线程的既有形态，#612 审计记录在案）。
    if (ow.vm === 'undefined') {
      if (ow.r === VM_TRIPLE) vmSafe += 1;
      else rLeaks.push(`${f} [worker+vm] worker.r=${ow.r}`);
    } else {
      if (ow.r === L1_TRIPLE) guardL1 += 1;
      else rLeaks.push(`${f} [回退L1?] worker.r=${ow.r} vm=${ow.vm}`);
    }
  } catch {
    // 解析失败（THROW/非 JSON）按整体对拍处理
    if (String(rw) === String(rl)) same += 1;
    else diffs.push(`${f}\n  worker=${rw}\n  l1   =${rl}`);
  }
}
console.log(`带内联 jsLib 的真实源：${n}；语义字段一致（worker vm+chain vs L1 chain）：${same}；其中 worker+vm 真跑且安全：${vmSafe}；守卫回退 L1（document/java 桥，既有设计）：${guardL1}`);
for (const d of diffs.slice(0, 8)) console.log('  DIFF ' + d);
for (const d of rLeaks.slice(0, 8)) console.log('  RLEAK ' + d);
process.exit(diffs.length || rLeaks.length ? 1 : 0);
