/** 手工复现第二页接口：逐项加头，看 403 到底缺什么（或 payload 已过期） */
import crypto from 'node:crypto';

const KEY = 'I6bWc9iRWbpZsxaWrAqah8XLy7N4Lv4W';
const IV = '1337325401748205';
const enc = (() => {
  const c = crypto.createCipheriv('aes-256-cbc', Buffer.from(KEY, 'utf-8'), Buffer.from(IV, 'utf-8'));
  return Buffer.concat([c.update('{"id":"U8JF","page":2}', 'utf-8'), c.final()]).toString('base64');
})();
console.log('payload =', enc);

const jar = new Map<string, string>();
const cookiesHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
const remember = (r: Response) => {
  for (const sc of r.headers.getSetCookie?.() ?? []) {
    const p = (sc.split(';')[0] ?? '').trim();
    const i = p.indexOf('=');
    if (i > 0) jar.set(p.slice(0, i), p.slice(i + 1));
  }
};

// ① 先拿书页（拿 Cookie + 可能的 token）
const page = await fetch('https://www.uushuk.com/book/U8JF.html', { signal: AbortSignal.timeout(20_000) });
remember(page);
const html = await page.text();
console.log('书页', page.status, 'cookies =', JSON.stringify([...jar.keys()]));
const m = /name="_t"\s+value="([0-9a-fA-F]+)"/.exec(html);
console.log('页面 _t =', m?.[1] ?? '(无)');

const url = 'https://www.uushuk.com/index.php?action=loadChapterPage';
const tries: Array<[string, Record<string, string>]> = [
  ['只有 Content-Type+Referer（源现在的形态）', { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Referer: 'https://www.uushuk.com/book/U8JF.html' }],
  ['+X-Requested-With', { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Referer: 'https://www.uushuk.com/book/U8JF.html', 'X-Requested-With': 'XMLHttpRequest' }],
  ['+Cookie+X-Requested-With', { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Referer: 'https://www.uushuk.com/book/U8JF.html', 'X-Requested-With': 'XMLHttpRequest', Cookie: cookiesHeader() }],
  ['+Origin+UA', { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Referer: 'https://www.uushuk.com/book/U8JF.html', Origin: 'https://www.uushuk.com', 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36', 'X-Requested-With': 'XMLHttpRequest', Cookie: cookiesHeader() }],
];
for (const [label, headers] of tries) {
  const r = await fetch(url, { method: 'POST', headers, body: `data=${encodeURIComponent(enc)}`, signal: AbortSignal.timeout(20_000) });
  const t = await r.text();
  console.log(`${label} → ${r.status} ${t.slice(0, 120)}`);
}
