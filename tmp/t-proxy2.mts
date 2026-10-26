import { createHttpClient } from '../packages/core/src/net/index';
import { applySystemProxy } from '../packages/core/src/net/system-proxy';
const u = 'https://qyyuapi.com/sy/js/包子漫画/jsLib.js';
const UA = 'Mozilla/5.0 (compatible; EngineHub/0.1)';
const c = createHttpClient({});
async function run(label: string) {
  const t0 = Date.now();
  try {
    const r = await c.request(u, { method: 'GET', headers: { 'User-Agent': UA }, timeout: 20_000 });
    const b = typeof r.body === 'string' ? r.body : Buffer.from(r.body ?? []).toString('utf-8');
    console.log(label, r.status, Date.now() - t0 + 'ms', 'len=' + b.length);
  } catch (e) {
    console.log(label, 'ERR', Date.now() - t0 + 'ms', String((e as Error).message).slice(0, 50));
  }
}
await run('direct   ');
applySystemProxy(true, 'http://127.0.0.1:54083');
await run('via-proxy');
applySystemProxy(false, '');
await run('back     ');
