/**
 * 批3 **服务端可测化**的 inject 冒烟锁（按「路由簇」覆盖，不追求 262 条逐条）。
 *
 * 为什么需要：拆分前 `index.ts` 是「模块顶层构造 + 末尾 listen」的单体入口 ——
 * 一 import 就真的去抢端口，所以路由只能靠「读源码文本」来锁（见 `*-731/756/783` 等测试）。
 * 现在 `createApp()` 只装配、不监听，测试可以直接 `app.inject()` 打真实路由。
 *
 * 三条纪律：
 *  1. **离线安全**：只打「读本地状态」的 GET（/api/health、/api/sources、/api/diag …），
 *     一律不碰上游网络；`YUEDU_DATA_DIR` 指向临时目录，绝不读写用户真数据。
 *  2. **按簇覆盖**：一个簇一条断言，锁的是「这组路由在拆分后仍然挂得上、回得出」。
 *  3. 批4 拆路由时这份用例必须**原样全绿**（它是「行为不变」的验收基线）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { AppHandle } from '../app';

let handle: AppHandle;
let dataDir = '';

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-app-smoke-'));
  // ★ 必须在 createApp() **之前**就位：所有路径常量都是装配时读 env 算出来的
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0'; // 看门狗会起 worker 线程，测试里不需要
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0'; // 不 fork 子进程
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
    /**
     * Windows：`dispose()` 里的 `void userStoreRef.close()` 是 fire-and-forget，
     * sqlite 句柄在本进程内不会释放 ⇒ 立刻 `rmSync` 必 EBUSY（实测等 10s 也仍被占用，
     * 见 `tmp/probe-ebusy.mts`；POSIX 允许删已打开文件，所以 Linux 上不暴露）。
     * 删不掉就留着：`os.tmpdir()` 下的一次性目录由系统清理，不能让收尾把整包判红
     * （11 条 inject 断言已全部通过，收尾失败只说明平台差异，不是行为回归）。
     */
    if (dataDir) {
      try {
        fs.rmSync(dataDir, { recursive: true, force: true });
      } catch {
        /* 句柄未释放（Windows 平台特性）⇒ 交给系统临时目录清理 */
      }
    }
  }
});

/** 打一条 GET，返回 { code, body, headers } */
async function get(url: string): Promise<{ code: number; body: unknown; headers: Record<string, unknown> }> {
  const res = await handle.app.inject({ method: 'GET', url });
  let body: unknown = res.body;
  try {
    body = res.body ? JSON.parse(res.body) : undefined;
  } catch {
    /* 非 JSON（SPA 兜底 / 静态文件）保持原文 */
  }
  return { code: res.statusCode, body, headers: res.headers as Record<string, unknown> };
}

test('路由簇 · 进程事实：/api/health 与 /api/user/_health', async () => {
  const health = await get('/api/health');
  assert.equal(health.code, 200);
  assert.equal((health.body as { ok?: boolean }).ok, true, '心跳必须回 ok:true');
  assert.equal(health.headers['cache-control'], 'no-store', '心跳必须禁缓存（要看当下状态）');

  const us = await get('/api/user/_health');
  assert.equal(us.code, 200, '用户数据存储自检应可用（临时目录）');
  const body = us.body as { kind?: string; counts?: Record<string, number> };
  assert.ok(typeof body.kind === 'string' && body.kind.length > 0, '必须报出存储实现种类');
  for (const k of ['books', 'readRecords', 'replaceRules', 'bookGroups', 'cacheEntries']) {
    assert.equal(typeof body.counts?.[k], 'number', `counts.${k} 必须是数字（空库为 0）`);
  }
});

test('路由簇 · 引擎与源：/api/engines 与 /api/sources', async () => {
  const engines = await get('/api/engines');
  assert.equal(engines.code, 200);
  assert.ok(Array.isArray(engines.body) && engines.body.length >= 3, '至少注册了三类引擎（legado/maccms/rss）');

  const sources = await get('/api/sources');
  assert.equal(sources.code, 200);
  const body = sources.body as { sources?: unknown[]; total?: number; removed?: unknown[] };
  assert.ok(Array.isArray(body.sources), '/api/sources 必须回 sources 数组');
  assert.ok(Array.isArray(body.removed), '/api/sources 必须回 removed（回收站 id）');
  assert.equal(body.total, body.sources?.length, 'total 必须等于本次返回的 sources 条数');
});

