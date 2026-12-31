/**
 * R122（F-26 二期①）**同书 `detail` 的 60s 短 TTL + 并发合并** —— 服务端（HTTP 层）回归锁。
 *
 * `packages/facade` 里的 `detail-share-122.test.ts` 锁的是 hub 语义（引擎调用数 / 帧广播 /
 * 失败不缓存 / 两条绕行）；这里补的是**真实链路**：真 `createApp()` + 真本地上游站点 +
 * 真 Legado 规则解析 ⇒ `POST /api/run detail`，看**上游收到的请求数**是否不涨。
 *
 * ⚠️ 这个文件也是 **R122b 的判据**：`apps/server` 里只要跑过一次引擎，JS 沙箱 worker 池就会
 * 留下一个 ref 的 MessagePort ⇒ 不显式 `dispose()` 的话**用例跑完进程也不退出**
 * （`pnpm -r test` 整包挂住，实测 `getActiveResourcesInfo()` = `PipeWrap,PipeWrap,MessagePort`）。
 * 它跑的是普通 `node:test`（没有 `--test-force-exit`）：能跑完并退出，就说明
 * `app-dispose.ts` 的 `disposeSandbox` 那一步真的接上了。
 *
 * 判据（与登记册 §3.3 R122 一致）：
 *  ① 冷请求真打源站（`hits > 0`，目录 3 章）；
 *  ② 60s 内第二次 ⇒ `hits` **不涨**，且响应 ≤100 ms（内存命中）；
 *  ③ `extra.refreshToc` 必须真打源站（R119 目录回写要最新章节地址），且不污染普通缓存；
 *  ④ 删源 ⇒ 缓存失效（重新导入后必须重抓）；源不在表里时直接失败、不打源站。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import type { AppHandle } from '../app';

let handle: AppHandle;
let dataDir = '';
let origin = '';
let closeUpstream: () => Promise<void> = async () => {};
/** 上游被请求的次数（判据「不再打源站」的唯一凭据） */
let hits = 0;
let sourceId = '';
/** 造源用的原始规则（④ 删源后按同一份重新导入） */
let srcRaw: Record<string, unknown> = {};

const CHAPTERS = [1, 2, 3];
const BOOK_HTML = `<!doctype html><html><body>
  <h1 class="name">R122 桩书</h1>
  <div class="author">桩作者</div>
  <ul id="list">${CHAPTERS.map((i) => `<li><a href="/c/${i}.html">第${i}章</a></li>`).join('')}</ul>
</body></html>`;

const req = (extra?: Record<string, unknown>): string =>
  JSON.stringify({ sourceId, action: 'detail', id: JSON.stringify({ bookUrl: `${origin}/book/1/` }), ...(extra ? { extra } : {}) });

/** `inject` 传字符串 payload 必须自己带 content-type（否则 fastify 回 415） */
function post(payload: string) {
  return handle.app.inject({
    method: 'POST',
    url: '/api/run',
    headers: { 'content-type': 'application/json' },
    payload,
  });
}

async function runDetail(extra?: Record<string, unknown>): Promise<{ chapters: number; ms: number }> {
  const t0 = Date.now();
  const r = await post(req(extra));
  const ms = Date.now() - t0;
  assert.equal(r.statusCode, 200, `detail 失败：${r.body.slice(0, 300)}`);
  const body = r.json() as { chapters?: unknown[] };
  return { chapters: Array.isArray(body.chapters) ? body.chapters.length : -1, ms };
}

