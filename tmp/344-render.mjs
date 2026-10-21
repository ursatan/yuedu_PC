// 真浏览器（Edge headless via CDP）：渲染真 buildHtmlDoc 产物（含 <base> + script），检查 img 是否加载
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

// 1) 从服务端取真内容 html
const BASE = 'http://127.0.0.1:3000';
const SID = 'https___www.24ao.cc_';
const cat = await (await fetch(`${BASE}/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sourceId: SID, action: 'category', page: 1 }) })).json();
const it = cat.items[0];
const r = await (await fetch(`${BASE}/api/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sourceId: SID, action: 'content', id: JSON.stringify(it.payload) }) })).json();
const rawHtml = r.html;
const base = r.htmlBaseUrl;
console.log('html len', rawHtml.length, 'base', base);

// 2) 拼壳（简化：只补 <base> + 一个把结果 postMessage 出来的脚本）
const shell = '<!doctype html><html><head><meta charset="utf-8"><base href="'+base+'"></head><body>'
  + rawHtml
  + '<script>(function(){setTimeout(function(){var im=document.querySelectorAll("img");var out=[];for(var i=0;i<im.length;i++){out.push({src:im[i].getAttribute("src"),w:im[i].naturalWidth,h:im[i].naturalHeight});}parent.postMessage({imgs:out, boxText:document.getElementById("box")?document.getElementById("box").innerText:"(no box)"},"*");},2500);})();<\/script>'
  + '</body></html>';
writeFileSync('tmp/344-shell.html', shell, 'utf-8');

// 3) 用 Edge headless 打开一个本地页（含 sandbox iframe srcdoc）
const host = '<!doctype html><html><body><iframe sandbox="allow-scripts allow-popups allow-forms allow-presentation" srcdoc="'
  + shell.replace(/&/g,'&amp;').replace(/"/g,'&quot;')
  + '" style="width:600px;height:800px"></iframe>'
  + '<script>window.addEventListener("message",function(e){if(e.data&&e.data.imgs){console.log("RESULT:"+JSON.stringify(e.data));}});<\/script></body></html>';
writeFileSync('tmp/344-host.html', host, 'utf-8');
console.log('wrote tmp/344-host.html');
