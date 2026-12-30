/**
 * R23 `SRV-08`：请求体上限分档（全局 16MB / 导入与备份 64MB）。
 *
 * 三条用例（任务书 §4）：
 *  ① 普通端点 20MB ⇒ 413；
 *  ② 导入端点 20MB ⇒ **非** 413（走 64MB 档）；
 *  ③ 16MB 以内普通端点正常（不被误伤）。
 *
 * 全部 `app.inject()` 造 payload，不落盘大文件、不联网。
 * ①/② 的 413 判据同时锁 SRV-05 的 envelope（`PAYLOAD_TOO_LARGE`），避免漏出 Fastify 默认体。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import type { AppHandle } from '../app';

const MB = 1024 * 1024;

let handle: AppHandle;
let dataDir = '';

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r23-limit-'));
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';
  process.env.YUEDU_PATROL = '0';
  delete process.env.YUEDU_WEB_DIST;

  const { createApp } = await import('../app');
  handle = createApp();
  await handle.app.ready();
});

after(async () => {
  try {
    await handle?.app.close();
  } finally {
    handle?.dispose();
    if (dataDir) {
      try {
        fs.rmSync(dataDir, { recursive: true, force: true });
      } catch {
        /* Windows 句柄未释放 ⇒ 交系统临时目录清理 */
      }
    }
  }
});

/** 造一个「约 sizeMB 字节」的 JSON 体（JSON.stringify 会额外加转义，这里只求量级） */
function jsonOfSize(sizeMB: number, extra: Record<string, unknown>): { payload: string; bytes: number } {
  const filler = 'a'.repeat(sizeMB * MB);
  const payload = JSON.stringify({ ...extra, filler });
  return { payload, bytes: Buffer.byteLength(payload) };
}

test('① 普通端点 20MB ⇒ 413 PAYLOAD_TOO_LARGE（全局 16MB 生效）', async () => {
  const { payload, bytes } = jsonOfSize(20, { host: 'r23.test', content: 'x' });
  assert.ok(bytes > 16 * MB, `前置条件：payload 必须大于 16MB，实际 ${bytes}`);
  const res = await handle.app.inject({
    method: 'PUT',
    url: '/api/site-customize',
    headers: { 'content-type': 'application/json' },
    payload,
  });
  assert.equal(res.statusCode, 413, `20MB 普通端点必须 413，实际 ${res.statusCode}`);
  const body = JSON.parse(res.body) as { error?: { code?: string } };
  assert.equal(body.error?.code, 'PAYLOAD_TOO_LARGE', '必须是统一 envelope 的稳定错误码');
});

test('② 导入端点 20MB ⇒ 非 413（该路由 64MB 档放行）', async () => {
  const { payload, bytes } = jsonOfSize(20, { text: 'x' });
  assert.ok(bytes > 16 * MB);
  const res = await handle.app.inject({
    method: 'POST',
    url: '/api/sources/import-preview',
    headers: { 'content-type': 'application/json' },
    payload,
  });
  assert.notEqual(res.statusCode, 413, `导入端点 20MB 不应被 413 拒（实际 ${res.statusCode}：${res.body.slice(0, 200)}）`);
  // 内容本身不是合法源 ⇒ 业务会回 400；关键是「体已经进来了」，不是被 bodyLimit 挡掉
  const body = JSON.parse(res.body) as { error?: unknown };
  assert.notEqual((body.error as { code?: string } | undefined)?.code, 'PAYLOAD_TOO_LARGE', '不得是 bodyLimit 的错误码');
});

test('③ 16MB 以内普通端点正常（15MB 走通业务，不会被误判 413）', async () => {
  const { payload, bytes } = jsonOfSize(15, { word: '测试', urlRule: 'http://127.0.0.1:9/?q={{key}}' });
  assert.ok(bytes < 16 * MB, `前置条件：payload 必须小于 16MB，实际 ${bytes}`);
  const res = await handle.app.inject({
    method: 'POST',
    url: '/api/dict/query',
    headers: { 'content-type': 'application/json' },
    payload,
  });
  // 端口 9 在本地就被拒 ⇒ 业务失败稳定（R91 起失败走 5xx + `{error:{code,message}}`，
  // 不再是 R23 时代的 `200 + {error:'NETWORK'}`；R93 跑整包时发现这条断言过期并更正）
  assert.equal(res.statusCode, 502, `15MB 普通端点必须走通业务、只是上游失败（实际 ${res.statusCode}）`);
  assert.equal(res.body, '{"error":{"code":"NETWORK","message":"请求失败（bad port）"}}');
});

test('④ 本地书导入 20MB ⇒ 非 413（256MB 档，与桌面端 MAX_BOOK_BYTES 同值）', async () => {
  // 不传 `x-file-name` ⇒ 路由在**体已收下之后**立刻回 400，20MB 内容不会被解析/落盘；
  // 若哪天落回全局 16MB，这里会先被 413 挡住，断言即失败。
  const res = await handle.app.inject({
    method: 'POST',
    url: '/api/local-books/import',
    headers: { 'content-type': 'application/octet-stream' },
    payload: Buffer.alloc(20 * MB, 0x61),
  });
  assert.notEqual(res.statusCode, 413, `本地书导入 20MB 不应被 413 拒（实际 ${res.statusCode}）`);
  const body = JSON.parse(res.body) as { error?: string };
  assert.equal(body.error, 'FILE_NAME_REQUIRED', '体已被接收并进入业务（缺 x-file-name 才回 400）');
});