before(async () => {
  const server = createServer((_req, res) => {
    hits += 1;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(BOOK_HTML);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  origin = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  closeUpstream = () =>
    new Promise<void>((r) => {
      server.closeAllConnections?.();
      server.close(() => r());
    });

  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r122-'));
  // ★ 必须在 createApp() 之前就位（路径常量是装配时读 env 算出来的）
  Object.assign(process.env, {
    YUEDU_DATA_DIR: dataDir,
    YUEDU_STALL_WATCH: '0',
    YUEDU_LOG_SINK: '0',
    YUEDU_BATCH_PROCESS: '0',
    YUEDU_DOCTOR_PATROL: '0',
    YUEDU_PATROL: '0',
  });
  const { createApp } = await import('../app');
  handle = createApp();
  await handle.app.ready();

  srcRaw = {
    bookSourceName: 'R122 详情缓存桩',
    bookSourceUrl: origin,
    bookSourceType: 0,
    searchUrl: `${origin}/s?q={{key}}`,
    ruleSearch: { bookList: '.item', name: 'a@text', bookUrl: 'a@href' },
    ruleBookInfo: { name: 'h1@name', author: '.author@text', tocUrl: '/book/1/' },
    ruleToc: { chapterList: '#list li', chapterName: 'a@text', chapterUrl: 'a@href' },
  };
  const r = await handle.app.inject({ method: 'POST', url: '/api/sources', payload: srcRaw });
  assert.equal(r.statusCode, 200, `造源失败：${r.body}`);
  sourceId = String((r.json() as { id?: string }).id ?? '');
  assert.ok(sourceId, 'POST /api/sources 应回 id');
});

after(async () => {
  try {
    await handle?.app.close();
  } finally {
    // R122b：`dispose()` 会停掉 KV 写线程 + 释放 JS 沙箱 worker 池 —— 漏了这一步，本文件跑完
    // 进程就不会退出（`worker.unref()` 挡不住交换过消息后的 ref MessagePort）。
    handle?.dispose();
    await closeUpstream();
    // Windows：sqlite 句柄 fire-and-forget 关闭 ⇒ 删不掉就留着（同 sources-summary-104）
    if (dataDir) {
      try {
        fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 });
      } catch {
        /* EBUSY：留给系统清 */
      }
    }
  }
});

test('R122 ① 冷请求真打源站（3 章目录）', async () => {
  const r = await runDetail();
  assert.equal(r.chapters, CHAPTERS.length);
  assert.ok(hits > 0, '首次必须真的请求源站');
});

test('R122 ② 60s 内第二次同书 detail 不打源站（内存命中 ≤100ms）', async () => {
  const before = hits;
  const r = await runDetail();
  assert.equal(r.chapters, CHAPTERS.length, '命中缓存也要给出同一个目录');
  assert.equal(hits, before, '60s 内第二次 detail 仍打了源站 ⇒ 短 TTL 没生效');
  assert.ok(r.ms < 100, `内存命中应远快于一次抓取，实测 ${r.ms}ms`);
});

test('R122 ③ extra.refreshToc 必须真打源站，且不污染普通缓存', async () => {
  const before = hits;
  const r = await runDetail({ refreshToc: true });
  assert.equal(r.chapters, CHAPTERS.length);
  assert.ok(hits > before, 'refreshToc 是「要最新目录地址」 ⇒ 必须绕开 60s 缓存');
  const again = hits;
  await runDetail();
  assert.equal(hits, again, 'refreshToc 那次不能把普通键的缓存顶掉（否则每次目录回写都会让后续请求重抓）');
});

test('R122 ④ 删源 ⇒ 缓存失效（重新导入后必须重抓）', async () => {
  const del = await handle.app.inject({ method: 'DELETE', url: `/api/sources/${encodeURIComponent(sourceId)}` });
  assert.equal(del.statusCode, 200, del.body);
  const before = hits;
  const gone = await post(req());
  assert.notEqual(gone.statusCode, 200, '源已删除 ⇒ 不能从缓存里复活一份目录');
  assert.equal(hits, before, '源都不在注册表里，不该打源站');

  // 同一 URL ⇒ 同一 id：重新导入后必须是一次冷抓取（`removeSource` 清缓存）
  const back = await handle.app.inject({ method: 'POST', url: '/api/sources', payload: srcRaw });
  assert.equal(back.statusCode, 200, back.body);
  const r = await runDetail();
  assert.equal(r.chapters, CHAPTERS.length);
  assert.ok(hits > before, '删源/重新导入后仍命中旧目录 ⇒ 缓存没失效（规则变了会拿旧数据）');
});
