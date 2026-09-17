/**
 * 目录（TOC）专项探针：打印 detail 阶段的每次 HTTP、目录条数与首章，用于定位「目录 0」。
 * 用法：pnpm exec tsx tmp/probe-toc.mts <源文件.json> [关键词]
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LegadoEngine } from '../packages/engine-legado/src/index';
import {
  createMemoryKeyValueStore,
  createTraceSink,
  createVariableStore,
  createWorkerSandboxPool,
  type EngineContext,
  type HttpClient,
} from '../packages/core/src/index';

const FILE = process.argv[2] ?? 'https___51acgs.com.json';
const KW = process.argv[3] ?? '剑';
const DIR = join(process.cwd(), 'apps', 'desktop', 'book-482');

const log: string[] = [];
const realHttp: HttpClient = {
  async request(url: string, opts) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30_000);
    try {
      const r = await fetch(url, {
        method: opts?.method ?? 'GET',
        headers: opts?.headers as Record<string, string> | undefined,
        body: (opts as { body?: string } | undefined)?.body ?? undefined,
        redirect: 'follow',
        signal: ctrl.signal,
      });
      const headers: Record<string, string> = {};
      r.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      const body = await r.text();
      const reqH = (opts?.headers ?? {}) as Record<string, string>;
      const reqB = (opts as { body?: string } | undefined)?.body;
      log.push(
        `  ${opts?.method ?? 'GET'} ${url.slice(0, 130)} → ${r.status} len=${body.length}\n` +
          `      请求头=${JSON.stringify(reqH)}\n` +
          `      请求体=${JSON.stringify(reqB ?? null)}\n` +
          `      响应=${JSON.stringify(body.slice(0, 130))}`,
      );
      return { status: r.status, headers, body, url };
    } catch (e) {
      log.push(`  ${opts?.method ?? 'GET'} ${url.slice(0, 130)} → 失败 ${String(e).slice(0, 80)}`);
      return { status: 0, headers: {}, body: '', url };
    } finally {
      clearTimeout(timer);
    }
  },
};

const pool = createWorkerSandboxPool({ size: 1 });
const ctx: EngineContext = {
  reqId: 'toc', sourceId: 'toc', signal: new AbortController().signal,
  http: realHttp, sandbox: pool, trace: createTraceSink(),
  variables: createVariableStore(), storage: createMemoryKeyValueStore(),
};

const raw = JSON.parse(readFileSync(join(DIR, FILE), 'utf-8')) as Record<string, unknown>;
const c = new LegadoEngine().compile(raw);
if (!c.ok || !c.rule) {
  console.log('compile 失败', c.issues);
  process.exit(1);
}
const rule = c.rule;
const eng = new LegadoEngine();
console.log(`源：${raw['bookSourceName']}`);

log.length = 0;
const s = (await eng.search(rule, { action: 'search', keyword: KW }, ctx)) as { items?: Array<Record<string, unknown>> };
const first = (s.items ?? [])[0];
if (!first) {
  console.log('搜索无结果；HTTP：');
  log.forEach((l) => console.log(l));
  process.exit(0);
}
console.log(`搜索首项：${first.title} payload=${JSON.stringify(first.payload).slice(0, 140)}`);

log.length = 0;
try {
  const d = (await eng.detail(rule, { action: 'detail', id: JSON.stringify(first.payload ?? {}) }, ctx)) as {
    title?: string; tocUrl?: string; chapters?: Array<{ title?: string; payload?: unknown }>; hint?: string;
  };
  const chs = d.chapters ?? [];
  console.log(`\ndetail: title=${JSON.stringify(d.title)} tocUrl=${String(d.tocUrl ?? '').slice(0, 100)} chapters=${chs.length} hint=${String(d.hint ?? '').slice(0, 150)}`);
  for (const ch of chs.slice(0, 3)) console.log(`   · ${String(ch.title).slice(0, 60)} → ${JSON.stringify(ch.payload).slice(0, 110)}`);
} catch (e) {
  console.log('\ndetail 抛错：', String(e).slice(0, 400));
}
console.log('detail 阶段的 HTTP：');
log.forEach((l) => console.log(l));
process.exit(0);
