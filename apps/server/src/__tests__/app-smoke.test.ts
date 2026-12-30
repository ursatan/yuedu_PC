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
  // R23 SRV-05：统一 envelope（原 `{error:'NOT_FOUND',path}` ⇒ `{error:{code,detail},requestId}`）
  const body = r.body as { error?: { code?: string; detail?: { path?: string } }; requestId?: string };
  assert.equal(body.error?.code, 'NOT_FOUND');
  assert.equal(body.error?.detail?.path, '/api/__not_a_route__');
  assert.equal(typeof body.requestId, 'string');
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

/* ===========================================================================================
 * R5 Task 1：**路由簇契约补齐**（上面 11 条是「挂得上」的粗断言，这里补「回得对」的契约）
 *
 * 每条只做三件事，不重复上面已锁的结论：
 *  1. **状态码**：契约端点一律 200（需要参数的端点不在此列，避免为凑数去触发 4xx）；
 *  2. **响应体形状**：字段名 + 类型（不是「有 JSON 就算过」）；
 *  3. **只读性**：同一 GET 连打两次 ⇒ 响应体逐字节一致，且 `YUEDU_DATA_DIR` 下**无新增/修改文件**
 *     （文件指纹 = 相对路径 → `size:mtimeMs`）——「读端点偷偷落盘」是这类服务最常见的隐性回归。
 *
 * 为什么只读性要用文件指纹：只比两次响应会漏掉「响应不变但顺手写了索引/缓存文件」的实现；
 * 反过来只看文件会漏掉「读时改了内存单例」。两条一起才叫只读。
 * =========================================================================================== */

/** `YUEDU_DATA_DIR` 的文件指纹（递归；只取 相对路径 → 大小:mtime） */
function dirFingerprint(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      const st = fs.statSync(full);
      out[path.relative(dataDir, full)] = `${st.size}:${st.mtimeMs}`;
    }
  };
  walk(dataDir);
  return out;
}

/**
 * 只读契约：连打两次同一 GET，响应逐字节一致 + 数据目录指纹不变。
 * @returns 第一次的响应体（调用方继续断言形状）
 */
async function readOnly(url: string): Promise<unknown> {
  const before = dirFingerprint();
  const first = await get(url);
  const second = await get(url);
  assert.equal(second.code, first.code, `${url} 两次调用状态码必须一致`);
  assert.deepEqual(second.body, first.body, `${url} 两次调用响应体必须逐字节一致（只读端点）`);
  assert.deepEqual(dirFingerprint(), before, `${url} 不得新增/修改数据目录里的文件（只读端点）`);
  return first.body;
}

test('契约 · 进程事实：/api/health 字段类型固定、pid 是本进程、uptime 单调不减', async () => {
  const first = await get('/api/health');
  const second = await get('/api/health');
  assert.equal(first.code, 200);
  assert.equal(second.code, 200);
  const a = first.body as { ok?: boolean; pid?: number; uptimeSec?: number; serverTime?: number };
  const b = second.body as { ok?: boolean; pid?: number; uptimeSec?: number; serverTime?: number };
  assert.equal(a.ok, true);
  assert.equal(typeof a.pid, 'number');
  assert.equal(a.pid, process.pid, 'inject 与被测服务同进程 ⇒ health.pid 必须是 process.pid');
  assert.equal(b.pid, a.pid, '同一进程两次心跳的 pid 必须相同');
  assert.equal(typeof a.uptimeSec, 'number');
  assert.ok((b.uptimeSec ?? -1) >= (a.uptimeSec ?? Infinity), 'uptimeSec 只增不减（时钟口径，不许回绕）');
  assert.equal(typeof a.serverTime, 'number', 'serverTime 是 epoch 毫秒（前端按数字算偏移）');
  // 两次调用可能落在同一毫秒 ⇒ 只要求「不回退」；量级必须是 ms 时间戳（秒级时间戳前端算出来会差 1000 倍）
  assert.ok((a.serverTime ?? 0) > 1_600_000_000_000 && (a.serverTime ?? 0) < 4_000_000_000_000, 'serverTime 必须是 epoch 毫秒');
  assert.ok((b.serverTime ?? 0) >= (a.serverTime ?? 0), 'serverTime 只增不减（否则前端算出的时钟偏差会来回跳）');
});

