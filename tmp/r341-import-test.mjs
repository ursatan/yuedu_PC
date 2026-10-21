import http from 'node:http';
function post(path, body) {
  return new Promise((resolve) => {
    const data = JSON.stringify(body);
    const r = http.request({ host:'127.0.0.1', port:3000, path, method:'POST',
      headers:{'content-type':'application/json','content-length':Buffer.byteLength(data)} },
      (res)=>{ let t=''; res.on('data',c=>t+=c); res.on('end',()=>{ try{resolve({status:res.statusCode,body:JSON.parse(t)});}catch{resolve({status:res.statusCode,body:{__raw:t.slice(0,400)}});} }); });
    r.on('error',e=>resolve({status:0,body:{__raw:String(e.message)}}));
    r.setTimeout(60000,()=>r.destroy(new Error('timeout')));
    r.write(data); r.end();
  });
}
const urls = [
  'https://www.yckceo.com/yuedu/shuyuan/json/id/7929.json',
  'https://qyyuapi.com/sy/hx/V3.1.json',
  'https://qyyuapi.com/dy/hx/V2.1.d.json',
];
for (const u of urls) {
  const r = await post('/api/sources/import', { url: u });
  console.log(`\n${u}\n  status=${r.status} body=${JSON.stringify(r.body).slice(0,300)}`);
}
