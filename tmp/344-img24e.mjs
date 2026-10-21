const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ACC='image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';
const PAGE='https://www.24ao.cc/Articles/Content/3536.html';
async function harvest(){
  const p=await fetch(PAGE,{headers:{'user-agent':UA,referer:'https://www.24ao.cc/'},redirect:'follow'});
  const html=await p.text();
  const sc=(p.headers.getSetCookie?.()??[]).map(s=>s.split(';')[0]).join('; ');
  const m=html.match(/id=["']imgData["']\s+value=["']([^"']*)["']/i);
  const path=Buffer.from(m[1].split('|')[0],'base64').toString('utf-8');
  return {url:'https://www.24ao.cc'+path, ck:sc, html};
}
// 立即取（同次抓页）
let {url,ck}=await harvest();
const t0=Date.now();
for (const delay of [0, 5000, 15000]) {
  if (delay) await new Promise(r=>setTimeout(r,delay-(Date.now()-t0)));
  const r=await fetch(url,{headers:{'user-agent':UA,Accept:ACC,referer:PAGE,...(ck?{cookie:ck}:{})}});
  const b=await r.arrayBuffer();
  console.log(`t+${Date.now()-t0}ms ${r.status} ${r.headers.get('content-type')} ${b.byteLength}B urlTail=${url.slice(-24)}`);
}
// 重新抓页 → 新 url，再试
const h2=await harvest();
const r2=await fetch(h2.url,{headers:{'user-agent':UA,Accept:ACC,referer:PAGE,...(h2.ck?{cookie:h2.ck}:{})}});
console.log(`新页新url ${r2.status} ${r2.headers.get('content-type')} ${(await r2.arrayBuffer()).byteLength}B 是否同url=${h2.url===url}`);