test('契约 · 引擎：/api/engines 每项都有 kind/version/capabilities，且 kind 唯一', async () => {
  const body = (await readOnly('/api/engines')) as Array<{ kind?: unknown; version?: unknown; capabilities?: unknown }>;
  assert.ok(Array.isArray(body), '/api/engines 必须回数组');
  assert.ok(body.length >= 5, `至少 legado/maccms/rss/tvbox/demo 五个引擎，实际 ${body.length}`);
  for (const e of body) {
    assert.equal(typeof e.kind, 'string', '每个引擎必须有字符串 kind');
    assert.ok(String(e.kind).length > 0, 'kind 不得为空串');
    assert.equal(typeof e.version, 'string', '每个引擎必须报 version（前端要显示）');
    assert.ok(Array.isArray(e.capabilities) && e.capabilities.length > 0, `${String(e.kind)} 必须至少声明一项能力`);
  }
  const kinds = body.map((e) => String(e.kind));
  assert.equal(new Set(kinds).size, kinds.length, `引擎 kind 重复注册：${kinds.join(',')}`);
});

test('契约 · 源库只读：/api/sources 两次逐字节一致，removed/trash 恒为数组、total 为数字', async () => {
  const body = (await readOnly('/api/sources')) as {
    sources?: unknown;
    removed?: unknown;
    trash?: unknown;
    total?: unknown;
  };
  assert.ok(Array.isArray(body.sources), 'sources 必须是数组');
  assert.ok(Array.isArray(body.removed), 'removed（回收站 id 列表）必须是数组');
  assert.ok(Array.isArray(body.trash), 'trash（回收站明细）必须是数组');
  assert.equal(typeof body.total, 'number');
  assert.equal(body.total, (body.sources as unknown[]).length, 'total 必须等于 sources 条数');
});

test('契约 · 诊断：/api/diag 的 env/guard/coverLane/paths/priority 形状稳定，两次一致（除 mem）', async () => {
  const before = dirFingerprint();
  const first = await get('/api/diag');
  const second = await get('/api/diag');
  assert.equal(first.code, 200);
  assert.equal(second.code, 200);
  type Diag = Record<string, unknown> & {
    guard?: { maxConcurrent?: unknown; maxPerHost?: unknown };
    coverLane?: { limit?: unknown; inFlight?: unknown };
    paths?: { dataDir?: unknown };
    priority?: unknown;
    env?: unknown;
    dom?: unknown;
  };
  const a = first.body as Diag;
  const b = second.body as Diag;
  for (const key of ['env', 'guard', 'coverLane', 'paths', 'priority', 'dom', 'net', 'parse', 'kv', 'traffic']) {
    assert.ok(a[key] !== null && typeof a[key] === 'object', `diag.${key} 必须是对象`);
  }
  assert.equal(a.paths?.dataDir, dataDir, 'diag.paths.dataDir 必须是本次临时目录');
  assert.equal(typeof a.guard?.maxConcurrent, 'number', 'guard.maxConcurrent 是并发闸上限（数字）');
  assert.equal(typeof a.guard?.maxPerHost, 'number');
  assert.equal(typeof a.coverLane?.limit, 'number', 'coverLane.limit 是封面通道并发上限（数字）');
  // 除 `mem`（GC 随时变）外整棵子树必须稳定：guard 是常量配置、coverLane 空载时计数不变
  assert.deepEqual(b.guard, a.guard, 'guard 是配置常量，两次必须完全一致');
  assert.deepEqual(b.coverLane, a.coverLane, '空载时封面通道计数两次必须一致');
  assert.deepEqual(b.paths, a.paths, 'paths 两次必须一致');
  assert.deepEqual(dirFingerprint(), before, '/api/diag 不得落盘');
});

test('契约 · TVBox：packages/parse/subscriptions 形状固定且只读', async () => {
  const packages = (await readOnly('/api/tvbox/packages')) as { items?: unknown };
  assert.ok(Array.isArray(packages.items), 'tvbox/packages 必须回 items 数组');

  const parse = (await readOnly('/api/tvbox/parse')) as { parseUrl?: unknown };
  assert.equal(typeof parse.parseUrl, 'string', 'tvbox/parse 必须回 parseUrl 字符串（空串 = 未配置）');

  const subs = (await readOnly('/api/tvbox/subscriptions')) as { active?: unknown; items?: unknown };
  assert.ok(Array.isArray(subs.items), 'tvbox/subscriptions 必须回 items 数组');
  assert.ok('active' in subs, '必须回 active（当前启用仓，可为 null）');
  assert.ok(subs.active === null || typeof subs.active === 'string', 'active 只能是 null 或仓库标识串');
});

