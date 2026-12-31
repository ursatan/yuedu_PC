/**
 * R117（F-25 方案 A）存储层：`raw_boot`（启动用轻量 raw）的写入 / 读取 / 回填。
 *
 * 判据三条（对应方案的三个风险点）：
 *  ① 写入时**自动**维护 `raw_boot`（完整 `raw` 一个字节都不动）；
 *  ② 启动装载读到的 `raw` 是轻量版（缺 `jsLib`/`ruleContent`）且带 `lite` 标记，`get()` 仍是完整版；
 *  ③ 老库（schema v1，没有该列）能自动加列并**回填**，第二次启动才真正只读轻量版。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SourceDb } from '@yuedu/core';
import type { EngineHub } from '@yuedu/facade';
import { EngineHub as RealHub } from '@yuedu/facade';
import { SourceDbLayer } from '../source-db';

const FULL = {
  bookSourceUrl: 'https://lite.test/',
  bookSourceName: '轻量测试源',
  searchUrl: 'https://lite.test/s?q={{key}}',
  jsLib: 'var BIG = "x".repeat(64);',
  ruleContent: { content: '.book-content@text' },
};

function tmpFile(): { dir: string; file: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'yuedu-r117-'));
  return { dir, file: path.join(dir, 'yuedu.db') };
}

test('R117 ①写入：raw_boot 自动生成（完整 raw 不动），启动读表拿到 lite', () => {
  const { dir, file } = tmpFile();
  const { db } = SourceDb.open({ file, create: true });
  try {
    db.upsert({ id: 'src1', raw: FULL });
    const row = db.loadWithStats().rows.find((r) => r.id === 'src1');
    assert.ok(row, '应能读回这一行');
    assert.equal(row.lite, true, '启动读表必须标记 lite');
    const lite = row.raw as Record<string, unknown>;
    assert.equal(lite['jsLib'], undefined, 'lite 版不能带 jsLib');
    assert.equal(lite['ruleContent'], undefined, 'lite 版不能带 ruleContent');
    assert.equal(lite['bookSourceName'], '轻量测试源', '其余字段必须原样保留');

    const full = db.get('src1')!.raw as Record<string, unknown>;
    assert.equal(full['jsLib'], FULL.jsLib, 'get() 必须给完整 raw');
    assert.deepEqual(full['ruleContent'], FULL.ruleContent);
    assert.equal(db.backfillBoot(), 0, '新写过的行不需要回填');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R117 ②老库（v1 无 raw_boot）：自动加列 → 首次读完整 → backfill 一次 → 之后读轻量', () => {
  const { dir, file } = tmpFile();
  try {
    // 手搓一份 v1 表（没有 raw_boot 列），模拟用户升级前的库
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE sources (
      id TEXT PRIMARY KEY, identity TEXT NOT NULL DEFAULT '', name TEXT,
      kind TEXT NOT NULL DEFAULT 'legado', raw TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, search_enabled INTEGER NOT NULL DEFAULT 1,
      explore_enabled INTEGER NOT NULL DEFAULT 1, custom_order INTEGER NOT NULL DEFAULT 0,
      added_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)`);
    old.prepare('INSERT INTO sources(id, identity, name, kind, raw) VALUES(?,?,?,?,?)')
      .run('old1', 'https://lite.test/', '轻量测试源', 'legado', JSON.stringify(FULL));
    old.close();

    const { db } = SourceDb.open({ file });
    try {
      const first = db.loadWithStats().rows.find((r) => r.id === 'old1')!;
      assert.equal(first.lite, undefined, '没有 raw_boot 时只能读完整版（第一次启动的代价）');
      assert.equal((first.raw as Record<string, unknown>)['jsLib'], FULL.jsLib);

      assert.equal(db.backfillBoot(), 1, '应回填 1 行');

      const second = db.loadWithStats().rows.find((r) => r.id === 'old1')!;
      assert.equal(second.lite, true, '回填之后启动读表就是 lite');
      assert.equal((second.raw as Record<string, unknown>)['jsLib'], undefined);
      assert.equal(db.backfillBoot(), 0, '已回填过就不再重复');
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * R117 ④：**写回不能把轻量版落库**。
 *
 * 这是方案 A 唯一能把数据弄丢的路径：启动装载进 hub 的是 lite raw，
 * 只要有人（置顶 / 打标 / 编辑回存 / 校验回放）改一改 `hub.sources` 里那条再落盘，
 * 库里那份 `jsLib`/`ruleContent` 就被永久抹掉。本测试锁住「落盘前先补水」。
 */
test('R117 ④落盘防抹除：lite 源经 persist 写回的是完整 raw（jsLib/ruleContent 不会丢）', () => {
  const { dir, file } = tmpFile();
  const { db } = SourceDb.open({ file, create: true });
  try {
    db.upsert({ id: 'src1', identity: 'https://lite.test/', raw: FULL });

    // 真 hub + 真装载层：`apply()` 会把 lite raw 装进来并挂上补水口
    const hub = new RealHub();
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

    const loaded = hub.sources.get('src1')!;
    assert.equal((loaded.raw as Record<string, unknown>)['jsLib'], undefined, '装进 hub 的必须是 lite（否则本测试没意义）');
    assert.equal(hub.hasLiteSource('src1'), true, '应挂着补水口');

    /**
     * ① 正确姿势（服务端所有写回路径都已改成这个）：**先补水再改** ⇒ 改动与完整规则一起落库。
     */
    const full = hub.fullSource('src1')!;
    (full.raw as Record<string, unknown>)['customOrder'] = 7;
    layer.remember('src1');
    layer.persist();

    const back = db.get('src1')!.raw as Record<string, unknown>;
    assert.equal(back['customOrder'], 7, '这次改动的字段要落库');
    assert.equal(back['jsLib'], FULL.jsLib, '★ 完整规则不能被轻量版覆盖掉');
    assert.deepEqual(back['ruleContent'], FULL.ruleContent, '★ ruleContent 同样不能丢');

    /**
     * ② 兜底姿势：万一有人在 lite 条目上改了再落盘（老写法），**规则也不许丢**
     *   —— 落盘前 `persist()` 会先按 id 取整行，库里那份 jsLib/ruleContent 原样写回。
     *   （这次改的 customOrder 会随补水被覆盖 —— 这正是所有写回路径都要「先补水再改」的原因。）
     */
    db.upsert({ id: 'src1', identity: 'https://lite.test/', raw: FULL });
    // 让 hub 重新处于 lite 状态：重新装载一次（apply 会再挂上补水口）
    layer.apply();
    const liteAgain = hub.sources.get('src1')!;
    assert.equal(hub.hasLiteSource('src1'), true);
    (liteAgain.raw as Record<string, unknown>)['customOrder'] = 9;
    layer.remember('src1');
    layer.persist();
    const back2 = db.get('src1')!.raw as Record<string, unknown>;
    assert.equal(back2['jsLib'], FULL.jsLib, '★ 即便按老写法落盘，完整规则也不许丢');
    assert.deepEqual(back2['ruleContent'], FULL.ruleContent, '★ ruleContent 同样不许丢');
  } finally {
    db.close();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows 上偶发 EBUSY（mmap 页未回收）：临时目录留给系统清理，别把真实断言错误盖掉 */
    }
  }
});
