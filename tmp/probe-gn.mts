/**
 * 绿柠小说 exploreUrl 探针：看 `java.ajaxAll` 到底返回什么、走的是 L1 还是 worker。
 * 用法：pnpm exec tsx tmp/probe-gn.mts
 */
import { readFileSync, readdirSync } from 'node:fs';
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';
import { blockSamples } from '../packages/core/src/diag/block-stats';

const dir = 'data/sources/book-482';
const file = readdirSync(dir).find((f) => f.includes('goreadnovels'));
if (!file) throw new Error('找不到绿柠源');
const raw = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8')) as Record<string, unknown>;
const lib = String(raw['jsLib'] ?? '');
const explore = String(raw['exploreUrl'] ?? '');
const code = explore.startsWith('@js:') ? explore.slice(4) : explore;
console.log('jsLib 长度', lib.length, '| exploreUrl 长度', code.length);

const variables = createVariableStore();
const pool = createWorkerSandboxPool({ size: 1 });
let workerEvals = 0;
const countingPool = new Proxy(pool as unknown as Record<string, unknown>, {
  get(t, p: string) {
    const v = Reflect.get(t, p) as unknown;
    if (p === 'eval') {
      return (...a: unknown[]) => {
        workerEvals++;
        return (v as (...x: unknown[]) => unknown).apply(t, a);
      };
    }
    return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(t) : v;
  },
}) as unknown as ReturnType<typeof createWorkerSandboxPool>;

const ev = createHybridJsEvaluator({
  variables,
  lib,
  pool: countingPool,
  getSourceHeaders: () => ({ 'User-Agent': 'Mozilla/5.0 (Linux; Android 10) Chrome/126 Mobile' }),
  http: async (r) => {
    const res = await fetch(r.url, {
      method: r.method,
      headers: r.headers as Record<string, string>,
      ...(r.body !== undefined && r.body !== '' ? { body: String(r.body) } : {}),
      signal: AbortSignal.timeout(20_000),
      redirect: 'follow',
    });
    const t = await res.text();
    console.log(`   [http] ${r.method} ${r.url.slice(0, 90)} body=${String(r.body ?? '').slice(0, 40)} → ${res.status} len=${t.length}`);
    return { status: res.status, headers: { 'content-type': res.headers.get('content-type') ?? '' }, body: t };
  },
});

// 1) 只看 ah 的内容
const probe = `function createRequest(id, reqPath) {
  let p = reqPath || "getthirdinfobysecondid";
  let url = "https://android.goreadnovels.com/categorysetajax/" + p + ".do";
  let body = "id=" + id + "&page={{page}}&pagesize=10";
  return url + ",{\\"body\\":\\"" + body + "\\",\\"method\\":\\"POST\\"}";
}
let ids = [12, 56, 57, 59, 110];
let ah = java.ajaxAll(ids.map(function(id){ return createRequest(id); }));
JSON.stringify({ isArray: Array.isArray(ah), n: ah.length, kinds: ah.map(function(r){ return typeof r; }), heads: ah.map(function(r){ var s = (typeof r.body === 'function') ? String(r.body()) : String(r); return s.slice(0, 60); }) });`;

console.log('\n--- ① ah 形态探针 ---');
const r1 = await Promise.resolve(ev(probe, { page: 1, baseUrl: String(raw['bookSourceUrl'] ?? '') }));
console.log(String(r1).slice(0, 700));

console.log('\n--- ② 原脚本结果 ---');
const r2 = await Promise.resolve(ev(code, { page: 1, baseUrl: String(raw['bookSourceUrl'] ?? '') }));
const txt = String(r2);
console.log('长度', txt.length, '| 头部', txt.slice(0, 200));

console.log('\n--- 路径判定 ---');
console.log('worker 求值次数:', workerEvals);
console.log('l1-eval 埋点:', blockSamples().filter((s) => s.kind === 'l1-eval').length);
await (pool as unknown as { destroy?: () => Promise<void> }).destroy?.();
