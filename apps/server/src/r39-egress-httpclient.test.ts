/**
 * R39 网络出口收口：8 处裸 `fetch` → `HttpClient` 的逐点回归。
 *
 * 每条用例都起一个**本地 `node:http` 假服务器**（不碰公网、不占 3000），
 * 从两个方向取证：
 *   ① wire 层：假服务器记录到的 URL / 方法 / 头（UA、Referer、Cookie、Accept）；
 *   ② 参数层：包一层 client 记录 `opts`（`timeout`、`responseType`、`maxBodyBytes`），
 *      再交给真实 `createHttpClient()` 发出 —— 因此超时/重定向/Cookie 语义是真实执行出来的。
 *
 * 口径：改前参数（见 R39 任务书 §1 与各调用点注释）逐点对齐；差异只在报告里逐条说明。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { createHttpClient, type HttpClient, type HttpRequestOptions } from '@yuedu/core';

import { listEdgeVoices } from './edge-tts';
import { importUa } from './import-fetch';
import { createLayeredRenderer, fetchStatic } from './renderer';
import { fetchLivePlaylistText } from './routes/live';
import { defaultFetchText } from './tvbox-online-js';
import { verifyPanCookie } from './tvbox-pan-login';
import { downloadText } from './tvbox-py-runtime';

type Recorded = {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
};

let server: http.Server;
let base = '';
let dataDir = '';
const records: Recorded[] = [];
let fetchImportOnce: typeof import('./app').fetchImportOnce;

/** 包一层 client：记录 opts 后交真实 HttpClient 执行（wire 语义不被跳过） */
function watched(): { client: HttpClient; seen: { url: string; opts: HttpRequestOptions }[] } {
  const real = createHttpClient();
  const seen: { url: string; opts: HttpRequestOptions }[] = [];
  return {
    seen,
    client: {
      request(url: string, opts: HttpRequestOptions = {}) {
        seen.push({ url, opts });
        return real.request(url, opts);
      },
    },
  };
}

function reset(): void {
  records.length = 0;
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r39-egress-'));
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';
  process.env.YUEDU_PATROL = '0';

  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const url = req.url ?? '/';
      records.push({
        method: req.method ?? '',
        url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      const pathname = new URL(url, 'http://x').pathname;
      if (pathname === '/import.json') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"sites":[]}');
      } else if (pathname === '/redir') {
        res.writeHead(302, { location: '/import.json' });
        res.end();
      } else if (pathname === '/live.m3u') {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('#EXTM3U\n#EXTINF:-1,CCTV-1\nhttps://cdn.test/1.m3u8\n');
      } else if (pathname === '/static') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<html><body>static-ok</body></html>');
      } else if (pathname === '/remote') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<html><body>remote-ok</body></html>');
      } else if (pathname === '/spider.js') {
        res.writeHead(200, { 'content-type': 'application/javascript' });
        res.end('console.log("spider-ok");\n');
      } else if (pathname === '/pan') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"code":0,"data":{"member_type":"vip"}}');
      } else if (pathname === '/py.py') {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('print("py-ok")\n');
      } else if (pathname === '/voices') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('[{"ShortName":"zh-CN-XiaoxiaoNeural","Locale":"zh-CN","FriendlyName":"晓晓"}]');
      } else {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('nope');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('假服务器没拿到端口');
  base = `http://127.0.0.1:${addr.port}`;

  fetchImportOnce = (await import('./app')).fetchImportOnce;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* Windows 句柄未释放 ⇒ 交系统临时目录清理 */
  }
});

test('R39-1 导入抓取：UA/Accept/30s 不变，302 仍跟随', async () => {
  reset();
  const { client, seen } = watched();
  const got = await fetchImportOnce(`${base}/redir`, 'TestBox/1.0', client);
  assert.equal(got.ok, true);
  assert.equal(got.ok && got.text, '{"sites":[]}');
  assert.equal(seen[0]?.opts.timeout, 30_000, '超时仍为 30s');
  assert.equal(seen[0]?.opts.responseType, 'arraybuffer', '保持「先取字节再按 UTF-8 解码」');
  const first = records[0]!;
  assert.equal(first.method, 'GET');
  assert.equal(first.url, '/redir');
  assert.equal(first.headers['user-agent'], 'TestBox/1.0');
  assert.equal(first.headers.accept, 'application/json,text/plain,*/*');
  assert.equal(records.length, 2, '302 必须被跟随（改前 redirect:follow）');
  assert.equal(records[1]?.url, '/import.json');
});

