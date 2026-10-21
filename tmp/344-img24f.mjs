const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ACC='image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';
const PAGE='https://www.24ao.cc/Articles/Content/3536.html';
const p=await fetch(PAGE,{headers:{'user-agent':UA,referer:'https://www.24ao.cc/'},redirect:'follow'});
const html=await p.text();
const sc=(p.headers.getSetCookie?.()??[]).map(s=>s.split(';')[0]).join('; ');
const path=Buffer.from(html.match(/id=["']imgData["']\s+value=["']([^"']*)["']/i)[1].split('|')[0],'base64').toString('utf-8');
const U='https://www.24ao.cc'+path;
console.log('cookie=',sc);
for (const [l,h] of [
  ['accept+referer (无cookie)', {Accept:ACC,referer:PAGE}],
  ['accept+referer+cookie', {Accept:ACC,referer:PAGE,...(sc?{cookie:sc}:{})}],
  ['accept+cookie (无referer)', {Accept:ACC,...(sc?{cookie:sc}:{})}],
  ['accept only', {Accept:ACC}],
]) { const r=await fetch(U,{headers:{'user-agent':UA,...h}}); const b=await r.arrayBuffer(); console.log(`${l.padEnd(34)} ${r.status} ${b.byteLength}B`); }
