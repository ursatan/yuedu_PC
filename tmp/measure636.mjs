const BASE = 'https://qyyuapi.com/sy/js/包子漫画/';
const files = ['searchUrl.js', 'de.js', 'loginUrl.js'];
const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36';
const t = async (label, url, method) => {
  const t0 = Date.now();
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), 25000);
  try {
    const r = await fetch(url, { method, headers: { 'user-agent': UA }, signal: ac.signal });
    const body = method === 'HEAD' ? '' : await r.text();
    const etag = r.headers.get('etag') ?? '-';
    console.log(`${label}/${method}`.padEnd(22), r.status, (Date.now() - t0 + 'ms').padEnd(9), 'len=' + body.length, 'etag=' + String(etag).slice(0, 24));
  } catch (e) {
    console.log(`${label}/${method}`.padEnd(22), 'ERR', (Date.now() - t0 + 'ms').padEnd(9), String(e.cause?.code || e.message).slice(0, 30));
  }
  clearTimeout(tm);
};
for (const f of files) {
  for (let i = 1; i <= 2; i++) {
    await t(f + '#' + i, BASE + f, 'HEAD');
    await t(f + '#' + i, BASE + f, 'GET');
  }
}
