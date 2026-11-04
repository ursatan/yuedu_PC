/**
 * `#767` 速读谷直连计时：搜索 → 详情页 → 目录页（第 1/2/3 页），逐请求 TTFB / 总时长 / 字节。
 * 用法：node tmp/probe767-direct.mjs [keyword]
 */
import https from 'node:https';
import zlib from 'node:zlib';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const KEY = process.argv[2] ?? '灵境行者';

function timed(url, opts = {}) {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    const ms = () => Number(process.hrtime.bigint() - t0) / 1e6;
    const req = https.get(url, {
      headers: { 'User-Agent': UA, 'Accept-Encoding': 'gzip, deflate', ...(opts.headers ?? {}) },
      timeout: 60000,
    }, (res) => {
      const ttfb = ms();
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '');
        try {
          if (enc.includes('gzip')) buf = zlib.gunzipSync(buf);
          else if (enc.includes('deflate')) buf = zlib.inflateSync(buf);
        } catch { /* ignore */ }
        resolve({
          url, status: res.statusCode, ttfbMs: Math.round(ttfb), totalMs: Math.round(ms()),
          bytes: buf.length, headers: res.headers, body: buf.toString('utf8'),
        });
      });
    });
    req.on('timeout', () => req.destroy(new Error('TIMEOUT')));
    req.on('error', (e) => resolve({ url, status: 0, ttfbMs: -1, totalMs: Math.round(ms()), bytes: 0, error: String(e.message), body: '' }));
  });
}

function countChapters(html) {
  // 与源规则一致：#list ul li 里的 a
  const list = /<div[^>]+id=["']list["'][^>]*>([\s\S]*?)<\/div>/i.exec(html)?.[1] ?? '';
  return (list.match(/<li[\s>]/gi) ?? []).length;
}
function pagesLinks(html) {
  const out = [];
  const re = /<a[^>]*class=["'][^"']*\bgr\b[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([^<]*)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) out.push({ href: m[1], text: m[2].trim().slice(0, 12) });
  return out;
}

const search = `https://www.suduguu.com/i/sor.aspx?key=${encodeURIComponent(KEY)}`;
const s = await timed(search);
console.log(`SEARCH status=${s.status} ttfb=${s.ttfbMs}ms total=${s.totalMs}ms bytes=${s.bytes} enc=${s.headers?.['content-encoding'] ?? '-'} err=${s.error ?? '-'}`);
const bookHref = [...s.body.matchAll(/<h3[^>]*>\s*<a[^>]*href=["']([^"']+)["']/gi)]
  .map((m) => m[1])
  .find((h) => h && !h.startsWith('javascript'));
console.log(`BOOK_HREF=${bookHref ?? '(none)'}`);
if (!bookHref) process.exit(1);
const bookUrl = new URL(bookHref, 'https://www.suduguu.com/').toString();

const d = await timed(bookUrl);
console.log(`DETAIL status=${d.status} ttfb=${d.ttfbMs}ms total=${d.totalMs}ms bytes=${d.bytes} chaptersP1=${countChapters(d.body)} links=${JSON.stringify(pagesLinks(d.body))}`);

const links = pagesLinks(d.body);
const seen = new Set([bookUrl]);
const queue = links.map((l) => new URL(l.href, bookUrl).toString()).filter((u) => !seen.has(u));
for (const u of queue.slice(0, 3)) {
  seen.add(u);
  const p = await timed(u);
  console.log(`PAGE status=${p.status} ttfb=${p.ttfbMs}ms total=${p.totalMs}ms bytes=${p.bytes} chapters=${countChapters(p.body)} url=${u} links=${JSON.stringify(pagesLinks(p.body))}`);
  const nexts = pagesLinks(p.body).map((l) => new URL(l.href, u).toString()).filter((x) => !seen.has(x));
  for (const n of nexts.slice(0, 1)) { seen.add(n); queue.push(n); }
}
