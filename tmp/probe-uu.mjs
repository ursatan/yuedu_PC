const APP='http://127.0.0.1:3818', SRC='https___www.uushuk.com';
const post=async(p,b)=>(await fetch(APP+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)})).json();
const sr=await post('/api/run',{sourceId:SRC,action:'search',keyword:'我'});
console.log('search:', sr.error ?? 'ok', 'items=', (sr.items||[]).length);
const b=(sr.items||[])[0];
if(!b){process.exit(0);}
const bookUrl=b.payload?.bookUrl??b.bookUrl;
console.log('book:', b.title, '|', String(bookUrl).slice(0,90));
const t0=Date.now();
const dt=await post('/api/run',{sourceId:SRC,action:'detail',id:bookUrl});
const chs=dt.chapters||dt.result?.chapters||[];
console.log('detail:', dt.error ?? 'ok', (Date.now()-t0)+'ms', 'chapters=', chs.length);
const s=await (await fetch(APP+'/api/sources/'+SRC)).json();
const raw=s.raw??s;
console.log('ruleToc:', JSON.stringify(raw.ruleToc).slice(0,400));
