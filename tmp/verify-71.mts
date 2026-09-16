/**
 * #71 验证：@js: 规则体含 {{}} 时不得提前返回脚本原文。
 * 进程内跑真实 HTTP（免重建 bundle）。
 * 用法：pnpm exec tsx tmp/verify-71.mts [bookUrl 规则所属源文件] [关键词]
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

const FILE = process.argv[2] ?? 'https___api-cdn.kaimanhua.com_.json';
const KW = process.argv[3] ?? '斗破';
const DIR = join(process.cwd(), 'apps', 'desktop', 'book-482');

const httpLog: string[] = [];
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
      const hdr = (opts?.headers ?? {}) as Record<string, string>;
      httpLog.push(
        `  ${opts?.method ?? 'GET'} ${url.slice(0, 110)} → ${r.status} len=${body.length}` +
          (Object.keys(hdr).length ? ` 头=${JSON.stringify(hdr).slice(0, 120)}` : ' 头=(空)'),
      );
      return { status: r.status, headers, body, url };
    } catch (e) {
      httpLog.push(`  ${opts?.method ?? 'GET'} ${url.slice(0, 110)} → 失败 ${String(e).slice(0, 60)}`);
      return { status: 0, headers: {}, body: '', url };
    } finally {
      clearTimeout(timer);
    }
  },
};

const pool = createWorkerSandboxPool({ size: 2 });
function makeCtx(): EngineContext {
  return {
    reqId: 'v71', sourceId: 'v71', signal: new AbortController().signal,
    http: realHttp, sandbox: pool, trace: createTraceSink(),
    variables: createVariableStore(), storage: createMemoryKeyValueStore(),
  };
}

const raw = JSON.parse(readFileSync(join(DIR, FILE), 'utf-8')) as Record<string, unknown>;
const c = new LegadoEngine().compile(raw);
if (!c.ok || !c.rule) {
  console.log('compile 失败', c.issues);
  process.exit(1);
}
const rule = c.rule;
console.log(`源：${raw['bookSourceName']}  关键词：${KW}`);

const s = (await new LegadoEngine().search(rule, { action: 'search', keyword: KW }, makeCtx())) as {
  items?: Array<Record<string, unknown>>; hint?: string;
};
const items = s.items ?? [];
console.log(`items=${items.length} hint=${String(s.hint ?? '').slice(0, 80)}`);
for (const it of items.slice(0, 2)) {
  const p = (it.payload ?? {}) as { bookUrl?: string };
  const bu = String(p.bookUrl ?? '');
  const bad = bu.includes('@js:') || bu.includes('%22') || bu.includes('%7B');
  console.log(`  ${bad ? '❌' : '✅'} title=${JSON.stringify(it.title)}`);
  console.log(`     bookUrl(完整)= ${bu}`);
  console.log(`     含 @js:${bu.includes('@js:')} 含 %22:${bu.includes('%22')} 含 %7B:${bu.includes('%7B')} 含 ,{ :${bu.includes(',{')}`);
}

const first = items[0];
if (first) {
  httpLog.length = 0;
  const detail = (await new LegadoEngine().detail(rule, { action: 'detail', id: JSON.stringify(first.payload ?? {}) }, makeCtx())) as {
    title?: string; author?: string; cover?: string; chapters?: Array<{ title?: string; payload?: unknown }>; hint?: string;
  };
  const chs = detail.chapters ?? [];
  console.log(`\ndetail: title=${JSON.stringify(detail.title)?.slice(0, 40)} author=${JSON.stringify(detail.author)?.slice(0, 20)} cover=${String(detail.cover ?? '').slice(0, 60)} chapters=${chs.length} hint=${String(detail.hint ?? '').slice(0, 120)}`);
  console.log('detail 阶段的 HTTP：');
  for (const l of httpLog) console.log(l);

  if (chs[0]) {
    httpLog.length = 0;
    const c = (await new LegadoEngine().content(rule, { action: 'content', id: JSON.stringify(chs[0].payload ?? {}) }, makeCtx())) as {
      title?: string; paragraphs?: string[]; imageStyle?: string; imageDecode?: boolean; media?: unknown; hint?: string;
    };
    const ps = c.paragraphs ?? [];
    console.log(`\ncontent(第 1 话): title=${JSON.stringify(c.title)?.slice(0, 40)} paragraphs=${ps.length} imageStyle=${c.imageStyle} imageDecode=${c.imageDecode} hint=${String(c.hint ?? '').slice(0, 100)}`);
    for (const p of ps.slice(0, 3)) console.log('   ', String(p).slice(0, 120));
    console.log('content 阶段的 HTTP：');
    for (const l of httpLog) console.log(l);
  }
}
process.exit(0);
