/**
 * #326 端到端探针（v2）：真浏览器里复刻 ReaderOverlay 的正文 iframe 机制，
 * 验证饭团动漫播放器的跨域通路桥（NET）+ hls.js 注入。
 *
 * 壳拼装用与前端**同一份**实现（apps/web/src/utils/html-shell.ts）。
 * ★ iframe 是 opaque origin，父页读不到内部 ⇒ 断言脚本**注入 srcdoc 内部**，
 *   用 postMessage 回报（#308 同款坑：父 iframe 互访被拦）。
 */
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { buildHtmlDoc } from '../apps/web/src/utils/html-shell.ts';
import {
  AnalyzeRule,
  createTraceSink,
  createVariableStore,
  type EngineContext,
} from '../packages/core/src/index.ts';
import { makeRssEnv } from '../packages/engine-rss/src/env.ts';
import { compileRssSource } from '../packages/engine-rss/src/model/rss-source.ts';

const PORT = 3248;
const CDP = 9251;
const dataDir = mkdtempSync(join(tmpdir(), 'yuedu326b-'));
cpSync('data', dataDir, { recursive: true });
const BASE = `http://127.0.0.1:${PORT}`;
const SID = 'https___acgfta.com_';

const hlsAsset = readdirSync('apps/web/dist/assets').find((f) => /^hls\.min-[^.]+\.js$/.test(f));
if (!hlsAsset) throw new Error('dist 里没有 hls.min-*.js 资产');
console.log('hls 资产:', hlsAsset);

