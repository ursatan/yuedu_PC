/**
 * R123（F-25 二期）：`exploreUrl` / `loginUrl` 移出启动读表 + **能力事实落列**。
 *
 * ## 为什么需要这一轮（三条实测，1135 源真库）
 *  · R117 之后启动读表仍是 **8.18 MB**（`raw_boot`），read+parse 155 ms；
 *  · 其中 `exploreUrl` **2.08 MB（13.7%）**、`loginUrl` **0.94 MB（6.2%）** ——
 *    前者只有发现页要「有没有」，后者只有登录对话框要原始字符串；
 *  · 更糟的是 `ruleContent` 从 R117 起就不在启动读表里，而 `computeHasContentRule` 还要看它
 *    ⇒ **71 条订阅源**（有 `ruleContent`、无 `ruleDescription`）在启动态被误判成「没有正文规则」。
 *
 * ## 本文件锁五件事
 *  ① 判据仍在 `source-caps.ts`（唯一实现）—— `deriveSourceFacts` 只是转调；
 *  ② 写入时事实落列 + `raw_boot` 剥 4 个键，读回 `caps` 与 lite raw 都对；
 *  ③ 老库（R117 的 v2 口径，`boot_v` 为空）能自动回填升级，升级前读侧从 raw 现算；
 *  ④ **没有 deriver 的调用方**（CLI/迁移脚本）不剥这两个键 —— 否则事实永久丢失；
 *  ⑤ 端到端：重启后（lite 装载）`GET /api/sources` 的 `hasExplore` / `loginKind` 仍正确、
 *    `GET /api/sources/:id` 给完整 `loginUrl`、`GET /api/sources/:id/login` 仍认得出登录页。
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SourceDb, toBootRawJson } from '@yuedu/core';
import { EngineHub } from '@yuedu/facade';
import { SourceDbLayer } from '../source-db';
import { computeLoginKind, deriveSourceFacts } from '../source-caps';
import type { AppHandle } from '../app';

function tmpFile(): { dir: string; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r123-'));
  return { dir, file: path.join(dir, 'yuedu.db') };
}

const FULL = {
  bookSourceUrl: 'https://r123.test/',
  bookSourceName: 'R123 测试源',
  searchUrl: 'https://r123.test/s?q={{key}}',
  exploreUrl: 'https://r123.test/sort/all/{{page}}',
  loginUrl: 'https://r123.test/login',
  jsLib: 'var BIG = "x".repeat(64);',
  ruleContent: { content: '.book-content@text' },
};

/* ------------------------------------------------------------------ ① 判据 */

test('R123 ① `deriveSourceFacts` 只转调唯一实现（hasExplore / loginKind / hasContentRule）', () => {
  const legado = deriveSourceFacts('legado', { exploreUrl: 'https://a.test/{{page}}', loginUrl: 'https://a.test/login' });
  assert.equal(legado.hasExplore, true);
  assert.equal(legado.loginKind, 'url');
  assert.equal(legado.loginNeedBrowser, false);
  assert.equal(legado.hasContentRule, true, '非 rss 恒 true');

  const noExplore = deriveSourceFacts('legado', { bookSourceUrl: 'https://a.test/' });
  assert.equal(noExplore.hasExplore, false, 'legado 没有 exploreUrl ⇒ 无发现能力（对齐 BookSourcePart.hasExploreUrl）');
  assert.equal(noExplore.loginKind, 'none');

  // rss：没有发现开关 ≠ 没有发现能力（`#310` 的判据），且正文规则要看 `ruleContent`
  const rss = deriveSourceFacts('rss', { sourceUrl: 'https://f.test/feed', ruleContent: '.post@html' });
  assert.equal(rss.hasExplore, true);
  assert.equal(rss.hasContentRule, true, '★ 71 条订阅源的误判就死在这一格');
  const rssNoRule = deriveSourceFacts('rss', { sourceUrl: 'https://f.test/feed' });
  assert.equal(rssNoRule.hasContentRule, false);

  // JS 源（mainJs）：登录形态写在脚本里
  assert.deepEqual(
    computeLoginKind({ mainJs: 'function login(){}\nfunction loginUi(){}' }),
    { kind: 'js', needBrowser: false },
    '只有 loginUi 没有 loginAction 不算 ui ⇒ 落到 js',
  );
  assert.equal(computeLoginKind({ mainJs: 'function loginUi(){}\nfunction loginAction(){}\nfunction login(){}' }).kind, 'ui');
  assert.equal(computeLoginKind({ mainJs: 'function login(){}' }).kind, 'js');
});

/* ------------------------------------------------- ② 写入落列 / 读取回放 */

