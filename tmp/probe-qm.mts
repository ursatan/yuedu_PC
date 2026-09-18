/**
 * 七猫官方 变量链探针（#77 后续）：
 *   详情阶段 `title@put:{bid:id}` 与脚本里 `java.put('headers', …)`
 *   → 正文阶段 `java.get("bid")` / `java.get("headers")` 能否读到。
 *
 * 用法：pnpm exec tsx tmp/probe-qm.mts
 */
import { readFileSync, readdirSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore, blockSamples } from '../packages/core/src/index';

const dir = 'data/sources/book-482';
const file = readdirSync(dir).find((f) => f.includes('wtzw'));
if (!file) throw new Error('找不到七猫官方源文件');
const raw = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8')) as Record<string, unknown>;
console.log('源：', raw['bookSourceName'], '|', file);

const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error(`compile 失败`);
const rule = compiled.rule;

let reqN = 0;
const ctx = {
  reqId: 'probe-qm',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown; responseType?: string }) {
      const method = opts?.method ?? 'GET';
      const body = typeof opts?.body === 'string' ? opts.body : undefined;
      reqN++;
      if (reqN <= 6 || reqN % 10 === 0) console.log(`  → ${method} ${url.slice(0, 150)}`);
      const r = await fetch(url, {
        method,
        headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(25_000),
        redirect: 'follow',
      });
      // 忠实于注入的 HttpClient：responseType='arraybuffer' 时返回二进制（否则会掩盖 type→hex 通道）
      if (opts?.responseType === 'arraybuffer') {
        const buf = await r.arrayBuffer();
        if (reqN <= 6) console.log(`  ← ${r.status} (binary ${buf.byteLength}B)`);
        return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: buf, url };
      }
      const t = await r.text();
      if (reqN <= 6) console.log(`  ← ${r.status} len=${t.length} head=${t.slice(0, 120).replace(/\s+/g, ' ')}`);
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();
const dump = (tag: string) => {
  const v = (ctx as unknown as { variables: { get(k: string): unknown; dump(): Record<string, unknown> } }).variables;
  const all = v.dump();
  const keys = Object.keys(all).filter((k) => !k.startsWith('__'));
  console.log(`\n[变量@${tag}] 非内部键: ${keys.join(', ') || '(无)'}`);
  for (const k of ['bid', 'headers', 'sourceVariable']) {
    const val = all[k];
    console.log(`   ${k} = ${val === undefined ? '(缺)' : String(val).slice(0, k === 'headers' ? 600 : 120)}`);
  }
};

const s = (await eng.search(rule, { action: 'search', keyword: '剑' }, ctx)) as unknown as { items?: Array<Record<string, unknown>> };
console.log(`\n搜索 items=${s.items?.length ?? 0}`);
dump('search');

const d = (await eng.detail(rule, { action: 'detail', id: JSON.stringify(s.items?.[0]?.payload ?? {}) }, ctx)) as unknown as Record<string, unknown>;
console.log(`详情 title=${String(d['title'] ?? '').slice(0, 30)} chapters=${(d['chapters'] as unknown[] | undefined)?.length ?? 0}`);
dump('detail');

const chs = (d['chapters'] as Array<Record<string, unknown>> | undefined) ?? [];
if (chs[0]) {
  console.log(`\n首章 payload = ${JSON.stringify(chs[0]).slice(0, 300)}`);
  try {
    const c = (await eng.content(rule, { action: 'content', id: JSON.stringify(chs[0]['payload'] ?? {}) }, ctx)) as unknown as {
      paragraphs?: string[];
      media?: unknown;
    };
    console.log(`\n正文 paragraphs=${c.paragraphs?.length ?? 0} media=${c.media ? '有' : '无'}`);
    console.log(`   首段: ${String(c.paragraphs?.[0] ?? '').slice(0, 80)}`);
  } catch (e) {
    const er = e as { message?: string; detail?: { input?: string; rule?: string } };
    console.log(`\n正文 抛错: ${String(er.message)} | input=${String(er.detail?.input ?? '').slice(0, 200)}`);
  }
  dump('content');
}
// L1 的 java.ajax 走 curl（不经 ctx.http）→ 只能从阻塞埋点拿真实 URL
const curls = blockSamples().filter((s) => s.kind === 'curl');
console.log(`\n[L1 curl 请求 ${curls.length} 次]`);
for (const c of curls) console.log(`   ${c.ms}ms  ${c.detail}`);
console.log(`\n总请求数 = ${reqN}（不含 L1 curl）`);
