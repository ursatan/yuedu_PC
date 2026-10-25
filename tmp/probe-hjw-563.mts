import fs from 'node:fs';
import path from 'node:path';
import { LegadoEngine } from '../packages/engine-legado/src/index';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore, createWorkerSandboxPool } from '../packages/core/src/index';
const here = 'packages/engine-legado/src/__tests__';
const PAGE = fs.readFileSync(path.join(here, 'fixtures/hj-rank-allvisit-1.html'), 'utf8');
const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/hj-source.json'), 'utf8'));
console.log('jsLib 长度 =', String(raw.jsLib ?? '').length, '| 有 org.jsoup =', /org\.jsoup/.test(String(raw.jsLib ?? '')));
console.log('bookList =', String(raw.ruleBookInfo ?? '').slice(0, 0), JSON.stringify(raw.exploreUrl ?? '').slice(0, 120));
const http = { async request(url: string) { if (url.includes('huangjinwu.org')) return { status: 200, headers: {}, body: PAGE, url }; throw new Error('no mock'); } };
const engine = new LegadoEngine();
const r = engine.compile(raw);
console.log('compile ok =', r.ok);
const pool = createWorkerSandboxPool({ size: 1 });
const ctx = { reqId: 't', sourceId: 'src', signal: new AbortController().signal, http, sandbox: pool, trace: createTraceSink(), variables: createVariableStore(), storage: createMemoryKeyValueStore() };
try {
  const out = await engine.category(r.rule!, { action: 'category', page: 1, filters: { explore: '/rank/allvisit/{{page}}.html' } }, ctx as never);
  console.log('items =', out.items.length, 'hint =', JSON.stringify(out.hint ?? ''));
  console.log('trace =', JSON.stringify(ctx.trace.all().slice(0, 6), null, 1).slice(0, 1500));
} catch (e) {
  console.log('THROW', (e as Error).message.slice(0, 300));
  console.log('trace =', JSON.stringify(ctx.trace.all().slice(0, 8), null, 1).slice(0, 2000));
}