test('路由簇 · 诊断：/api/diag 带 paths/priority/memory', async () => {
  const diag = await get('/api/diag');
  assert.equal(diag.code, 200);
  const body = diag.body as {
    paths?: { sourceCount?: number; dataDir?: string };
    priority?: unknown;
    mem?: unknown;
  };
  assert.equal(typeof body.paths?.sourceCount, 'number');
  assert.equal(body.paths?.dataDir, dataDir, 'diag 报的数据目录必须是本次临时目录');
  assert.ok(body.priority, '/api/diag 必须暴露 priority（#756 前台闸计数）');
  assert.ok(body.mem, '/api/diag 必须暴露 mem（进程内存）');
});

test('路由簇 · TVBox：订阅 / 资产 / 包 / 解析 / Cookie', async () => {
  for (const url of [
    '/api/tvbox/subscriptions',
    '/api/tvbox/assets',
    '/api/tvbox/packages',
    '/api/tvbox/parse',
    '/api/tvbox/cookies',
  ]) {
    const r = await get(url);
    assert.equal(r.code, 200, `${url} 应 200，实际 ${r.code}`);
    assert.equal(typeof r.body, 'object', `${url} 应回 JSON 对象`);
  }
});

test('路由簇 · 直播与 EPG：/api/live/sources 与 /api/live/epg-sources', async () => {
  const live = await get('/api/live/sources');
  assert.equal(live.code, 200);
  assert.ok(Array.isArray((live.body as { items?: unknown[] }).items), '直播源必须回 items 数组');

  const epg = await get('/api/live/epg-sources');
  assert.equal(epg.code, 200);
});

test('路由簇 · 缓存与音频：/api/cache/stats 与 /api/audio/stats', async () => {
  const cache = await get('/api/cache/stats');
  assert.equal(cache.code, 200);
  const audio = await get('/api/audio/stats');
  assert.equal(audio.code, 200);
});

test('路由簇 · 配置与备份：backup/network-proxy/webdav/share', async () => {
  for (const url of [
    '/api/backup/options',
    '/api/backup/modes',
    '/api/network-proxy',
    '/api/webdav',
    '/api/share/direct-link',
  ]) {
    const r = await get(url);
    assert.equal(r.code, 200, `${url} 应 200，实际 ${r.code}`);
  }
});

test('路由簇 · 用户数据只读端点：groups/prefs/read-stats/三类规则', async () => {
  for (const url of [
    '/api/user/groups',
    '/api/user/prefs',
    '/api/user/read-stats',
    '/api/user/replace-rules',
    '/api/user/highlight-rules',
    '/api/user/dict-rules',
  ]) {
    const r = await get(url);
    assert.equal(r.code, 200, `${url} 应 200，实际 ${r.code}`);
  }
});

test('路由簇 · 系统自检：errors / shelf-update / patrol 配置 / 浏览器与资产', async () => {
  for (const url of [
    '/api/system/errors',
    '/api/shelf-update',
    '/api/doctor/patrol/config',
    '/api/remote-browser/status',
    '/api/browser/context',
    '/api/assets/stats',
    '/api/assets/config',
    '/api/source-subscriptions',
  ]) {
    const r = await get(url);
    assert.equal(r.code, 200, `${url} 应 200，实际 ${r.code}`);
  }
});

test('#1060 未注册的 /api/* 必须回 JSON 404（不许落到 SPA 兜底变 200 + index.html）', async () => {
  const r = await get('/api/__not_a_route__');
  assert.equal(r.code, 404);
  assert.deepEqual(r.body, { error: 'NOT_FOUND', path: '/api/__not_a_route__' });
});

test('SPA 兜底与 CORS 预检：GET / 回 HTML、OPTIONS 回 204 且非白名单来源不带头', async () => {
  const page = await get('/');
  assert.equal(page.code, 200, '静态资源缺失时必须回退到内置最小页（不能 404）');
  assert.match(String(page.headers['content-type']), /text\/html/, '兜底页必须是 text/html');

  const evil = await handle.app.inject({
    method: 'OPTIONS',
    url: '/api/health',
    headers: { origin: 'http://evil.example', 'access-control-request-headers': 'content-type' },
  });
  assert.equal(evil.statusCode, 204, '预检统一 204');
  assert.equal(evil.headers['access-control-allow-origin'], undefined, '非白名单来源不得回 ACAO（#375 收紧后）');
});