test('契约 · 直播 EPG：/api/live/epg-sources 的 items/enabledIds/activeId 形状固定且只读', async () => {
  const body = (await readOnly('/api/live/epg-sources')) as {
    items?: unknown;
    enabledIds?: unknown;
    activeId?: unknown;
    active?: unknown;
  };
  assert.ok(Array.isArray(body.items), 'items 必须是数组');
  assert.ok(Array.isArray(body.enabledIds), 'enabledIds 必须是数组（可同时启用多条）');
  assert.equal(typeof body.activeId, 'string', 'activeId 必须是字符串（空串 = 没启用）');
  assert.ok('active' in body, '必须回 active（当前生效的 EPG 明细，可为 null）');
});

test('契约 · 缓存：/api/cache/stats 六类分区各有 key/label/storage/maxBytes，total 是 {bytes,maxBytes}', async () => {
  const body = (await readOnly('/api/cache/stats')) as {
    categories?: Array<{ key?: unknown; label?: unknown; storage?: unknown; maxBytes?: unknown; bytes?: unknown }>;
    total?: { bytes?: unknown; maxBytes?: unknown };
  };
  assert.ok(Array.isArray(body.categories), 'categories 必须是数组');
  assert.equal(body.categories.length, 6, '六类缓存（cover/toc/content/manga/image/localbook）必须一条不少');
  for (const c of body.categories) {
    assert.equal(typeof c.key, 'string', '每类必须有 key');
    assert.equal(typeof c.label, 'string', '每类必须有可显示的 label');
    assert.ok(c.storage === 'server' || c.storage === 'browser', `${String(c.key)} 的 storage 只能是 server/browser`);
    assert.equal(typeof c.maxBytes, 'number', `${String(c.key)} 必须有配额 maxBytes`);
  }
  const keys = body.categories.map((c) => String(c.key));
  assert.deepEqual(keys.slice().sort(), ['content', 'cover', 'image', 'localbook', 'manga', 'toc'], '六类 key 固定');
  assert.equal(typeof body.total?.bytes, 'number', 'total.bytes 必须是数字');
  assert.equal(typeof body.total?.maxBytes, 'number', 'total.maxBytes 必须是数字');
});

test('契约 · 音频缓存：/api/audio/stats 的数值字段与 overQuota 布尔固定且只读', async () => {
  const body = (await readOnly('/api/audio/stats')) as Record<string, unknown>;
  for (const k of ['bytes', 'items', 'maxBytes', 'books', 'streamBytes', 'streamItems', 'manualBytes', 'manualItems', 'unsupported']) {
    assert.equal(typeof body[k], 'number', `audio/stats.${k} 必须是数字`);
  }
  assert.equal(typeof body.overQuota, 'boolean', 'overQuota 必须是布尔（前端按它显示告警条）');
  assert.ok(Array.isArray(body.bookList), 'bookList 必须是数组');
});

test('契约 · 音频任务：/api/audio/jobs 与 /history 的 jobs 数组与上限字段固定且只读', async () => {
  const jobs = (await readOnly('/api/audio/jobs')) as { jobs?: unknown };
  assert.ok(Array.isArray(jobs.jobs), 'audio/jobs 必须回 jobs 数组');

  const history = (await readOnly('/api/audio/jobs/history')) as { jobs?: unknown; max?: unknown; ttlMs?: unknown };
  assert.ok(Array.isArray(history.jobs), 'audio/jobs/history 必须回 jobs 数组');
  assert.equal(typeof history.max, 'number', 'history.max 是保留条数上限（数字）');
  assert.equal(typeof history.ttlMs, 'number', 'history.ttlMs 是保留时长（数字）');
});

