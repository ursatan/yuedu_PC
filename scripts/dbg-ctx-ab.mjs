/**
 * 点众阅读：直连引擎，隔离 server 与离线差异（worker 池 / webRenderer）。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LegadoEngine } from '../packages/engine-legado/src/engine.ts';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source.ts';
import {
  createHttpClient,
  createTraceSink,
  createVariableStore,
  createMemoryKeyValueStore,
  createWorkerSandboxPool,
} from '../packages/core/src/index.ts';

const NAME = process.argv[2] ?? '点众阅读';
const dir = 'data/sources/book-482';
let raw;
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  try {
    const arr = JSON.parse(readFileSync(join(dir, f), 'utf-8'));
    for (const s of Array.isArray(arr) ? arr : [arr]) {
      if (s && String(s.bookSourceName ?? '').includes(NAME)) {
        raw = s;
        break;
      }
    }
  } catch {
    /* skip */
  }
  if (raw) break;
}
const c = compileBookSource(raw);
console.log('源:', raw.bookSourceName, '| checkJs 长度:', String(raw.loginCheckJs ?? '').length);

const pool = createWorkerSandboxPool({ size: 4, defaultTimeoutMs: 10_000 });

const mk = (opts = {}) => ({
  reqId: 'ab',
  sourceId: 'ab',
  signal: AbortSignal.timeout(60000),
  http: (() => {
    const real = createHttpClient();
    return {
      async request(url, opts) {
        const r = await real.request(url, opts);
        LOG.push(`${String(url).slice(0, 60)} → ${r.status} ${typeof r.body === 'string' ? r.body.length : 'bin'}`);
        return r;
      },
    };
  })(),
  sandbox: opts.pool ? pool : { async eval() { return ''; } },
  ...(opts.renderer ? { webRenderer: async () => '<html>fake</html>' } : {}),
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
});

const LOG = [];
const engine = new LegadoEngine();
LOG.length = 0;
for (const [label, opts] of [
  ['① 裸（池=无 / 渲染器=无）', {}],
  ['② 池=有', { pool: true }],
  ['③ 渲染器=有', { renderer: true }],
  ['④ 池+渲染器（= server）', { pool: true, renderer: true }],
]) {
  const ctx = mk(opts);
  const r = await engine
    .search(c.rule, { action: 'search', keyword: '我' }, ctx)
    .then((x) => `${x.items.length} 条`)
    .catch((e) => `${e?.code}@${e?.stage}`);
  const ctx2 = mk(opts);
  const r2 = await engine
    .search({ ...c.rule, loginCheckJs: '' }, { action: 'search', keyword: '我' }, ctx2)
    .then((x) => `${x.items.length} 条`)
    .catch((e) => `${e?.code}@${e?.stage}`);
  console.log(`${label} → 含 checkJs=${r.padEnd(8)} 剥掉=${r2}`);
  if (process.env.DUMP) {
    console.log(`    [HTTP] ${LOG.splice(0).join(' ; ')}`);
    for (const t of ctx.trace.tail(8)) {
      console.log(`    [含] ${t.stage} rule=${String(t.rule ?? '').slice(0, 24)} err=${String(t.error ?? '').slice(0, 90)} out=${String(t.output ?? '').slice(0, 60)}`);
    }
  }
}
process.exit(0);
