/**
 * `#R14-P0-1` **`/api/proxy` 的 SSRF 回归锁**（真路由，`app.inject()`，不监听端口 / 不碰外网）。
 *
 * 缺陷（R14 修前实测，见 `tmp/probe-proxy-p0.mts`）：`Origin: null` + `u=http://127.0.0.1:<port>/api/user/snapshot`
 * 返回 **200 + 用户数据**（书架 / 书签 / 阅读偏好），因为 CORS 例外与「私网放行」两条叠加。
 *
 * 本文件用**一个本机替身服务**当「被越权的本机 API」：它回一个只可能来自它的标记串。
 *  ① 带 `Origin: null` ⇒ 403 且响应里**没有**标记串（挡在发请求之前）；
 *  ② 同一 URL **不带** `Origin` ⇒ 200 + 标记串（`app.ts` 自调依赖这条，不许 403）；
 *  ③ 公网图床 URL + `Origin: null` ⇒ 仍回 `ACAO: null` + `ACAC: true`（`#326`/`#446` 不许回归）；
 *  ④ 私网目标即使漏判也不许带 CORS 例外头（纵深防御）；
 *  ⑤ 绕过形态（`127.1` / 整数 / mapped IPv6 / `?dnsIp=`）逐条 403。
 *
 * ⚠️ 只连 `127.0.0.1`：替身服务绑 `port: 0`；公网那两条用的是 DNS 必失败的 `.invalid` 域名，
 *   不会真的出网（解析失败 ⇒ 502，但 CORS 头已在进入上游之前写好）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import type { AppHandle } from './app';

const ORIGIN_NULL = { origin: 'null' };
const MARKER = 'R14-LOCAL-API-MARKER';

let handle: AppHandle;
let dataDir = '';
let localApi: http.Server;
let localUrl = '';

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r14-ssrf-'));
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';
  process.env.YUEDU_PATROL = '0';
  const { createApp } = await import('./app');
  handle = createApp();
  await handle.app.ready();

  // 「本机 API」替身：只回标记串（真实的 /api/user/snapshot 字段一个都不给，便于断言「没读到」）
  localApi = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ marker: MARKER, books: ['不该被跨源读到'] }));
  });
  await new Promise<void>((r) => localApi.listen(0, '127.0.0.1', r));
  const addr = localApi.address();
  if (!addr || typeof addr === 'string') throw new Error('替身服务没拿到端口');
  localUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((r) => localApi.close(() => r()));
  await handle?.app.close();
  handle?.dispose();
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* Windows 句柄未释放 ⇒ 交系统临时目录清理 */
  }
});

async function injectProxy(
  u: string,
  headers: Record<string, string> = {},
  extraQuery = '',
): Promise<{ code: number; body: string; headers: Record<string, unknown> }> {
  const url = `/api/proxy?u=${encodeURIComponent(u)}${extraQuery}`;
  const res = await handle.app.inject({ method: 'GET', url, headers });
  return { code: res.statusCode, body: res.body, headers: res.headers as Record<string, unknown> };
}

test('#R14-P0-1 ① Origin:null + 本机回环 API ⇒ 403，且响应里没有本机数据', async () => {
  const r = await injectProxy(`${localUrl}/api/user/snapshot`, ORIGIN_NULL);
  assert.equal(r.code, 403);
  assert.doesNotMatch(r.body, new RegExp(MARKER), '不许把本机 API 的响应体回给跨源页面');
  assert.doesNotMatch(r.body, /books/, '快照字段一个都不许出现');
  assert.deepEqual(JSON.parse(r.body), { error: '目标地址不允许跨源代理', url: `${localUrl}/api/user/snapshot` });
});

test('#R14-P0-1 ② 同一 URL 不带 Origin ⇒ 保持放行（app.ts 自调 / 同源路径）', async () => {
  const r = await injectProxy(`${localUrl}/api/user/snapshot`);
  assert.equal(r.code, 200, '不带 Origin 必须保持现状（不许 403）');
  assert.match(r.body, new RegExp(MARKER), '本机同源调用要能拿到字节');
});

test('#R14-P0-1 ③ 公网图床 + Origin:null ⇒ 仍回 ACAO:null + ACAC:true（#326/#446 不回归）', async () => {
  // `.invalid` 是保留 TLD：解析必失败 ⇒ 502，但 CORS 例外头在「发请求之前」就写好了
  const r = await injectProxy('https://img.r14-public.invalid/a.png', ORIGIN_NULL);
  assert.notEqual(r.code, 403, '公网目标不许被私网判据误伤');
  assert.equal(r.headers['access-control-allow-origin'], 'null');
  assert.equal(r.headers['access-control-allow-credentials'], 'true');
  assert.equal(r.headers['vary'], 'origin');
});

test('#R14-P0-1 ④ 纵深防御：私网目标不发 CORS 例外头', async () => {
  const r = await injectProxy(`${localUrl}/api/user/snapshot`, ORIGIN_NULL);
  assert.equal(r.code, 403);
  assert.equal(r.headers['access-control-allow-origin'], undefined, '私网目标绝不许带 ACAO');
  assert.equal(r.headers['access-control-allow-credentials'], undefined, '私网目标绝不许带 ACAC');
});

test('#R14-P0-1 ⑤ 绕过形态逐条 403（127.1 / 整数 / mapped IPv6 / localhost.）', async () => {
  const forms = [
    'http://127.1/',
    'http://0x7f.0.0.1/',
    'http://2130706433/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://localhost./',
    'http://LOCALHOST/',
  ];
  for (const u of forms) {
    const r = await injectProxy(u, ORIGIN_NULL);
    assert.equal(r.code, 403, `${u} 必须被拦`);
    assert.equal(r.headers['access-control-allow-origin'], undefined, `${u} 不许带 ACAO`);
  }
});

test('#R14-P0-1 ⑤b `?dnsIp=127.0.0.1` + 公网 host ⇒ 403（实际连接地址是回环）', async () => {
  const r = await injectProxy('http://img.r14-public.invalid/a.png', ORIGIN_NULL, '&dnsIp=127.0.0.1');
  assert.equal(r.code, 403);
  assert.deepEqual(JSON.parse(r.body).error, '目标地址不允许跨源代理');
});

test('#R14-P0-1 ⑥ POST 半边同一判据（只多开方法，不多开可达主机）', async () => {
  const url = `/api/proxy?u=${encodeURIComponent(`${localUrl}/api/user/snapshot`)}`;
  const res = await handle.app.inject({
    method: 'POST',
    url,
    headers: { ...ORIGIN_NULL, 'content-type': 'text/plain' },
    payload: 'x=1',
  });
  assert.equal(res.statusCode, 403);
  assert.doesNotMatch(res.body, new RegExp(MARKER));
});
