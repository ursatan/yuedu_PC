import { createHttpClient } from '../packages/core/src/net/index';
const UA = 'Mozilla/5.0 (compatible; EngineHub/0.1)';
const u = 'https://qyyuapi.com/sy/js/包子漫画/jsLib.js';
const c = createHttpClient({});
for (let i = 1; i <= 2; i++) {
  const t0 = Date.now();
  try {
    const r = await c.request(u, { method: 'GET', headers: { 'User-Agent': UA }, timeout: 25_000 });
    const b = typeof r.body === 'string' ? r.body : Buffer.from(r.body ?? []).toString('utf-8');
    console.log('engine-http', i, r.status, Date.now() - t0 + 'ms', 'len=' + b.length);
  } catch (e) {
    console.log('engine-http', i, 'ERR', Date.now() - t0 + 'ms', String(e instanceof Error ? e.message : e).slice(0, 60));
  }
}
