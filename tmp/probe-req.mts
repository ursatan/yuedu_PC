/**
 * 打印某次动作真实发出的 HTTP 请求（url + 全部请求头）。
 *
 * 用途：把「站点回 Unauthorized / err signature」这类**接口鉴权**失败落到可复核的事实上 ——
 * 到底是①请求根本没带签名字段，还是②带了但算法/参数不对。
 *
 * 用法：pnpm exec tsx tmp/probe-req.mts <源文件名关键字> [search|home|detail]
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const dir = 'data/sources/book-482';
const want = process.argv[2] ?? 'zonghengxiaoshuo';
const action = (process.argv[3] ?? 'search') as 'search' | 'home' | 'detail';
const file = readdirSync(dir).find((f) => f.includes(want));
if (!file) throw new Error(`找不到源：${want}`);
const raw = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, unknown>;
console.log('源：', raw['bookSourceName'], '| 文件：', file);
console.log('header 规则存在：', typeof raw['header'] === 'string' && String(raw['header']).length > 0);

const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败');
const rule = compiled.rule;

const reqs: Array<{ url: string; headers: Record<string, string> }> = [];
const ctx = {
  reqId: 'probe',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: string }) {
      reqs.push({ url, headers: { ...(opts?.headers ?? {}) } });
      return { status: 200, headers: { 'content-type': 'application/json' }, body: '{"data":{"books":[]}}', url };
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();
if (action === 'search') {
  await eng.search(rule, { action: 'search', keyword: '剑' }, ctx);
} else if (action === 'home') {
  await eng.home(rule, { action: 'home' }, ctx);
} else {
  await eng.detail(rule, { action: 'detail', id: '{}' }, ctx);
}

console.log(`\n共 ${reqs.length} 次请求：`);
for (const [i, r] of reqs.entries()) {
  console.log(`\n── #${i + 1} ${r.url}`);
  const keys = Object.keys(r.headers);
  if (!keys.length) console.log('   （无请求头）');
  for (const k of keys.sort()) console.log(`   ${k}: ${String(r.headers[k]).slice(0, 120)}`);
}
