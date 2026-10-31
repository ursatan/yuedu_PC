import { createHttpClient } from '../packages/core/src/index.ts';
const http = createHttpClient();
for (const u of ['http://www.24ao.cc/Articles', 'http://www.qq.com']) {
  try {
    const r = await http.request(u, { timeout: 20000 });
    console.log(u, '→', r.status, r.url);
    for (const h of r.redirects ?? []) console.log('   hop', h.status, h.url, '→', h.target, '| raw location:', JSON.stringify(h.location).slice(0, 80));
    if (!r.redirects?.length) console.log('   (无重定向)');
  } catch (e) {
    console.log(u, 'ERR', String(e).slice(0, 120));
  }
}
