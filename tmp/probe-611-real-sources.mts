/**
 * `#611` 真源码验收：把 482 源里 **32 个带内联 jsLib 的真实源**逐个跑一遍，
 * 对拍「chain 关（旧）」与「chain 开（`#611` step1）」两条求值路径的结果。
 *
 * 离线、确定性：不发网络（探针代码只用 `this.*` / `new Map` / `typeof java`），
 * 只测 `#611` 真正改动的那三件事 —— jsLib 声明可见性、`this` 语义、内置名双语义。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { createJsEvaluator } from '../packages/core/src/selector/js';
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
  'JSON.stringify(out)',
].join('\n');

function run(lib: string, chain: boolean): string {
  const prev = process.env['YUEDU_JS_CHAINSCOPE'];
  if (chain) process.env['YUEDU_JS_CHAINSCOPE'] = '1';
  else delete process.env['YUEDU_JS_CHAINSCOPE'];
  try {
    const ev = createJsEvaluator({ variables: createVariableStore(), lib }) as (
      c: string,
      b: Record<string, unknown>,
    ) => unknown;
    return String(ev(CODE, {}));
  } catch (e) {
    return 'THROW:' + String((e as Error).message).slice(0, 120);
  } finally {
    if (prev === undefined) delete process.env['YUEDU_JS_CHAINSCOPE'];
    else process.env['YUEDU_JS_CHAINSCOPE'] = prev;
  }
}

let total = 0;
let same = 0;
const diff: string[] = [];
const mapLibs: string[] = [];

for (const f of readdirSync(DIR)) {
  if (!f.endsWith('.json')) continue;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(readFileSync(path.join(DIR, f), 'utf-8')) as Record<string, unknown>;
  } catch {
    continue;
  }
  const lib = libTextOf(o);
  if (!lib) continue;
  total += 1;
  if (/(^|[;\n\s])function\s+Map\s*\(/.test(lib)) mapLibs.push(f);
  const a = run(lib, false);
  const b = run(lib, true);
  if (a === b) same += 1;
  else diff.push(`${f}\n   旧: ${a}\n   新: ${b}`);
}

console.log(`真源码（内联 jsLib）：${total} 个 · 结果一致 ${same} · 不一致 ${diff.length}`);
console.log(`其中源库自带 function Map 的：${mapLibs.length} 个（${mapLibs.slice(0, 5).join(', ')}）`);
for (const d of diff.slice(0, 12)) console.log('  ✗ ' + d);
console.log(diff.length === 0 ? 'VERDICT: 两条路径对 32 个真实 jsLib 结果完全一致 ✅' : 'VERDICT: 有差异，需逐条查 ❌');
