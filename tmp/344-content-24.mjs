// 24凸凹吧 content：用真 category 结果的 payload 当 id（对齐前端传参）
const BASE = 'http://127.0.0.1:3000';
const SID = 'https___www.24ao.cc_';
const cat = await (await fetch(`${BASE}/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sourceId: SID, action: 'category', page: 1 }) })).json();
const it = cat.items?.[0];
console.log('item:', JSON.stringify({ title: it.title, link: it.payload.link, hasDesc: !!it.payload.description, descLen: String(it.payload.description||'').length, type: it.payload.type }));
const idArg = JSON.stringify(it.payload);
const r = await (await fetch(`${BASE}/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sourceId: SID, action: 'content', id: idArg }) })).json();
console.log('content keys:', Object.keys(r).join(','));
console.log('err:', r.error, r.detail?.input ?? '');
console.log('html len:', (r.html||'').length, 'paragraphs:', (r.paragraphs||[]).length);
console.log('html head:', JSON.stringify(String(r.html||'').slice(0, 500)));
if (r.paragraphs?.length) console.log('para[0..2]:', JSON.stringify(r.paragraphs.slice(0,3)));