test('契约 · 备份与代理：backup/options、backup/modes、network-proxy 形状固定且只读（GET 不落文件）', async () => {
  const options = (await readOnly('/api/backup/options')) as {
    options?: Array<{ id?: unknown; label?: unknown; defaultOn?: unknown }>;
    defaultOn?: unknown;
    unsupported?: unknown;
  };
  assert.ok(Array.isArray(options.options) && options.options.length > 0, 'backup/options 必须列出可备份项');
  for (const o of options.options) {
    assert.equal(typeof o.id, 'string', '每个备份项必须有 id');
    assert.equal(typeof o.label, 'string', '每个备份项必须有 label');
    assert.equal(typeof o.defaultOn, 'boolean', '每个备份项必须有 defaultOn（前端勾选默认值）');
  }
  assert.ok(Array.isArray(options.defaultOn), 'defaultOn 必须是 id 数组');
  assert.ok(Array.isArray(options.unsupported), 'unsupported 必须说明上游有、本仓不支持的项');

  const modes = (await readOnly('/api/backup/modes')) as Record<string, unknown>;
  assert.ok('full' in modes && 'legado' in modes, 'backup/modes 必须同时给 full 与 legado 两套口径');
  for (const mode of ['full', 'legado']) {
    const m = modes[mode] as { options?: unknown; defaultOn?: unknown };
    assert.ok(Array.isArray(m.options) && m.options.length > 0, `${mode} 模式必须列出可备份项`);
    assert.ok(Array.isArray(m.defaultOn), `${mode} 模式必须有 defaultOn 数组`);
  }

  const proxy = (await readOnly('/api/network-proxy')) as { enabled?: unknown; url?: unknown };
  assert.equal(typeof proxy.enabled, 'boolean', 'network-proxy.enabled 必须是布尔');
  assert.equal(typeof proxy.url, 'string', 'network-proxy.url 必须是字符串（空串 = 未配置）');
});

test('契约 · 用户规则：四类规则的 total === 数组长度，且只读', async () => {
  const cases: Array<[string, string]> = [
    ['/api/user/groups', 'groups'],
    ['/api/user/replace-rules', 'rules'],
    ['/api/user/dict-rules', 'rules'],
    ['/api/user/highlight-rules', 'rules'],
    ['/api/user/bookmarks', 'bookmarks'],
    ['/api/user/book-memos', 'memos'],
  ];
  for (const [url, field] of cases) {
    const body = (await readOnly(url)) as Record<string, unknown>;
    assert.ok(Array.isArray(body[field]), `${url} 必须回 ${field} 数组`);
    assert.equal(typeof body.total, 'number', `${url} 必须回 total`);
    assert.equal(body.total, (body[field] as unknown[]).length, `${url} 的 total 必须等于 ${field} 条数`);
  }
});

test('契约 · 用户偏好：/api/user/prefs 的关键字段类型固定且只读', async () => {
  const body = (await readOnly('/api/user/prefs')) as Record<string, unknown>;
  for (const k of ['bgAlpha', 'lineSpacingExtra', 'headerMode', 'footerMode', 'bookshelfSort', 'chineseConverterType']) {
    assert.equal(typeof body[k], 'number', `prefs.${k} 必须是数字`);
  }
  for (const k of ['enableReadRecord', 'headerTransparent', 'footerTransparent', 'manualReplaceRuleEnabled']) {
    assert.equal(typeof body[k], 'boolean', `prefs.${k} 必须是布尔`);
  }
  for (const k of ['bgStr', 'bgStrNight', 'highlightLastStyle', 'headerLineStyle']) {
    assert.equal(typeof body[k], 'string', `prefs.${k} 必须是字符串`);
  }
  assert.ok(typeof body.cover === 'object' && body.cover !== null, 'prefs.cover 必须是对象（封面取用策略）');
});

test('契约 · 系统自检：errors/identity 形状固定且路径落在本次临时数据目录内', async () => {
  const errors = (await readOnly('/api/system/errors')) as { logDir?: unknown; files?: unknown; recent?: unknown };
  assert.equal(typeof errors.logDir, 'string', 'system/errors 必须回 logDir');
  assert.equal(errors.logDir, path.join(dataDir, 'logs'), 'logDir 必须是 <YUEDU_DATA_DIR>/logs');
  assert.ok(Array.isArray(errors.files), 'files 必须是数组');
  assert.ok(Array.isArray(errors.recent), 'recent 必须是数组');

  const id = (await readOnly('/api/system/identity')) as Record<string, unknown>;
  assert.equal(id.app, 'yuedu', 'identity.app 是本服务的固定标识');
  assert.equal(typeof id.mode, 'string', 'identity.mode 必须是字符串（standalone/desktop）');
  assert.equal(id.dataDir, dataDir, 'identity.dataDir 必须是本次临时目录');
  assert.equal(typeof id.port, 'number', 'identity.port 必须是数字');
  assert.equal(id.pid, process.pid, 'identity.pid 必须是本进程');
  assert.equal(id.sourceDb, path.join(dataDir, 'yuedu.db'), 'sourceDb 必须落在同一数据目录');
});

