/**
 * 单源**全链路 + 原始 I/O** 探针：搜索 → 详情 → 正文，逐步打印真实请求与响应。
 *
 * 为什么需要它：#103 剩余项全是「静默空 / 信封取不到值」这类**看不到中间态**的失败，
 * 只看最终结果无法区分「站点返回错误信封」和「规则取错字段」。这里把每一步的
 * method/url/status/长度/前 200 字都打出来，并可对任意一步复算（0a 流程）。
 *
 * 用法：pnpm exec tsx tmp/probe-chain.mts <源名> [关键词] [search|detail|content]
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore, createWorkerSandboxPool } from '../packages/core/src/index';

/**
 * `WORKER=1` 时用**真 worker 池**（与服务端同路径），否则用假桩（强制回落 L1）。
 *
 * 为什么必须有这个开关：L1 与 worker 是两条**行为可能不同**的路径
 * （已定案过：`java.setContent/getElements` 在 worker 里根本没有实现 → 目录 0 章，
 * 而 L1 正常 26 章）。只跑一条路径就会把「实现面缺陷」误判成「站点问题」。
 */
const useWorker = process.env.WORKER === '1';

const want = process.argv[2] ?? '';
const kw = process.argv[3] ?? '剑';
const stopAt = (process.argv[4] ?? 'content') as 'search' | 'detail' | 'content';

const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8')) as {
  sources: Array<{ id: string; name?: string; raw: Record<string, unknown> }>;
};
let raw = ov.sources.find((s) => String(s.name ?? '').includes(want))?.raw;
let tag = '导入源';
if (!raw) {
  // 回退语料目录（book-482）：按文件名先粗筛，再按 bookSourceName 精确匹配
  const fs = await import('node:fs');
  const dir = 'data/sources/book-482';
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const o = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')) as Record<string, unknown>;
    if (String(o['bookSourceName'] ?? '').includes(want)) { raw = o; tag = `语料 ${f}`; break; }
  }
}
if (!raw) throw new Error(`找不到源：${want}`);
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error(`compile 失败：${JSON.stringify(compiled.issues)}`);
console.log(`源：${raw['bookSourceName']} | ${raw['bookSourceUrl']} | ${tag} | 路径=${useWorker ? 'worker（真池）' : 'L1（假桩）'}`);

