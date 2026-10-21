const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ACC='image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';
const PAGE='https://www.24ao.cc/Articles/Content/3536.html';
async function harvest(){
  const p=await fetch(PAGE,{headers:{'user-agent':UA,referer:'https://www.24ao.cc/'},redirect:'follow'});
  const html=await p.text();
  const sc=(p.headers.getSetCookie?.()??[]).map(s=>s.split(';')[0]).join('; ');
  const path=Buffer.from(html.match(/id=["']imgData["']\s+value=["']([^"']*)["']/i)[1].split('|')[0],'base64').toString('utf-8');
  return {url:'https://www.24ao.cc'+path, ck:sc};
}
const {url,ck}=await harvest();
console.log('harvested tail:', url.slice(-24));
async function chk(label, headers){ const r=await fetch(url,{headers:{'user-agent':UA,...headers}}); const b=await r.arrayBuffer(); console.log(`${label.padEnd(20)} ${r.status} ${b.byteLength}B`); }
await chk('t+0 accept', {Accept:ACC});
for (const w of [30000, 60000]) { await new Promise(r=>setTimeout(r,w)); await chk(`t+${(w/1000)}s accept`, {Accept:ACC}); }
// 不同 UA 试（换 UA 是否会失效）
await chk('换UA', {Accept:ACC,'user-agent':'Mozilla/5.0 (Linux; Android 14) Chrome/128 Mobile'});
