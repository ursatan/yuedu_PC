/**
 * R23 `SRV-06`：静态资源流式 + 强 ETag / Last-Modified + 协商缓存 304。
 *
 * 用 `YUEDU_WEB_DIST` 指向**临时构造的 dist**（`resolveWebDist()` 每次请求重读该变量），
 * 因此不依赖仓库里有没有真的构建过 `apps/web/dist`，也不读真实用户目录。
 *
 * 锁四件事（任务书 §2）：
 *  ① 首次 GET 200 且带强 `etag`（同时 `last-modified` / `content-length` 与文件一致）；
 *  ② 带 `If-None-Match` 再取 ⇒ 304 且 body 为空；
 *  ③ `/api/__not_a_route__` 仍是 JSON 404（顺序契约：`/api/*` 先于 SPA fallback）；
 *  ④ 流式证据：`content-length` 与文件字节数一致，且响应体逐字节等于文件内容
 *    （`readFileSync` 整块 send 不会给出「长度=文件大小」的流式头组合时这条才有效；
 *      配合 `createReadStream` 的 `content-length` 显式设置锁定行为）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import type { AppHandle } from '../app';

const INDEX_HTML = '<!doctype html><html><head><title>r23-static</title></head><body><div id="app"></div></body></html>';
const ASSET_REL = 'assets/app-abcdef12.js';
const ASSET_BODY = 'window.__r23=1;\n// 流式服务：内容长度必须与文件大小一致\n';

let handle: AppHandle;
let dataDir = '';
let distDir = '';
let assetSize = 0;
let indexSize = 0;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r23-static-data-'));
  distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r23-static-dist-'));
  fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), INDEX_HTML, 'utf8');
  fs.writeFileSync(path.join(distDir, ASSET_REL), ASSET_BODY, 'utf8');
  assetSize = fs.statSync(path.join(distDir, ASSET_REL)).size;
  indexSize = fs.statSync(path.join(distDir, 'index.html')).size;

  // ★ 必须在 createApp() 之前就位（装配时读 env 算路径/开关）
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_WEB_DIST = distDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';
  process.env.YUEDU_PATROL = '0';

  const { createApp } = await import('../app');
  handle = createApp();
  await handle.app.ready();
});

after(async () => {
  try {
    await handle?.app.close();
  } finally {
    handle?.dispose();
    delete process.env.YUEDU_WEB_DIST;
    for (const dir of [dataDir, distDir]) {
      if (!dir) continue;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* Windows 句柄未释放 ⇒ 交系统临时目录清理 */
      }
    }
  }
});

test('① 首次 GET 静态资源：200 + 强 ETag + Last-Modified + immutable', async () => {
  const res = await handle.app.inject({ method: 'GET', url: `/${ASSET_REL}` });
  assert.equal(res.statusCode, 200);
  const etag = String(res.headers['etag'] ?? '');
  assert.match(etag, /^"[0-9a-f]+-[0-9a-f]+"$/, `必须是强 ETag（不带 W/），实际 ${JSON.stringify(etag)}`);
  assert.equal(res.headers['etag'], etag, 'ETag 大小写/引号必须原样回');
  assert.ok(String(res.headers['last-modified'] ?? '').endsWith('GMT'), '必须带 Last-Modified（HTTP 日期）');
  assert.equal(
    res.headers['cache-control'],
    'public, max-age=31536000, immutable',
    '带内容 hash 的 assets 必须 immutable（判据仍在 web-dist.ts，本轮不动）',
  );
  assert.equal(res.body, ASSET_BODY, '响应体必须逐字节等于文件内容');
});

test('② 带 If-None-Match 再取 ⇒ 304 且 body 为空（ETag 未变）', async () => {
  const first = await handle.app.inject({ method: 'GET', url: `/${ASSET_REL}` });
  assert.equal(first.statusCode, 200);
  const etag = String(first.headers['etag']);

  const second = await handle.app.inject({
    method: 'GET',
    url: `/${ASSET_REL}`,
    headers: { 'if-none-match': etag },
  });
  assert.equal(second.statusCode, 304, `ETag 未变必须 304，实际 ${second.statusCode}`);
  assert.equal(second.body, '', '304 不得带 body');
  assert.equal(second.headers['etag'], etag, '304 仍要回 ETag（客户端据此续用缓存）');

  // 弱化写法 `W/"…"` 按 RFC 用弱比较：同样应命中
  const weak = await handle.app.inject({
    method: 'GET',
    url: `/${ASSET_REL}`,
    headers: { 'if-none-match': `W/${etag}` },
  });
  assert.equal(weak.statusCode, 304, 'W/ 前缀必须按弱比较命中');

  // ETag 不匹配 ⇒ 必须回 200 全量，不能误判 304
  const other = await handle.app.inject({
    method: 'GET',
    url: `/${ASSET_REL}`,
    headers: { 'if-none-match': '"deadbeef-0"' },
  });
  assert.equal(other.statusCode, 200, 'ETag 不匹配必须回 200');
  assert.equal(other.body, ASSET_BODY);
});

test('②-b 只给 If-Modified-Since ⇒ 304（不支持 ETag 的客户端也能协商）', async () => {
  const first = await handle.app.inject({ method: 'GET', url: `/${ASSET_REL}` });
  const lastModified = String(first.headers['last-modified']);
  const res = await handle.app.inject({
    method: 'GET',
    url: `/${ASSET_REL}`,
    headers: { 'if-modified-since': lastModified },
  });
  assert.equal(res.statusCode, 304, `If-Modified-Since=${lastModified} 应 304，实际 ${res.statusCode}`);
  assert.equal(res.body, '');
});

test('③ /api/* 的 404 必须先于 SPA fallback（仍是 JSON，不是 index.html）', async () => {
  const url = '/api/__not_a_route__';
  const res = await handle.app.inject({ method: 'GET', url });
  assert.equal(res.statusCode, 404, `未知 /api/* 必须 404，实际 ${res.statusCode}`);
  assert.match(String(res.headers['content-type']), /application\/json/, '必须是 JSON');
  assert.equal(res.body.includes('r23-static'), false, '绝不能落到 SPA 兜底（否则前端 r.json() 报 Unexpected token <）');
  assert.equal(JSON.parse(res.body).error.code, 'NOT_FOUND', '错误码稳定');
});

test('④ 流式证据：content-length = 文件大小（index 与 asset 都成立）', async () => {
  const asset = await handle.app.inject({ method: 'GET', url: `/${ASSET_REL}` });
  assert.equal(asset.statusCode, 200);
  assert.equal(
    asset.headers['content-length'],
    String(assetSize),
    `静态资源必须显式给 content-length=文件大小（实测 ${asset.headers['content-length']} vs ${assetSize}）`,
  );
  assert.equal(Buffer.byteLength(asset.body), assetSize, '流出来的字节数必须等于文件大小');

  const index = await handle.app.inject({ method: 'GET', url: '/' });
  assert.equal(index.statusCode, 200);
  assert.equal(index.headers['content-length'], String(indexSize), 'index.html 同样走流式（长度=文件大小）');
  assert.equal(index.headers['cache-control'], 'no-cache', 'SPA 入口仍必须 no-cache');
  assert.equal(Buffer.byteLength(index.body), indexSize);
});
