const B='http://127.0.0.1:3419';
const post=(p,b)=>fetch(B+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(r=>r.json());
const j=await post('/api/remote-browser/open',{sourceId:'fp',url:'https://example.com/'});
await new Promise(r=>setTimeout(r,1200));
const page=`data:text/html,<body><input type=file id=f style="font-size:40px;width:400px;height:60px" onchange="document.title=this.files[0]?this.files[0].name:'none'"></body>`;
await post('/api/remote-browser/input',{id:j.id,ev:{kind:'goto',url:page}});
await new Promise(r=>setTimeout(r,1200));
await post('/api/remote-browser/input',{id:j.id,ev:{kind:'click',x:120,y:40}});
await new Promise(r=>setTimeout(r,900));
const f=await (await fetch(B+'/api/remote-browser/frame?id='+j.id)).json();
console.log('filePick =',f.filePick);
if(f.filePick){
  const up=await post('/api/remote-browser/upload',{id:j.id,name:'probe.txt',data:Buffer.from('hello').toString('base64')});
  console.log('upload ok',up.ok,up.error||'');
  await new Promise(r=>setTimeout(r,600));
}
await post('/api/remote-browser/close',{id:j.id});