test('R39-2 直播清单：默认 okhttp UA / accept */* / 15s', async () => {
  reset();
  const { client, seen } = watched();
  const got = await fetchLivePlaylistText(`${base}/live.m3u`, undefined, client);
  assert.match(got.text, /#EXTM3U/);
  assert.equal(got.finalUrl, `${base}/live.m3u`);
  assert.equal(seen[0]?.opts.timeout, 15_000);
  assert.equal(seen[0]?.opts.responseType, 'arraybuffer');
  const first = records[0]!;
  assert.equal(first.method, 'GET');
  assert.equal(first.headers['user-agent'], 'okhttp/3.12.0');
  assert.equal(first.headers.accept, '*/*');
});

test('R39-3 渲染 L1 静态抓取：源请求头 / 15s 不变', async () => {
  reset();
  const { client, seen } = watched();
  const out = await fetchStatic(
    `${base}/static`,
    { headers: { Referer: 'https://site.test/', Cookie: 'sid=abc' } },
    client,
  );
  assert.match(out, /static-ok/);
  assert.equal(seen[0]?.opts.timeout, 15_000);
  const first = records[0]!;
  assert.equal(first.method, 'GET');
  assert.equal(first.headers.referer, 'https://site.test/');
  assert.equal(first.headers.cookie, 'sid=abc', '同源直连必须原样带 Cookie');
});

test('R39-4 渲染 R 远端：POST JSON / content-type / 25s', async () => {
  reset();
  const { client, seen } = watched();
  const prev = process.env.YUEDU_RENDER_URL;
  process.env.YUEDU_RENDER_URL = `${base}/remote`;
  try {
    const renderer = createLayeredRenderer({ httpClient: client, bridgePort: () => 0 });
    const out = await renderer('https://target.test/page', { js: 'return 1' });
    assert.match(out, /remote-ok/);
  } finally {
    if (prev === undefined) delete process.env.YUEDU_RENDER_URL;
    else process.env.YUEDU_RENDER_URL = prev;
  }
  assert.equal(seen[0]?.opts.method, 'POST');
  assert.equal(seen[0]?.opts.timeout, 25_000);
  const first = records[0]!;
  assert.equal(first.method, 'POST');
  assert.equal(first.headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(first.body), { url: 'https://target.test/page', js: 'return 1' });
});

test('R39-5 TVBox 在线 JS：TVBox UA / Accept / 20s', async () => {
  reset();
  const { client, seen } = watched();
  const r = await defaultFetchText(`${base}/spider.js`, client);
  assert.equal(r.ok, true);
  assert.equal(r.ok && r.text, 'console.log("spider-ok");\n');
  assert.equal(seen[0]?.opts.timeout, 20_000);
  const first = records[0]!;
  assert.equal(first.headers['user-agent'], importUa());
  assert.equal(first.headers.accept, 'application/javascript,text/javascript,text/plain,*/*');
});

test('R39-6 网盘登录校验：Cookie / Referer / 桌面 UA / 8s', async () => {
  reset();
  const { client, seen } = watched();
  const r = await verifyPanCookie('quark', 'k=v', { client, verifyUrl: `${base}/pan` });
  assert.equal(r.ok, true);
  assert.equal(seen[0]?.opts.timeout, 8000);
  const first = records[0]!;
  assert.equal(first.method, 'GET');
  assert.equal(first.headers.cookie, 'k=v');
  assert.match(String(first.headers.referer), /pan\.quark\.cn/);
  assert.match(String(first.headers['user-agent']), /Chrome\/131\.0\.0\.0/);
});

test('R39-7 Python 侧车脚本下载：60s 不变（失败仍回退 curl）', async () => {
  reset();
  const { client, seen } = watched();
  const text = await downloadText(`${base}/py.py`, client);
  assert.equal(text, 'print("py-ok")\n');
  assert.equal(seen[0]?.opts.timeout, 60_000);
  const first = records[0]!;
  assert.equal(first.method, 'GET');
  assert.equal(first.url, '/py.py');
});

test('R39-8 Edge TTS 音色列表：Edge UA / Accept-Language / 15s', async () => {
  reset();
  const { client, seen } = watched();
  const { voices } = await listEdgeVoices(true, { client, url: `${base}/voices` });
  assert.equal(voices[0]?.id, 'zh-CN-XiaoxiaoNeural');
  assert.equal(seen[0]?.opts.timeout, 15_000);
  const first = records[0]!;
  assert.equal(first.method, 'GET');
  assert.match(String(first.headers['user-agent']), /Edg\/143\.0\.0\.0/);
  assert.equal(first.headers['accept-language'], 'en-US,en;q=0.9');
  assert.equal(first.headers.accept, '*/*');
});
