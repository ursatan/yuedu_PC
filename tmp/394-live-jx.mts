import { resolveMediaPage } from 'F:/yuedu_PC/apps/server/src/media-resolve';
import { createHttpClient } from '@yuedu/core';

const http = createHttpClient();
const code =
  'age_95baVblsyuHJ%2B6tNfBVmp40so2ax%2FgXzTo2Cwo4ZyRKSlnl3neajaQ3%2B7NVEU8mk6nULz8gigAl0mRjR5yKBI4JO7Lq0%2BFqEfa62%2B0EqfMqQH7MyhlV4BwHv';
const r = await resolveMediaPage(
  {
    url: 'https://jx.ejtsyc.com:8443/m3u8/?url=' + code,
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    },
    timeoutMs: 20000,
  },
  (u, o) => http.request(u, { ...o, responseType: 'text' as const }),
);
console.log(
  JSON.stringify({ ok: r.ok, kind: r.kind, url: r.url.slice(0, 90), format: r.format, reason: r.reason }, null, 1),
);
process.exit(0);
