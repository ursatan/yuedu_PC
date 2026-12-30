/**
 * R7 Task 3：**静态资源 → SPA 兜底 → 只读 API → JSON 404** 的一条端到端链路。
 *
 * 全部走 `createApp()` + `app.inject()`：不 `listen`、不占端口、不碰外部网络。
 * 与 `app-smoke.test.ts` 的分工：
 *  · 那份锁「路由簇挂得上、回得对」；
 *  · 这份锁**静态服务与兜底的先后关系**（用户实际打开页面时走的那条路）——
 *    尤其是 `/api/*` 未知路径**绝不能**被 SPA 兜底吃成 `200 + index.html`（`#1060`）。
 *
 * 为了让「静态命中 / SPA 兜底」可确定复现，这里用 `YUEDU_WEB_DIST` 指向**临时构造的 dist**
 * （`resolveWebDist()` 每次请求重读该环境变量），不依赖仓库里有没有真的构建过 `apps/web/dist`。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { AppHandle } from '../app';

const INDEX_MARK = 'r7-smoke-index';
/** Vite 形态：`assets/<name>-<8 位 hash>.<ext>` ⇒ 静态缓存判据要求 immutable */
const HASHED_ASSET = '/assets/app-abcdef12.js';

let handle: AppHandle;
let dataDir = '';
let distDir = '';

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r7-spa-data-'));
  distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r7-spa-dist-'));
  fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(distDir, 'index.html'),
    `<!doctype html><html><head><title>${INDEX_MARK}</title></head><body><div id="app"></div></body></html>`,
    'utf8',
  );
  fs.writeFileSync(path.join(distDir, 'assets/app-abcdef12.js'), 'window.__r7=1;\n', 'utf8');

  // ★ 必须在 createApp() 之前就位（createApp 装配时读 env 算路径常量）
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_WEB_DIST = distDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';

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
        /* Windows 上 SQLite 句柄可能未释放；临时目录交给系统清理 */
      }
    }
  }
});

async function get(url: string) {
  const res = await handle.app.inject({ method: 'GET', url });
  return { code: res.statusCode, body: res.body, type: String(res.headers['content-type'] ?? ''), headers: res.headers };
}

test('四段链路 · ① 静态首页：/ 回 dist/index.html（text/html + no-cache）', async () => {
  const r = await get('/');
  assert.equal(r.code, 200);
  assert.match(r.type, /text\/html/, `首页必须是 text/html，实际 ${r.type}`);
  assert.ok(r.body.includes(INDEX_MARK), '必须回临时 dist 里的 index.html（不是内置回退页）');
  assert.equal(r.headers['cache-control'], 'no-cache', 'index.html 必须 no-cache（否则更新后仍引用旧 hash）');
});

test('四段链路 · ② 静态资源命中：/assets/*-<hash>.js 回 JS 类型且 immutable', async () => {
  const r = await get(HASHED_ASSET);
  assert.equal(r.code, 200);
  assert.match(r.type, /text\/javascript/, `带 hash 的 JS 必须是 text/javascript，实际 ${r.type}`);
  assert.equal(r.body.trim(), 'window.__r7=1;', '必须回文件原文');
  assert.equal(
    r.headers['cache-control'],
    'public, max-age=31536000, immutable',
    '带内容 hash 的 assets 才能 immutable 长缓存（判据在 web-dist.ts）',
  );
});

test('四段链路 · ③ 只读 API：/api/sources 回 JSON 业务体（不被静态吞掉）', async () => {
  const r = await get('/api/sources');
  assert.equal(r.code, 200);
  assert.match(r.type, /application\/json/, `/api/sources 必须是 JSON，实际 ${r.type}`);
  const body = JSON.parse(r.body) as { sources?: unknown; total?: unknown; removed?: unknown };
  assert.ok(Array.isArray(body.sources), '必须回 sources 数组');
  assert.equal(body.total, body.sources?.length, 'total 必须等于 sources 条数');
  assert.ok(Array.isArray(body.removed), '必须回 removed 数组');
  assert.equal(r.body.includes(INDEX_MARK), false, 'API 响应体里不能混进 index.html');
});

test('四段链路 · ④ 未知 API：JSON 404（统一 envelope），不是 SPA HTML', async () => {
  const url = '/api/__not_a_route__';
  const r = await get(url);
  assert.equal(r.code, 404, `未知 /api/* 必须是 404，实际 ${r.code}`);
  assert.match(r.type, /application\/json/, `未知 /api/* 必须回 JSON，实际 ${r.type}`);
  // R23 SRV-05：错误体由「`{error:'NOT_FOUND',path}`」改为统一 envelope（code/detail/requestId）
  const body = JSON.parse(r.body) as {
    error: { code: string; message: string; detail?: { method?: string; path?: string } };
    requestId?: string;
  };
  assert.equal(body.error.code, 'NOT_FOUND', '错误码稳定为 NOT_FOUND');
  assert.deepEqual(body.error.detail, { method: 'GET', path: url }, 'detail 里带方法与原始路径（原 path 字段的替代）');
  assert.equal(typeof body.requestId, 'string', '必须带 requestId');
  assert.equal(r.body.includes(INDEX_MARK), false, '绝不能落到 SPA 兜底（否则前端 r.json() 报 Unexpected token <）');
});

test('SPA 兜底：非 API 的未知路径回 index.html 200（前端路由自己处理）', async () => {
  const r = await get('/reader/book/42/chapter/7');
  assert.equal(r.code, 200, `SPA 未知路由应 200，实际 ${r.code}`);
  assert.match(r.type, /text\/html/, `SPA 兜底必须是 text/html，实际 ${r.type}`);
  assert.ok(r.body.includes(INDEX_MARK), 'SPA 兜底必须回 index.html');
  assert.equal(r.headers['cache-control'], 'no-cache', 'SPA 兜底与 index 同口径：no-cache');
});

test('未知 API 的方法不限：POST /api/* 同样 JSON 404（不是 405、不是 HTML）', async () => {
  const res = await handle.app.inject({ method: 'POST', url: '/api/__not_a_route__', payload: {} });
  assert.equal(res.statusCode, 404);
  assert.match(String(res.headers['content-type']), /application\/json/);
  const body = JSON.parse(res.body) as { error: { code: string; detail?: { method?: string } }; requestId?: string };
  assert.equal(body.error.code, 'NOT_FOUND');
  assert.equal(body.error.detail?.method, 'POST', 'detail.method 必须如实回 POST');
  assert.equal(typeof body.requestId, 'string');
});
