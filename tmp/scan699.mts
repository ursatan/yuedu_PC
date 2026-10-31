import { createHttpClient } from '../packages/core/src/index.ts';

const list = await (await fetch('http://127.0.0.1:3415/api/sources')).json();
const http = createHttpClient();
let found = 0;
for (const s of list.sources.slice(0, 40)) {
  const d = await (await fetch('http://127.0.0.1:3415/api/sources/' + encodeURIComponent(s.id))).json();
  const u = String((d.raw ?? {}).bookSourceUrl ?? (d.raw ?? {}).sourceUrl ?? '');
  if (!u) continue;
  try {
    const r = await http.request(u, { timeout: 8000 });
    if (r.redirects?.length) {
      found++;
      console.log('★', s.name, u, '→', r.status, r.url);
      for (const h of r.redirects) console.log('    ', h.status, h.url, '→', h.target);
      if (found >= 3) break;
    }
  } catch {
    /* 忽略 */
  }
}
console.log('带重定向的源:', found);
