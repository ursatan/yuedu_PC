// 封面 URL（来自 category 结果，经 ruleImage=img@data-original）—— 走 /api/proxy 能否 200
const BASE='http://127.0.0.1:3000', SID='https___www.24ao.cc_';
const cat=await (await fetch(`${BASE}/api/run`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sourceId:SID,action:'category',page:1})})).json();
const cover=cat.items[0].cover;
console.log('cover:', cover.slice(0,60), '...', cover.slice(-24));
// 直接取
const r1=await fetch(cover,{headers:{'user-agent':'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126 Mobile','Accept':'*/*'}});
console.log('proxy风格直取:', r1.status, r1.headers.get('content-type'), (await r1.arrayBuffer()).byteLength+'B');
// 走 /api/proxy
const r2=await fetch(`${BASE}/api/proxy?u=${encodeURIComponent(cover)}&sid=${encodeURIComponent(SID)}`);
console.log('经/api/proxy:', r2.status, r2.headers.get('content-type'), (await r2.arrayBuffer()).byteLength+'B');