test('R123 ② 写入：raw_boot 剥掉 4 个键，事实落列；get() 仍是完整 raw', () => {
  const { dir, file } = tmpFile();
  const { db } = SourceDb.open({ file, create: true, facts: deriveSourceFacts });
  try {
    db.upsert({ id: 's1', raw: FULL });
    const row = db.loadWithStats().rows.find((r) => r.id === 's1')!;
    assert.equal(row.lite, true);
    const lite = row.raw as Record<string, unknown>;
    assert.equal(lite['exploreUrl'], undefined, 'lite 版不能带 exploreUrl');
    assert.equal(lite['loginUrl'], undefined, 'lite 版不能带 loginUrl');
    assert.equal(lite['jsLib'], undefined);
    assert.equal(lite['bookSourceName'], 'R123 测试源', '其余字段原样保留');

    assert.ok(row.caps, '必须带写入时算好的能力事实');
    assert.equal(row.caps!.hasExplore, true);
    assert.equal(row.caps!.loginKind, 'url');
    assert.equal(row.caps!.hasContentRule, true);

    const full = db.get('s1')!.raw as Record<string, unknown>;
    assert.equal(full['exploreUrl'], FULL.exploreUrl, 'get() 必须给完整 raw（编辑器/导出要用）');
    assert.equal(full['loginUrl'], FULL.loginUrl);
    assert.equal(db.backfillBoot(), 0, '新写过的行不需要回填');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* --------------------------------------------- ③ 老库（v2 口径）回填升级 */

test('R123 ③ v2 老库：升级前从 raw 现算，backfill 一次后事实落列', () => {
  const { dir, file } = tmpFile();
  try {
    // 手搓一份 R117 的 v2 库：有 raw_boot（只剥 jsLib/ruleContent），没有 boot_v 与能力列
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE sources (
      id TEXT PRIMARY KEY, identity TEXT NOT NULL DEFAULT '', name TEXT,
      kind TEXT NOT NULL DEFAULT 'legado', raw TEXT NOT NULL, raw_boot TEXT,
      enabled INTEGER NOT NULL DEFAULT 1, search_enabled INTEGER NOT NULL DEFAULT 1,
      explore_enabled INTEGER NOT NULL DEFAULT 1, custom_order INTEGER NOT NULL DEFAULT 0,
      added_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)`);
    old.prepare('INSERT INTO sources(id, identity, name, kind, raw, raw_boot) VALUES(?,?,?,?,?,?)')
      .run('v2', 'https://r123.test/', 'R123 测试源', 'legado', JSON.stringify(FULL), toBootRawJson(FULL, ['jsLib', 'ruleContent']));
    old.close();

    const { db } = SourceDb.open({ file, facts: deriveSourceFacts });
    try {
      const first = db.loadWithStats().rows.find((r) => r.id === 'v2')!;
      assert.equal(first.caps, undefined, 'v2 行没有列 ⇒ 不猜（调用方从 raw 现算）');
      assert.equal((first.raw as Record<string, unknown>)['exploreUrl'], FULL.exploreUrl, 'v2 口径的 raw_boot 里还带着 exploreUrl');

      assert.equal(db.backfillBoot(), 1, '应把这一行升级到 v3 口径');

      const second = db.loadWithStats().rows.find((r) => r.id === 'v2')!;
      assert.equal((second.raw as Record<string, unknown>)['exploreUrl'], undefined);
      assert.equal(second.caps?.hasExplore, true);
      assert.equal(second.caps?.loginKind, 'url');
      assert.equal(db.backfillBoot(), 0, '升级过就不再重复');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------- ④ 没有 deriver 的调用方：不许剥这两个键 */

test('R123 ④ CLI/迁移脚本（无 deriver）：继续写 v2 口径，事实不丢', () => {
  const { dir, file } = tmpFile();
  const { db } = SourceDb.open({ file, create: true });
  try {
    db.upsert({ id: 'cli1', raw: FULL });
    const row = db.loadWithStats().rows.find((r) => r.id === 'cli1')!;
    assert.equal(row.caps, undefined, '没有 deriver 就没有事实列');
    const lite = row.raw as Record<string, unknown>;
    assert.equal(lite['exploreUrl'], FULL.exploreUrl, '★ 不能剥：没列可补，剥了就是永久丢事实');
    assert.equal(lite['loginUrl'], FULL.loginUrl);
    assert.equal(lite['jsLib'], undefined, 'R117 的两个大字段照旧剥掉');
    assert.equal(db.backfillBoot(), 0, '无 deriver 时不碰列，也不重算');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* --------------------------------------------- ⑤ hub：lite 有 caps，补水即作废 */

test('R123 ⑤ hub：装载带 caps；fullSource() 补水后 caps 作废（改字段立刻生效）', () => {
  const { dir, file } = tmpFile();
  const { db } = SourceDb.open({ file, create: true, facts: deriveSourceFacts });
  try {
    db.upsert({ id: 's1', identity: 'https://r123.test/', raw: FULL });
    const hub = new EngineHub();
    hub.registerEngine({
      kind: 'legado',
      version: 't',
      capabilities: ['search'],
      detect: (raw: unknown) => typeof (raw as Record<string, unknown>)?.['bookSourceUrl'] === 'string',
      compile: (raw: unknown) => ({ ok: true, rule: raw, issues: [] }),
      async search() {
        return { items: [], page: { page: 1, pageCount: 1, total: 0, hasMore: false } };
      },
    } as unknown as Parameters<EngineHub['registerEngine']>[0]);
    const layer = new SourceDbLayer(db, hub);
    layer.apply();

    assert.equal((hub.sources.get('s1')!.raw as Record<string, unknown>)['exploreUrl'], undefined, 'hub 里是 lite');
    assert.equal(hub.sourceCaps('s1')?.hasExplore, true, 'lite 源的能力事实来自列');
    assert.equal(hub.sourceCaps('s1')?.loginKind, 'url');

    const full = hub.fullSource('s1')!;
    assert.equal((full.raw as Record<string, unknown>)['exploreUrl'], FULL.exploreUrl);
    assert.equal(hub.sourceCaps('s1'), undefined, '补水后 raw 完整 ⇒ 交由调用方现算（避免展示旧事实）');
  } finally {
    db.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows EBUSY：留给系统清 */
    }
  }
});

/* ------------------------------------------------------ ⑥ 端到端：重启一次 */

let handle: AppHandle | undefined;
let dataDir = '';

async function boot(): Promise<AppHandle> {
  const { createApp } = await import('../app');
  const h = createApp();
  await h.app.ready();
  return h;
}

async function closeApp(h: AppHandle | undefined): Promise<void> {
  if (!h) return;
  try {
    await h.app.close();
  } finally {
    h.dispose();
  }
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r123-e2e-'));
  // ★ 必须在 createApp() 之前就位（路径常量是装配时算出来的）
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';
  handle = await boot();
  const r = await handle.app.inject({ method: 'POST', url: '/api/sources', payload: FULL });
  assert.equal(r.statusCode, 200, `造源失败：${r.body}`);
});

after(async () => {
  await closeApp(handle);
  if (dataDir) {
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 });
    } catch {
      /* EBUSY：留给系统清 */
    }
  }
});

test('R123 ⑥ 重启后（lite 装载）：列表事实正确、/:id 给完整 loginUrl、登录端点仍可用', async () => {
  // 真·重启：关掉再开，启动装载走 `SourceDb.loadWithStats()`（lite + caps）
  await closeApp(handle);
  handle = await boot();
  const h = handle;

  const list = await h.app.inject({ method: 'GET', url: '/api/sources' });
  assert.equal(list.statusCode, 200);
  const body = list.json() as { sources: Array<Record<string, unknown>> };
  const one = body.sources.find((s) => s['id'] === 'https___r123_test') ?? body.sources.find((s) => String(s['name'] ?? '').includes('R123'));
  assert.ok(one, `列表里找不到刚造的源：${JSON.stringify(body.sources.map((s) => s['id']))}`);
  assert.equal(one!['hasExplore'], true, '★ 发现页判据必须来自列（raw 里已没有 exploreUrl）');
  assert.equal(one!['loginKind'], 'url', '★ 登录标记必须来自列（raw 里已没有 loginUrl）');
  assert.equal(one!['loginUrl'], undefined, 'lite 源的 loginUrl 不再下发（原始值在 /:id）');

  const detail = await h.app.inject({ method: 'GET', url: `/api/sources/${encodeURIComponent(String(one!['id']))}` });
  assert.equal(detail.statusCode, 200);
  const raw = (detail.json() as { raw?: Record<string, unknown> }).raw ?? {};
  assert.equal(raw['loginUrl'], FULL.loginUrl, '★ 编辑器/导出要完整 raw');

  const login = await h.app.inject({ method: 'GET', url: `/api/sources/${encodeURIComponent(String(one!['id']))}/login` });
  assert.equal(login.statusCode, 200);
  const plan = login.json() as { kind?: string; url?: string };
  assert.equal(plan.kind, 'url', '★ 登录对话框仍要认得出「打开登录页」形态');
  assert.equal(plan.url, FULL.loginUrl);
});