let n = 0;
const ctx = {
  reqId: 'probe-chain',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(
      url: string,
      opts?: { headers?: Record<string, string>; method?: string; body?: unknown; responseType?: string },
    ) {
      const method = opts?.method ?? 'GET';
      const body = typeof opts?.body === 'string' ? opts.body : undefined;
      const keys = Object.keys(opts?.headers ?? {});
      const wantBuf = opts?.responseType === 'arraybuffer';
      console.log(`\n→ [${++n}] ${method} ${url.slice(0, 160)}${wantBuf ? '  [responseType=arraybuffer]' : ''}`);
      console.log(`     头(${keys.length}): ${keys.join(', ')}${body !== undefined ? ` | body=${body.slice(0, 120)}` : ''}`);
      // `HDR=1` 打印头的**值**（签名类排查必须看到值才能逐项重放，见技能 0b）
      if (process.env.HDR === '1') {
        for (const k of keys) console.log(`       ${k}: ${String((opts?.headers ?? {})[k]).slice(0, 200)}`);
      }
      const r = await fetch(url, {
        method,
        headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(25_000),
        redirect: 'follow',
      });
      /**
       * ⚠️ **必须支持 `responseType: 'arraybuffer'`**（2026-09-22 补）。
       * 引擎的 URL 选项 `type`（Legado `AnalyzeUrl.kt:443-445`：`type != null` → body = **原始字节的 hex**）
       * 依赖它拿字节。桩若忽略这一项，引擎的 hex 转换会被跳过（`typeof resp.body !== 'string'` 不成立）
       * → 复现「七猫官方正文」时会停在 `hexDecodeToString`，与真实服务端路径**行为不一致**，
       * 从而把「桩的缺陷」误判成「源的缺陷」。
       */
      if (wantBuf) {
        const buf = Buffer.from(await r.arrayBuffer());
        console.log(`   ← ${r.status} len=${buf.length}B（二进制）| hex 前 60: ${buf.toString('hex').slice(0, 60)}`);
        return {
          status: r.status,
          headers: { 'content-type': r.headers.get('content-type') ?? '' },
          body: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
          url,
        };
      }
      const t = await r.text();
      console.log(`   ← ${r.status} len=${t.length} ct=${(r.headers.get('content-type') ?? '').split(';')[0]}`);
      console.log(`     head: ${t.slice(0, 200).replace(/\s+/g, ' ')}`);
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: useWorker ? createWorkerSandboxPool({ size: 1 }) : { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();
// ⚠️ JSON.stringify(undefined) === undefined → 直接 .slice 会抛「Cannot read properties of undefined
// (reading 'slice')」，曾被误读成"详情抛错"（实为探针自己崩）。统一兜底成 null。
const show = (label: string, v: unknown) => console.log(`\n【${label}】`, JSON.stringify(v ?? null).slice(0, 700));
const fail = (label: string, e: unknown) => {
  const err = e as Error & { detail?: { rule?: string; input?: unknown; cause?: string } };
  console.log(`\n【${label} 抛错】${err.message}`);
  if (err.detail?.rule) console.log('  rule :', err.detail.rule);
  if (err.detail?.input !== undefined) console.log('  input:', String(err.detail.input).slice(0, 300));
  if (err.detail?.cause) console.log('  cause:', String(err.detail.cause).slice(0, 500));
};

// ① 搜索
let book: Record<string, unknown> | undefined;
try {
  const res = (await eng.search(compiled.rule, { action: 'search', keyword: kw }, ctx)) as unknown as {
    items?: Array<{ payload?: Record<string, unknown> }>;
  };
  show('搜索', { count: res.items?.length, first: res.items?.[0]?.payload });
  book = res.items?.[0]?.payload;
} catch (e) { fail('搜索', e); }
if (!book || stopAt === 'search') process.exit(0);

// ② 详情（含目录）
let first: Record<string, unknown> | undefined;
try {
  const det = (await eng.detail(compiled.rule, { action: 'detail', id: JSON.stringify(book) }, ctx)) as unknown as {
    chapters?: Array<Record<string, unknown>>;
  } & Record<string, unknown>;
  const chapters = det.chapters ?? [];
  /**
   * 变量作用域留痕：`java.get(k)` 读「本请求 variables → 按源持久变量（`sourceVariable`）」。
   * 「正文里 `java.get('bid')` 为空」这类症状必须能一眼看出**是谁没写**（detail 没 put？还是读不到？）。
   */
  {
    const vs = ctx.variables as unknown as { get: (k: string) => unknown };
    console.log('【detail 后的 sourceVariable】', String(vs.get('sourceVariable')).slice(0, 300));
    console.log('【detail 后的 bid（直接读）】', JSON.stringify(vs.get('bid')));
  }
  show('详情', { title: det['title'], author: det['author'], keys: Object.keys(det), chapterCount: chapters.length });
  show('首章对象', chapters[0]);
  first = { ...(chapters[0] ?? {}) };
} catch (e) { fail('详情', e); }
if (!first || stopAt === 'detail') {
  // 引擎自带的 trace（每步的 stage/rule/input/output/error）——排查「静默空」的中间态就靠它
  const sink = ctx.trace as unknown as { tail?: (n: number) => Array<Record<string, unknown>> };
  const rows = sink.tail?.(40) ?? [];
  console.log('\n【trace 尾部】');
  for (const r of rows.slice(-14)) {
    console.log('  ', String(r['stage'] ?? ''), '|', String(r['rule'] ?? '').slice(0, 90), '| out=', String(r['output'] ?? '').slice(0, 70), r['error'] ? '| ERR=' + String(r['error']).slice(0, 90) : '');
  }
  process.exit(0);
}

// ③ 正文
const payload: Record<string, unknown> = {
  ...book,
  title: first['title'],
  chapterUrl: first['url'] ?? (first['payload'] as { chapterUrl?: string } | undefined)?.chapterUrl,
};
try {
  const c = (await eng.content(compiled.rule, { action: 'content', id: JSON.stringify(payload) }, ctx)) as unknown as Record<string, unknown>;
  show('正文', { title: c['title'], paragraphs: (c['paragraphs'] as unknown[] | undefined)?.length, media: c['media'] });
  const ps = (c['paragraphs'] as string[] | undefined) ?? [];
  if (ps.length) console.log('首段:', String(ps[0]).slice(0, 200));
} catch (e) { fail('正文', e); }