test('契约 · 资产与书架更新：assets/stats、shelf-update 形状固定且只读', async () => {
  const assets = (await readOnly('/api/assets/stats')) as Record<string, unknown>;
  for (const k of ['count', 'bytes', 'stale', 'broken', 'ttlDays', 'maxBytes']) {
    assert.equal(typeof assets[k], 'number', `assets/stats.${k} 必须是数字`);
  }
  assert.ok(typeof assets.byKind === 'object' && assets.byKind !== null, 'byKind 必须是对象（按资产类型分桶）');
  assert.equal(typeof assets.manifest, 'string', 'manifest 必须回报清单文件路径');
  assert.ok(String(assets.manifest).startsWith(dataDir), 'manifest 必须落在本次临时数据目录内');

  const shelf = (await readOnly('/api/shelf-update')) as Record<string, unknown>;
  assert.equal(typeof shelf.running, 'boolean', 'shelf-update.running 必须是布尔');
  assert.ok(Array.isArray(shelf.results), 'results 必须是数组');
  assert.ok(Array.isArray(shelf.updatedNames), 'updatedNames 必须是数组');
  const cfg = shelf.config as { enabled?: unknown; intervalMin?: unknown } | undefined;
  assert.equal(typeof cfg?.enabled, 'boolean', 'config.enabled 必须是布尔');
  assert.equal(typeof cfg?.intervalMin, 'number', 'config.intervalMin 必须是数字');
});

test('契约 · 浏览器簇：browser/context 与 remote-browser/status 形状固定且只读', async () => {
  const ctx = (await readOnly('/api/browser/context')) as { enabled?: unknown; env?: unknown };
  assert.equal(typeof ctx.enabled, 'boolean', 'browser/context.enabled 必须是布尔（是否共享宿主浏览器）');
  assert.equal(typeof ctx.env, 'boolean', 'browser/context.env 必须是布尔（环境变量是否指定）');

  const status = (await readOnly('/api/remote-browser/status')) as { ok?: unknown; sessions?: unknown };
  assert.equal(status.ok, true, 'remote-browser/status 必须回 ok:true');
  assert.equal(typeof status.sessions, 'number', 'sessions 是当前会话数（数字）');
});

test('契约 · API 404：POST 与嵌套未知路径回同一份 JSON（不许落 SPA 兜底）', async () => {
  for (const [method, url] of [
    ['POST', '/api/__not_a_route__'],
    ['GET', '/api/user/__nope__'],
    ['DELETE', '/api/system/__nope__'],
  ] as const) {
    const res = await handle.app.inject({ method, url, ...(method === 'POST' ? { payload: {} } : {}) });
    assert.equal(res.statusCode, 404, `${method} ${url} 必须是 404`);
    assert.match(String(res.headers['content-type']), /application\/json/, `${method} ${url} 必须回 JSON`);
    // R23 SRV-05：所有未知路由共用同一 envelope（不再有 `{error:'NOT_FOUND',path}` 的旧形状）
    const body = JSON.parse(res.body) as { error: { code: string; detail?: { method?: string; path?: string } }; requestId?: string };
    assert.equal(body.error.code, 'NOT_FOUND', `${method} ${url} 错误码必须是 NOT_FOUND`);
    assert.deepEqual(body.error.detail, { method, path: url }, `${method} ${url} detail 必须带方法与路径`);
    assert.equal(typeof body.requestId, 'string', `${method} ${url} 必须带 requestId`);
  }
});

test('契约 · CORS 白名单：放行来源回显自身 + Vary: Origin，静态心跳仍禁缓存', async () => {
  const allowed = await handle.app.inject({
    method: 'GET',
    url: '/api/health',
    headers: { origin: 'http://localhost:5173' },
  });
  assert.equal(allowed.statusCode, 200);
  assert.equal(allowed.headers['access-control-allow-origin'], 'http://localhost:5173', '白名单来源必须回显自身（不是 *）');
  assert.notEqual(allowed.headers['access-control-allow-origin'], '*', 'ACAO 永远不许是通配（#154）');
  assert.equal(allowed.headers.vary, 'Origin', '回显来源必须带 Vary: Origin（否则中间缓存会串源）');
  assert.equal(allowed.headers['cache-control'], 'no-store', '心跳即使在跨源请求下也必须禁缓存');
});
