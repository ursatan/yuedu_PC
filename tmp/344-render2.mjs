import { writeFileSync } from 'node:fs';
const BASE = 'http://127.0.0.1:3000';
const SID = 'https___www.24ao.cc_';
const cat = await (await fetch(`${BASE}/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sourceId: SID, action: 'category', page: 1 }) })).json();
const it = cat.items[0];
const r = await (await fetch(`${BASE}/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sourceId: SID, action: 'content', id: JSON.stringify(it.payload) }) })).json();
const rawHtml = r.html, base = r.htmlBaseUrl;
// 探针：记录 baseURI、img.src（解析后）、错误数、currentSrc
const probe = '<script>(function(){setTimeout(function(){var im=document.querySelectorAll("img");var out=[];for(var i=0;i<Math.min(im.length,3);i++){out.push({attr:im[i].getAttribute("src"),prop:im[i].src,cur:im[i].currentSrc,w:im[i].naturalWidth});}parent.postMessage({baseURI:document.baseURI,imgs:out,err:window.__imgErr||0},"*");},3000);window.__imgErr=0;window.addEventListener("error",function(e){if(e.target&&e.target.tagName==="IMG")window.__imgErr++;},true);})();<\/script>';
const shell = '<!doctype html><html><head><meta charset="utf-8"><base href="'+base+'"></head><body>'+rawHtml+probe+'</body></html>';
const host = '<!doctype html><html><body><iframe sandbox="allow-scripts allow-popups allow-forms allow-presentation" srcdoc="'+shell.replace(/&/g,'&amp;').replace(/"/g,'&quot;')+'" style="width:600px;height:800px"></iframe><script>window.addEventListener("message",function(e){if(e.data&&e.data.baseURI)console.log("RESULT:"+JSON.stringify(e.data));});<\/script></body></html>';
writeFileSync('tmp/344-host2.html', host, 'utf-8');
console.log('wrote; base=', base);
