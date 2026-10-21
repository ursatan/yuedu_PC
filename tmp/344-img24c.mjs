// 24系列图片：同会话「先抓页拿URL（页内 base64）→ 立即取图」，验证是否会话绑定
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ACC='image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';
const PAGE='https://www.24ao.cc/Articles/Content/3536.html';
const p = await fetch(PAGE, { headers: { 'user-agent': UA, referer: 'https://www.24ao.cc/' }, redirect: 'follow' });
const html = await p.text();
const sc = (p.headers.getSetCookie?.() ?? []).map((s)=>s.split(';')[0]).join('; ');
const m = html.match(/id=["']imgData["']\s+value=["']([^"']*)["']/i);
if (!m) { console.log('imgData 未找到; html len', html.length); process.exit(0); }
const first = m[1].split('|')[0];
const path = Buffer.from(first, 'base64').toString('utf-8');
console.log('解码图片路径:', path);
const U = 'https://www.24ao.cc' + path;
console.log('page status', p.status, 'cookie', sc.slice(0,60));
for (const [label, extra] of [
  ['裸取', {}],
  ['+referer', { referer: PAGE }],
  ['+referer+cookie', { referer: PAGE, ...(sc?{cookie:sc}:{}) }],
  ['+referer+cookie+accept', { referer: PAGE, ...(sc?{cookie:sc}:{}) , accept: ACC }],
  ['+referer+cookie+secfetch', { referer: PAGE, ...(sc?{cookie:sc}:{}), accept: ACC, 'sec-fetch-dest':'image','sec-fetch-mode':'no-cors','sec-fetch-site':'same-origin' }],
]) {
  try {
    const r = await fetch(U, { headers: { 'user-agent': UA, ...extra } });
    const b = await r.arrayBuffer();
    console.log(`[${label}] ${r.status} ${r.headers.get('content-type')} ${b.byteLength}B`);
  } catch(e){ console.log(`[${label}] ERR ${e.message}`); }
}
