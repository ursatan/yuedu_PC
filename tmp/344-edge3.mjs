import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9335;
const proc = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
async function waitCdp(){for(let i=0;i<40;i++){try{const r=await fetch(`http://127.0.0.1:${PORT}/json/version`,{signal:AbortSignal.timeout(800)});if(r.ok)return true;}catch{}await sleep(300);}return false;}
try {
  if(!(await waitCdp())){console.log('CDP 未就绪');process.exit(1);}
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find(t=>t.type==='page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id=0; const send=(m,p)=>ws.send(JSON.stringify({id:++id,method:m,params:p}));
  const resp = [];
  ws.addEventListener('message',(ev)=>{const m=JSON.parse(ev.data);
    if(m.method==='Network.responseReceived' && /LoadImage/.test(m.params.response.url)){
      resp.push({status:m.params.response.status,url:m.params.response.url.slice(-30),ct:m.params.response.headers['content-type']||m.params.response.headers['Content-Type']});
    }
  });
  await new Promise(r=>ws.addEventListener('open',r));
  send('Network.enable'); send('Page.enable');
  send('Page.navigate',{url:'file:///F:/yuedu_PC/tmp/344-host2.html'});
  await sleep(8000);
  console.log('LoadImage 响应数:', resp.length);
  resp.slice(0,5).forEach(r=>console.log('  status=',r.status,'ct=',r.ct));
  const ok = resp.filter(r=>r.status===200).length;
  console.log(`  200 数 ${ok}/${resp.length}`);
} finally { proc.kill(); }
