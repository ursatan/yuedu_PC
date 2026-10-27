const APP='http://127.0.0.1:3818';
const id='https___www.suduguu.com_';
const post=async(p,b)=>{const r=await fetch(APP+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});return {s:r.status,t:await r.text()};};

const before=await (await fetch(APP+'/api/sources')).json();
console.log('删除前 total=', before.total, 'trash=', before.trash.length);

const d=await post('/api/sources/delete',{id});
console.log('删除 →', d.s, d.t.slice(0,90));

const mid=await (await fetch(APP+'/api/sources')).json();
const gone=!mid.sources.some(s=>s.id===id);
const inTrash=mid.trash.some(t=>t.id===id);
console.log('从列表消失:', gone, '| 进回收站:', inTrash, '| total=', mid.total);

const r=await post('/api/sources/restore-removed',{ids:[id]});
console.log('恢复 →', r.s, r.t.slice(0,90));
const aft=await (await fetch(APP+'/api/sources')).json();
const back=aft.sources.find(s=>s.id===id);
console.log('恢复后回到列表:', !!back, '| 名字:', back?.name, '| 备注还在:', String(back?.comment||'').includes('651'));
