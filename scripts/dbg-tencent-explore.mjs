/**
 * 腾讯漫画 explore 直连探测：home（拉分类）→ category（首个分类拉内容）。
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine.ts';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source.ts';
import {
  createHttpClient,
  createTraceSink,
  createVariableStore,
  createMemoryKeyValueStore,
} from '../packages/core/src/index.ts';

const raw = JSON.parse(readFileSync('data/sources/book-482/https___ac.qq.com.json', 'utf-8'));
const c = compileBookSource(raw);
console.log('compile ok:', c.ok, c.issues?.slice(0, 3));

const engine = new LegadoEngine();
const LOG = [];
const mk = () => ({
  reqId: 'tx', sourceId: 'tx', signal: AbortSignal.timeout(60000),
  http: (() => {
    const real = createHttpClient();
    return {
      async request(url, opts) {
        const r = await real.request(url, opts);
        LOG.push(`${String(url).slice(0, 80)} → ${r.status} ${typeof r.body === 'string' ? r.body.length : 'bin'}`);
        return r;
      },
    };
  })(),
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
});

const home = await engine.home(c.rule, { action: 'home' }, mk());
console.log('home items =', home.items.length, '| filters =', JSON.stringify(home.filters?.[0]?.options?.slice(0, 3)));

const first = home.filters?.[0]?.options?.[0];
if (first) {
  const ctx = mk();
  const cat = await engine.category(c.rule, { action: 'category', filters: { explore: first.value } }, ctx);
  console.log(`category「${first.name}」 items =`, cat.items.length);
  for (const it of cat.items.slice(0, 3)) console.log('  -', it.title, '|', it.subtitle, '|', it.payload.bookUrl);
  if (!cat.items.length) { console.log('  [HTTP]', LOG.splice(0).join(' ; ')); for (const t of ctx.trace.tail(12)) console.log('  [trace]', t.stage, '|', String(t.rule ?? '').slice(0, 50), '| err=', String(t.error ?? '').slice(0, 90), '| out=', String(t.output ?? '').slice(0, 60)); }
  else LOG.length = 0;
}
