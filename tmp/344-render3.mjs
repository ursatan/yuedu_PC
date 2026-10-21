import { writeFileSync } from 'node:fs';
const BASE='http://127.0.0.1:3000', SID='https___www.24ao.cc_';
const cat=await (await fetch(`${BASE}/api/run`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sourceId:SID,action:'category',page:1})})).json();
const r=await (await fetch(`${BASE}/api/run`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sourceId:SID,action:'content',id:JSON.stringify(cat.items[0].payload)})})).json();
const base=r.htmlBaseUrl;
// 探针：用 Image() 加载第一张，报告 onload/onerror；再用 fetch(no-cors) 试
const probe = `<script>(function(){
var u='https://www.24ao.cc'+atob("L0xvYWRJbWFnZS5hc2h4L1FmNlh1TDIwb3Y2NHZMQzJ0S0wtNC1IajUtRGhfdWZpNk9QbTRlTG81LVRoNC1QaDUtamk1LWJqNk9IaDZPTF9wclN6b2EyZDVvazBiMjMzMzI0MGVjMi5qcGc=");
var im=new Image();
im.onload=function(){parent.postMessage({probe:u,res:'LOAD ok '+im.naturalWidth},"*");};
im.onerror=function(){parent.postMessage({probe:u,res:'LOAD err'},"*");};
im.src=u;
fetch(u,{mode:'no-cors'}).then(function(x){parent.postMessage({probe:u,res:'fetch type='+x.type+' status='+x.status},'*');}).catch(function(e){parent.postMessage({probe:u,res:'fetch err '+e.message},'*');});
setTimeout(function(){parent.postMessage({probe:u,res:'final nw='+im.naturalWidth},'*');},4000);
})();<\/script>`;
const shell='<!doctype html><html><head><meta charset="utf-8"><base href="'+base+'"></head><body>'+r.html+probe+'</body></html>';
const host='<!doctype html><html><body><iframe sandbox="allow-scripts allow-popups allow-forms allow-presentation" srcdoc="'+shell.replace(/&/g,'&amp;').replace(/"/g,'&quot;')+'" style="width:600px;height:800px"></iframe><script>window.addEventListener("message",function(e){if(e.data&&e.data.res)console.log("P:"+JSON.stringify(e.data));});<\/script></body></html>';
writeFileSync('tmp/344-host3.html',host,'utf-8');
console.log('ok');
