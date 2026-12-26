/**
 * R65（B4 收口）**真删 + VACUUM**：删行只把页标成空闲，文件不会变小 —— 这条用例锁住
 * 「清空回收站之后 `freelist_count` 归零、文件真的缩」。
 *
 * 判据用 SQLite 自己报的逻辑大小（`page_count × page_size`），不看文件系统字节：
 * WAL / 簇取整 / 预分配都会让「文件大小」抖动，而空闲页是确定的。
 *
 * 三条：
 *  ① 灌一批大 raw 进回收站再删 ⇒ 压缩前 `freelistBefore > 0`、压缩后 `freelistAfter === 0` 且字节变小；
 *  ② 本来就紧凑的库再压 ⇒ `freelistBefore === 0`、`savedBytes === 0`（不是失败，只是没可回收的）；
 *  ③ 压缩不影响数据：回收站里的条目照样读得到（不是「压缩=清空」）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { SourceDb } from '../source-store/sqlite';

function openTemp(prefix: string): { file: string; db: SourceDb; root: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const file = path.join(root, 'yuedu.db');
  const { db } = SourceDb.open({ file, create: true });
  return { file, db, root };
}

function cleanup(root: string): void {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {
    /* Windows 句柄：交给系统临时目录回收 */
  }
}

test('R65 VACUUM：清空回收站后空闲页归零、字节变小', () => {
  const { db, root } = openTemp('yuedu-r65-vacuum-a-');
  try {
    // 每行 ~24KB 的 raw，200 行 ⇒ 空闲页足够多，压缩前后差异确定
    const big = 'x'.repeat(24 * 1024);
    for (let i = 0; i < 200; i += 1) {
      db.moveToTrash({
        id: `s${i}`,
        identity: `https://example.com/${i}`,
        name: `源 ${i}`,
        kind: 'legado',
        raw: { bookSourceName: `源 ${i}`, bookSourceUrl: `https://example.com/${i}`, filler: big },
        addedAt: Date.now(),
      });
    }
    assert.equal(db.trashList().length, 200, '回收站里应有 200 条');
    assert.equal(db.purgeAll(), 200, '永久删除应删掉 200 条');

    const r = db.vacuum();
    assert.ok(r.freelistBefore > 0, `删完应留下空闲页，实际 ${r.freelistBefore}`);
    assert.equal(r.freelistAfter, 0, 'VACUUM 之后不该再有空闲页');
    assert.ok(r.afterBytes < r.beforeBytes, `压缩后应变小：${r.beforeBytes} → ${r.afterBytes}`);
    assert.equal(r.savedBytes, r.beforeBytes - r.afterBytes, 'savedBytes 与前后差必须一致');
  } finally {
    db.close();
    cleanup(root);
  }
});

test('R65 VACUUM：本来就紧凑时是幂等的（savedBytes 0 不算失败）', () => {
  const { db, root } = openTemp('yuedu-r65-vacuum-b-');
  try {
    db.upsert({ id: 'k1', identity: 'https://example.com/k1', name: '小源', kind: 'legado', raw: { a: 1 } });
    const first = db.vacuum();
    const second = db.vacuum();
    assert.equal(second.freelistBefore, 0, '第二次压缩前不该有空闲页');
    assert.equal(second.freelistAfter, 0);
    assert.equal(second.savedBytes, 0, '没有空闲页时不该报「省了字节」');
    assert.equal(second.afterBytes, first.afterBytes, '幂等：两次压缩后字节一致');
  } finally {
    db.close();
    cleanup(root);
  }
});

test('R65 VACUUM 不碰数据：回收站条目压缩后照样在（压缩 ≠ 清空）', () => {
  const { db, root } = openTemp('yuedu-r65-vacuum-c-');
  try {
    db.moveToTrash({
      id: 'keep-me',
      identity: 'https://example.com/keep',
      name: '留着',
      kind: 'rss',
      raw: { bookSourceName: '留着', bookSourceUrl: 'https://example.com/keep' },
      addedAt: Date.now(),
    });
    db.vacuum();
    const list = db.trashList();
    assert.equal(list.length, 1, '压缩之后回收站条目必须还在');
    assert.equal(list[0]?.id, 'keep-me');
  } finally {
    db.close();
    cleanup(root);
  }
});
