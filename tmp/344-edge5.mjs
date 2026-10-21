import { setTimeout as sleep } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
const hostHtml = readFileSync('tmp/344-host3.html','utf-8');
const srv = createServer((q,s)=>{s.writeHead(200,{'content-type':'text/html; charset=utf-8'});s.end(hostHtml);}).listen(8898);
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'; const PORT=9337;
const proc=spawn(EDGE,['--headless=new',`--remote-debugging-port=${PORT}`,'--no-first-run','--disable-gpu','about:blank'],{stdio:'ignore'});
async function waitCdp(){for(let i=0;i<40;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/json/version`,{signal:AbortSignal.timeout(800)});if(r.ok)return true;}catch{}await sleep(300);}return false;}
try{
 if(!(await waitCdp())){console.log('CDP 未就绪');process.exit(1);}
 const list=await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
 const page=list.find(t=>t.type==='page');
 const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0;
 const send=(m,p)=>ws.send(JSON.stringify({id:++id,method:m,params:p}));
 const got=[];
 ws.addEventListener('message',(ev)=>{const m=JSON.parse(ev.data);
   if(m.method==='Runtime.consoleAPICalled'){const t=(m.params.args||[]).map(a=>a.value??'').join(' '); if(t.startsWith('P:'))got.push(t);}
 });
 await new Promise(r=>ws.addEventListener('open',r));
 send('Runtime.enable'); send('Page.enable');
 send('Page.navigate',{url:'http://127.0.0.1:8898/'});
 await sleep(9000);
 got.forEach(g=>console.log(g));
 if(!got.length) console.log('(无 P: 输出)');
} finally { proc.kill(); srv.close(); }
