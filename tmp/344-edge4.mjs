import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
// 本地 HTTP 服务 host 页（真 origin）
const hostHtml = readFileSync('tmp/344-host2.html','utf-8');
const srv = createServer((req,res)=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(hostHtml);}).listen(8899);
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9336;
const proc = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
async function waitCdp(){for(let i=0;i<40;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/json/version`,{signal:AbortSignal.timeout(800)});if(r.ok)return true;}catch{}await sleep(300);}return false;}
try {
  if(!(await waitCdp())){console.log('CDP 未就绪');process.exit(1);}
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find(t=>t.type==='page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id=0; const send=(m,p)=>ws.send(JSON.stringify({id:++id,method:m,params:p}));
  const resp=[], fails=[];
  ws.addEventListener('message',(ev)=>{const m=JSON.parse(ev.data);
    if(m.method==='Network.responseReceived' && /LoadImage/.test(m.params.response.url)) resp.push(m.params.response.status);
    if(m.method==='Network.loadingFailed') fails.push(m.params.errorText+':'+(m.params.blockedReason||''));
  });
  await new Promise(r=>ws.addEventListener('open',r));
  send('Network.enable'); send('Page.enable');
  send('Page.navigate',{url:'http://127.0.0.1:8899/'});
  await sleep(9000);
  console.log('LoadImage 响应:', resp.length, '状态分布:', JSON.stringify(resp.reduce((a,s)=>{a[s]=(a[s]||0)+1;return a;},{})));
  console.log('loadingFailed 数:', fails.length);
  console.log('前 5 个失败原因:', JSON.stringify(fails.slice(0,5)));
} finally { proc.kill(); srv.close(); }
