/**
 * `#639` **uu书库「目录只 100 章」**取证探针。
 *
 * 用户的报告：目录只有第 1 页（HTML 里的 100 条），后续页没加载。
 * 该源的第 2 页起走两条路（`ruleToc.chapterList` 脚本里）：
 *   ① `java.ajax(url + ',{"method":"POST","body":"data=<aes>"}')`
 *   ② 兜底 `java.post(url, 'data=' + enc, hd)`（`hd` 是 JSON 头表字符串）
 * 两条都失败 ⇒ `if(!arr||arr.length===0) break;` **静默退出** ⇒ 只有 100 章。
 *
 * 这个探针只做一件事：把**每一跳实际发了什么、回了什么**打出来，
 * 从而区分「page 2 压根没发」/「发了但 403」/「回了但取不到 data」。
 *
 *   npx tsx tmp/probe-uushuk.mts            # L1
 *   WORKER=1 npx tsx tmp/probe-uushuk.mts   # 真 worker 池（服务端同路径）
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import {
  createTraceSink,
  createVariableStore,
  createMemoryKeyValueStore,
  createWorkerSandboxPool,
} from '../packages/core/src/index';

const useWorker = process.env.WORKER === '1';
const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8')) as {
  sources: Array<{ id: string; name?: string; raw: Record<string, unknown> }>;
};
const raw = ov.sources.find((s) => s.id === 'https___www.uushuk.com')!.raw;
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error(`compile 失败：${JSON.stringify(compiled.issues)}`);
console.log(`源：${raw['bookSourceName']} | 路径=${useWorker ? 'worker（真池）' : 'L1（假桩）'}`);

let n = 0;
/** 极简 Cookie 罐：不带上它，站点对「第二页接口」一律回 403（测的就不是同一条路了） */
const jar = new Map<string, string>();
const cookies = {
  header: () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; '),
  set: (k: string, v: string) => void jar.set(k, v),
  remove: (k: string) => void jar.delete(k),
  clear: () => jar.clear(),
};

const ctx = {
  reqId: 'probe-uushuk',
  cookies,
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
      const method = (opts?.method ?? 'GET').toUpperCase();
      const body = typeof opts?.body === 'string' ? opts.body : undefined;
      console.log(`\n→ [${++n}] ${method} ${url.slice(0, 170)}`);
      if (body !== undefined) console.log(`     body=${body.slice(0, 160)}`);
      const r = await fetch(url, {
        method,
        headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(25_000),
        redirect: 'follow',
      });
      for (const sc of r.headers.getSetCookie?.() ?? []) {
        const pair = (sc.split(';')[0] ?? '').trim();
        const eq = pair.indexOf('=');
        if (eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
      const t = await r.text();
      console.log(`   ← ${r.status} len=${t.length} | ${t.slice(0, 200).replace(/\s+/g, ' ')}`);
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: useWorker ? createWorkerSandboxPool({ size: 1 }) : { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

// 先拿一个真实 bookUrl（列表页第一条）
const listHtml = await (await fetch('https://www.uushuk.com/list-1-1/', { signal: AbortSignal.timeout(25_000) })).text();
const bookUrl = (() => {
  const m = /href="(https:\/\/www\.uushuk\.com\/book\/[^"]+\.html)"/.exec(listHtml) ?? /href="(\/book\/[^"]+\.html)"/.exec(listHtml);
  if (!m) throw new Error('列表页没取到书链接');
  return (m[1] as string).startsWith('http') ? (m[1] as string) : `https://www.uushuk.com${m[1]}`;
})();
console.log(`bookUrl = ${bookUrl}`);

const out = (await new LegadoEngine().detail(
  compiled.rule,
  { action: 'detail', id: JSON.stringify({ bookUrl }) },
  ctx,
)) as { chapters?: unknown[] };
console.log(`\n【目录】${out.chapters?.length ?? 0} 章`);
