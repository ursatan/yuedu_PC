/**
 * 详情阶段 `ruleBookInfo.init` 诊断：打印每次 setContent 的**类型**，
 * 以及 JSONPath 结果到底是「对象」还是「字符串」。
 *
 * 背景（#76 点众阅读）：`init: "$.bookDetail"` 之后 Legado 的 content 变成 **Map 对象**
 * （`getElement` 走 `getObject`），所以后续 `name: "bookName"`（裸键）与
 * `kind: "@js:…result.get('x')…"`（Java Map API）都能用。
 * 若我们传的是**字符串**，裸键恒空 + `result.get` 落到 jsoup 的「按索引取元素」→ 静默 undefined。
 *
 * 用法：pnpm exec tsx tmp/probe-init.mts <源文件名关键字> [关键词]
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const want = process.argv[2] ?? 'asgportal';
const kw = process.argv[3] ?? '剑';
const dir = 'data/sources/book-482';
const file = readdirSync(dir).find((f) => f.includes(want));
if (!file) throw new Error(`找不到源：${want}`);
const raw = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, unknown>;
console.log('源：', raw['bookSourceName']);

/* ── 插桩：setContent / getElements 的类型 ───────────────────────────── */
const proto = AnalyzeRule.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
const origSet = proto['setContent'];
const origGetEls = proto['getElements'];
proto['setContent'] = function (c: unknown, b?: unknown) {
  const desc = typeof c === 'object' && c !== null ? (Array.isArray(c) ? 'array' : 'object') : typeof c;
  console.log(`  [setContent] ${desc} :: ${String(c).slice(0, 90).replace(/\s+/g, ' ')}`);
  return origSet.call(this, c, b);
};
proto['getElements'] = async function (r: unknown, ...rest: unknown[]) {
  const v = await origGetEls.call(this, r, ...rest);
  const first = Array.isArray(v) ? v[0] : v;
  const kind = typeof first === 'object' && first !== null ? (Array.isArray(first) ? 'array' : 'object') : typeof first;
  if (String(r).includes('$')) console.log(`  [getElements] rule=${String(r).slice(0, 40)} → ${kind} :: ${String(first).slice(0, 80).replace(/\s+/g, ' ')}`);
  return v;
};

/* ── 真发请求的 ctx ─────────────────────────────────────────────────── */
const ctx = {
  reqId: 'init',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: string }) {
      try {
        const r = await fetch(url, {
          method: opts?.method ?? 'GET',
          headers: opts?.headers ?? {},
          body: opts?.body,
          signal: AbortSignal.timeout(25000),
        });
        const body = await r.text();
        console.log(`  [http] ${r.status} len=${body.length} method=${opts?.method ?? 'GET'} body=${(opts?.body ?? '').slice(0, 40)} url=${url.slice(0, 80)}`);
        return { status: r.status, headers: {}, body, url };
      } catch (e) {
        console.log(`  [http] 失败 ${(e as Error).message} ${url.slice(0, 90)}`);
        return { status: 0, headers: {}, body: '', url };
      }
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败');
const eng = new LegadoEngine();
const s = (await eng.search(compiled.rule, { action: 'search', keyword: kw }, ctx)) as unknown as { items?: Array<{ payload: unknown }> };
console.log(`搜索 items=${s.items?.length ?? 0}`);
if (!s.items?.length) process.exit(0);
const d = (await eng.detail(compiled.rule, { action: 'detail', id: JSON.stringify(s.items[0].payload) }, ctx)) as unknown as {
  title?: string;
  kind?: unknown;
  chapters?: unknown[];
};
console.log(`详情 title=${d.title} | chapters=${d.chapters?.length ?? 0}`);
