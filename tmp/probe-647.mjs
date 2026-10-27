const APP='http://127.0.0.1:3818';
const longId='_'.repeat(120)+'2026_5_2_16_30';
const j=await (await fetch(APP+'/api/sources')).json();
const arr=Array.isArray(j)?j:(j.sources||[]);
const real=arr.find(s=>String(s.name||'').includes('木里聚合'));
console.log('真实源 id 长度:', real? String(real.id).length : '未找到', '| id 前 40:', String(real?.id).slice(0,40));

// ① 路径版（旧）：长 id 应 414/400
const r1=await fetch(APP+'/api/sources/'+encodeURIComponent(longId),{method:'DELETE'});
console.log('① 路径版 DELETE 长id →', r1.status);

// ② body 版（新）：同样长 id，应走到业务层（404 = 路由通了但没这个源）
const r2=await fetch(APP+'/api/sources/delete',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:longId})});
console.log('② body 版 POST /sources/delete 长id →', r2.status, (await r2.text()).slice(0,80));
