/**
 * R23 `SRV-05`：统一错误形状（`{ error: { code, message, detail? }, requestId }`）。
 *
 * 只锁三类（任务书 §3）：
 *  ① 非法 JSON ⇒ 400 `BAD_JSON`；
 *  ② 未知路由 ⇒ 404 `NOT_FOUND`（`/api/*` 兜底与 `setNotFoundHandler` 同形）；
 *  ③ 未捕获异常 ⇒ 500 `INTERNAL_ERROR` + `requestId`；
 *  ④ 业务 `200 + {error}` 的既有端点（`POST /api/dict/query` 网络失败分支）响应体**逐字不变**。
 *
 * 全部走 `createApp()` + `app.inject()`：不 `listen`、不联网（字典那条用非法端口，请求在本地就被拒）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import type { AppHandle } from '../app';

let handle: AppHandle;
let dataDir = '';
let distDir = '';

interface Envelope {
  error: { code: string; message: string; detail?: unknown };
  requestId: string;
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r23-err-data-'));
  distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r23-err-dist-'));
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>r23-err</body></html>', 'utf8');

  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_WEB_DIST = distDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';
  process.env.YUEDU_PATROL = '0';

  const { createApp } = await import('../app');
  handle = createApp();
  // 测试专用注入：一条必抛 500 的路由（只在本测试实例上，golden 快照不受影响；
  // 必须在 ready() 之前注册 —— Fastify 5 不允许 root 实例启动后再加路由）
  handle.app.get('/__r23_throw__', async () => {
    throw new Error('r23-boom');
  });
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

function assertEnvelope(raw: string, code: string): Envelope {
  const body = JSON.parse(raw) as Envelope;
  assert.equal(body.error?.code, code, `error.code 必须是 ${code}，实际 ${JSON.stringify(body)}`);
  assert.equal(typeof body.error?.message, 'string', 'error.message 必须是字符串');
  assert.equal(typeof body.requestId, 'string', 'requestId 必须是字符串（Fastify request.id）');
  assert.ok(body.requestId.length > 0, 'requestId 不能为空');
  return body;
}

test('① 非法 JSON ⇒ 400 且 error.code === BAD_JSON（不再是 FST_ERR_CTP_INVALID_JSON_BODY）', async () => {
  const res = await handle.app.inject({
    method: 'POST',
    url: '/api/dict/query',
    headers: { 'content-type': 'application/json' },
    payload: '{bad json',
  });
  assert.equal(res.statusCode, 400, `非法 JSON 必须 400，实际 ${res.statusCode}`);
  assert.match(String(res.headers['content-type']), /application\/json/);
  const body = assertEnvelope(res.body, 'BAD_JSON');
  assert.equal(res.body.includes('FST_ERR_CTP_INVALID_JSON_BODY'), false, '内部错误码不得漏给前端');
  assert.ok(body.requestId);
});

test('② 未知路由 ⇒ 404 同一 envelope（/api/* 兜底与 setNotFoundHandler 同形）', async () => {
  const api = await handle.app.inject({ method: 'GET', url: '/api/__r23_not_a_route__' });
  assert.equal(api.statusCode, 404);
  const apiBody = assertEnvelope(api.body, 'NOT_FOUND');
  assert.deepEqual(apiBody.error.detail, { method: 'GET', path: '/api/__r23_not_a_route__' });

  // 非 /api 且非 GET ⇒ 落到 setNotFoundHandler（GET 的未知路径由 SPA 兜底，属预期行为）
  const other = await handle.app.inject({ method: 'POST', url: '/__r23_not_a_route__', payload: {} });
  assert.equal(other.statusCode, 404);
  const otherBody = assertEnvelope(other.body, 'NOT_FOUND');
  assert.deepEqual(otherBody.error.detail, { method: 'POST', path: '/__r23_not_a_route__' });

  // 两次请求的 requestId 必须不同（真取自 request.id，不是常量）
  assert.notEqual(apiBody.requestId, otherBody.requestId, 'requestId 必须逐请求不同');
});

test('③ 未捕获异常 ⇒ 500 INTERNAL_ERROR + requestId（不泄漏栈/原始 message）', async () => {
  const res = await handle.app.inject({ method: 'GET', url: '/__r23_throw__' });
  assert.equal(res.statusCode, 500, `未捕获异常必须 500，实际 ${res.statusCode}`);
  assert.match(String(res.headers['content-type']), /application\/json/);
  const body = assertEnvelope(res.body, 'INTERNAL_ERROR');
  assert.equal(body.error.message, '服务端内部错误', '对外只给通用文案');
  assert.equal(res.body.includes('r23-boom'), false, '不得把异常 message 漏给前端');
  assert.equal(res.body.includes('at '), false, '不得把栈漏给前端');
});

/**
 * ★ R93 更正（R91 漏改）：本用例原来锁的是「`/api/dict/query` 失败仍回 `200 + {error}`」——
 * 那条契约已被 **R91 `P1-3`** 明确废除（ADR-0005 决策 2 的最后一条尾巴），失败改走
 * `502` + `{error:{code,message}}`。R91 只跑了 `dict-error-91` 与 `app-smoke`，没跑本文件，
 * 于是这条断言在 R93 跑整包时红出来（**产品行为是对的，是用例过期**）。
 * 现在锁的是收口后的形状：状态码 5xx、错误体对象、`message` 文案逐字不变。
 */
test('④ 上游失败分支：`/api/dict/query` 回 502 + 对象形错误体（R91 收口后的形状）', async () => {
  const res = await handle.app.inject({
    method: 'POST',
    url: '/api/dict/query',
    // 端口 9 是保留的「discard」端口 ⇒ undici 在本地就拒绝（不发起真实请求、不联网）
    payload: { word: '测试', urlRule: 'http://127.0.0.1:9/?q={{key}}' },
  });
  assert.equal(res.statusCode, 502, '取词失败是 5xx（R91 起不再用 200 伪装成功）');
  assert.equal(res.body, '{"error":{"code":"NETWORK","message":"请求失败（bad port）"}}', '错误体形状与文案逐字锁定');
});