const proc = spawn(process.execPath, ['apps/desktop/server-bundle.mjs'], {
  env: {
    ...process.env,
    PORT: String(PORT),
    NODE_OPTIONS: '--no-network-family-autoselection',
    YUEDU_DATA_DIR: dataDir,
    YUEDU_KV_FILE: join(dataDir, 'kv.json'),
    YUEDU_BOOK_DIR: join(dataDir, 'sources', 'book-482'),
    YUEDU_CMS_DIR: 'F:/yuedu_PC/apps/server/sources/cms',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let srvLog = '';
proc.stdout.on('data', (d) => (srvLog += d));
proc.stderr.on('data', (d) => (srvLog += d));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ready(): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/api/engines`, { signal: AbortSignal.timeout(800) });
      if (r.ok) return true;
    } catch { /* 还没起 */ }
    await sleep(500);
  }
  return false;
}

let pass = 0, fail = 0;
const check = (ok: boolean, msg: string, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${extra ? `  ${extra}` : ''}`); };

if (!(await ready())) {
  console.error('服务未就绪\n', srvLog.slice(-2000));
  proc.kill();
  process.exit(1);
}
console.log('服务就绪');

// ---- ① proxy CORS 头冒烟 ----
{
  const r = await fetch(`${BASE}/api/proxy?u=${encodeURIComponent('https://example.com/x.png')}`, {
    headers: { origin: 'null' }, signal: AbortSignal.timeout(30000),
  });
  await r.arrayBuffer().catch(() => null);
  check(r.headers.get('access-control-allow-origin') === 'null', `① proxy + Origin:null → ACAO=${r.headers.get('access-control-allow-origin')}`);
  const r2 = await fetch(`${BASE}/api/proxy?u=${encodeURIComponent('https://example.com/x.png')}`, { signal: AbortSignal.timeout(30000) });
  await r2.arrayBuffer().catch(() => null);
  check(r2.headers.get('access-control-allow-origin') === null, `①b proxy 无 Origin → 无 ACAO（白名单不受影响）`);
}

// ---- 饭团正文 HTML（真数据，桥级求值）----
const detail = readFileSync('F:/yuedu_PC/tmp/326-detail.html', 'utf8');
const ruleContent = readFileSync('F:/yuedu_PC/tmp/326-ruleContent.txt', 'utf8');
const detailUrl = 'https://acgfta.com/anime/12924.html';

function makeCtx(): EngineContext {
  return {
    reqId: 'exp', sourceId: SID, signal: new AbortController().signal,
    http: { async request() { return { status: 200, headers: {}, body: '', url: '' }; } },
    sandbox: { async eval<T = unknown>() { return undefined as T; } },
    trace: createTraceSink(), variables: createVariableStore(),
    storage: { async get() { return null; }, async set() {}, async delete() {} },
    toastSink: [],
  } as unknown as EngineContext;
}
const rule = compileRssSource({ sourceUrl: 'https://acgfta.com/', sourceName: '饭团动漫', ruleContent } as never);
const env = makeRssEnv(makeCtx(), rule, detailUrl);
const raw = await new AnalyzeRule(env).setContent(detail, detailUrl).getString(rule.ruleContent);
check(raw.length > 5000, `桥级 ruleContent 生成 ${raw.length} 字`);
const playUrls = [...new Set([...raw.matchAll(/data-url='([^']+)'/g)].map((m) => m[1]))];
check(playUrls.length >= 1 && playUrls[0]!.includes('acgfta.com/play/'), `播放页 data-url=${playUrls[0]}`);

// ---- 注入探针脚本（跑在 iframe 内部；避免出现 Hls API 字样以免匹配壳的注入判据）----
const firstPlay = playUrls[0] ?? '';
const PROBE = `<script>
(function(){
  function report(d){ try { parent.postMessage(Object.assign({__probe:1}, d), '*'); } catch(e){} }
  window.addEventListener('load', function(){
    var w = window;
    var done1 = false;
    report({ tag:'hls', ok: !!w['Hls'], supported: w['Hls'] ? w['Hls'].isSupported() : false });
    // fetch 改写验证：changePlay 同款调用
    w.fetch(${JSON.stringify(firstPlay)}, {headers: {'Referer': 'https://acgfta.com/'}})
      .then(function(res){ return res.text(); })
      .then(function(txt){
        report({ tag:'fetch', ok:true, len: txt.length, hasPlay: /player_aaaa|__NUXT__|\\.m3u8/i.test(txt) });
      })
      .catch(function(err){ report({ tag:'fetch', ok:false, err: String(err && err.message || err) }); });
    // 点击集数按钮真跑 changePlay（等 fetch 回报后再点，避免相互干扰）
    setTimeout(function(){
      var btn = w.document.getElementById('ep_0_0');
      if (btn) btn.click();
      setTimeout(function(){
        var loading = w.document.getElementById('playerLoading');
        var video = w.document.getElementById('videoPlayer');
        report({
          tag:'play',
          loadingText: loading ? loading.textContent.slice(0, 100) : '(无)',
          hasHls: !!(video && video._hls),
          videoSrc: video ? (video.src || '(空)') : '(无)',
          epBtns: w.document.querySelectorAll('button[id^=ep_]').length
        });
      }, 12000);
    }, 1500);
  });
})();
<\/script>`;

const doc = buildHtmlDoc(raw + PROBE, { base: detailUrl, sid: SID, origin: BASE, hlsAssetUrl: '/assets/' + hlsAsset });
check(doc.includes('/assets/' + hlsAsset), `壳里注入 hls 资产`);
check(doc.includes('/api/proxy'), `壳里注入跨域通路桥`);

// ---- CDP ----
const SHELL = join(homedir(), 'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const chrome = spawn(SHELL, [`--remote-debugging-port=${CDP}`, '--headless=old', '--no-sandbox', '--disable-gpu', '--no-proxy-server',
  '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });

let ws: WebSocket | null = null;
let msgId = 0;
const pending = new Map<number, (v: any) => void>();
const events: any[] = [];

async function cdpConnect(): Promise<void> {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`, { method: 'PUT' });
      const t = await r.json() as { webSocketDebuggerUrl: string };
      const sock = new WebSocket(t.webSocketDebuggerUrl);
      await new Promise<void>((res, rej) => {
        sock.addEventListener('open', () => res(), { once: true });
        sock.addEventListener('error', () => rej(new Error('ws error')), { once: true });
      });
      sock.addEventListener('message', (ev) => {
        const d = JSON.parse((ev as MessageEvent).data as string);
        if (d.id && pending.has(d.id)) { pending.get(d.id)!(d.result); pending.delete(d.id); }
        else if (d.method) events.push(d);
      });
      ws = sock;
      return;
    } catch { await sleep(500); }
  }
  throw new Error('CDP 连不上');
}
function send(method: string, params: object = {}): Promise<any> {
  const id = ++msgId;
  return new Promise((resolve) => { pending.set(id, resolve); ws!.send(JSON.stringify({ id, method, params })); });
}
async function evalJs(expr: string): Promise<any> {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r?.exceptionDetails) throw new Error('page eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r?.result?.value;
}

await cdpConnect();
await send('Runtime.enable');
await send('Network.enable');

// 父页面收集 iframe 的 postMessage（opaque origin ⇒ 只能走消息通道）
await evalJs(`
window.__msgs = [];
window.addEventListener('message', function(e){ if (e.data && e.data.__probe) window.__msgs.push(e.data); });
`);
const srcdoc = JSON.stringify(doc);
await evalJs(`
(function(){
  var f = document.createElement('iframe');
  f.setAttribute('srcdoc', ${srcdoc});
  f.setAttribute('sandbox', 'allow-scripts allow-popups allow-forms allow-presentation');
  f.setAttribute('referrerpolicy', 'no-referrer');
  f.style.width = '1200px'; f.style.height = '2000px';
  document.body.appendChild(f);
  return true;
})()
`);

// 等回报：hls + fetch + play（play 要 13.5s+）
const deadline = Date.now() + 60000;
const msgs: any[] = [];
while (Date.now() < deadline) {
  const got = await evalJs(`JSON.stringify(window.__msgs)`);
  const list = JSON.parse(got as string);
  if (list.length > msgs.length) msgs.push(...list.slice(msgs.length));
  if (msgs.some((m) => m.tag === 'play')) break;
  await sleep(1000);
}
const byTag = (t: string) => msgs.find((m) => m.tag === t) ?? {};
const hls = byTag('hls');
const fetchMsg = byTag('fetch');
const play = byTag('play');

// ② hls.js 资产在 iframe 内可用
check(hls.ok === true, `② iframe 内 window.Hls 可用`, `supported=${hls.supported}`);
// ③ fetch 改写 + 响应可读
check(fetchMsg.ok === true, `③ iframe 内 fetch 播放页经代理可读`, fetchMsg.ok ? `len=${fetchMsg.len} hasPlay=${fetchMsg.hasPlay}` : `err=${fetchMsg.err}`);
check(fetchMsg.hasPlay === true, `③b 播放页文本含播放数据线索`);

// ④ CDP 网络层：请求真实 URL
const proxyReqs = events.filter((e) => e.method === 'Network.requestWillBeSent' && String(e.params?.request?.url || '').includes('/api/proxy'));
check(proxyReqs.length >= 1, `④ CDP 看到 /api/proxy 请求 ${proxyReqs.length} 条`, proxyReqs[0] ? proxyReqs[0].params.request.url.slice(0, 100) : '');

// ⑤ changePlay 真跑结果
console.log('   play 状态:', JSON.stringify(play));
check(play.hasHls === true, `⑤ hls 实例已挂载（loadSource 被调用）`);
check(typeof play.loadingText === 'string' && !/请求失败|Failed to fetch/i.test(play.loadingText), `⑤b loading 无「请求失败」`, `text=${play.loadingText}`);
const m3u8ViaProxy = proxyReqs.some((e) => /m3u8/i.test(e.params.request.url));
check(m3u8ViaProxy, `⑥ m3u8 拉取也经 /api/proxy（XHR 覆写生效）`);

console.log(`\n==== ${pass} pass / ${fail} fail ====`);
try { chrome.kill(); } catch { /* */ }
proc.kill();
process.exit(fail ? 1 : 0);
