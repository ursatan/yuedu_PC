/**
 * `#921` 一次性修复：把「书上引用了、但 book_groups 里不存在的分组」按备份补回。
 *
 * 线上现场：1029 本书 `group = 8`，但 `book_groups` 没有 `groupId = 8` 的记录
 * ⇒ 前端按 `isUngrouped()` 全部归到「未分组」。
 *
 * 本脚本**只新增分组定义，不修改任何书的行**：
 * - 补上 8 号组后，已有 `group=8` 的书会立刻出现在该组（回填完成）；
 * - 回滚 = 删除脚本新增的那几行分组（书仍保留 group 位，回到未分组，与修复前一致）。
 *
 * 用法：
 *   npx tsx scripts/repair-shelf-groups-921.mts                 # 只读预检（默认）
 *   npx tsx scripts/repair-shelf-groups-921.mts --apply         # 实际写库（会生成回滚报告）
 *   npx tsx scripts/repair-shelf-groups-921.mts --rollback      # 按最近一次报告回滚
 *
 * 可选：--db=<path> --backup=<path> --report=<path>
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readZip } from '../packages/facade/src/zip-writer.ts';

interface Args {
  apply: boolean;
  rollback: boolean;
  db: string;
  backup: string;
  report: string;
}

function parseArgs(argv: string[]): Args {
  const get = (name: string, dflt: string) => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : dflt;
  };
  return {
    apply: argv.includes('--apply'),
    rollback: argv.includes('--rollback'),
    db: get('db', 'data/yuedu.db'),
    backup: get('backup', 'data/backup.zip'),
    report: get('report', 'data/logs/shelf-group-repair-921.json'),
  };
}

const MAX_GROUPS = 52; // 与 Web 端 SHELF_GROUP_MAX 一致

interface GroupRow {
  groupId: number;
  groupName: string;
}

interface BackupGroup {
  groupId?: unknown;
  groupName?: unknown;
  order?: unknown;
  show?: unknown;
  bookSort?: unknown;
  enableRefresh?: unknown;
  onlyUpdateRead?: unknown;
  cover?: unknown;
}

function readBackupGroups(zipPath: string): Map<number, BackupGroup> {
  const out = new Map<number, BackupGroup>();
  if (!fs.existsSync(zipPath)) return out;
  try {
    const files = readZip(new Uint8Array(fs.readFileSync(zipPath)));
    const bytes = files.get('bookGroup.json') ?? files.get('bookGroups.json');
    if (!bytes) return out;
    const arr = JSON.parse(new TextDecoder().decode(bytes)) as BackupGroup[];
    for (const g of arr) {
      const id = Number(g?.groupId);
      if (Number.isInteger(id) && id > 0) out.set(id, g);
    }
  } catch (e) {
    console.warn(`[warn] 读取备份分组失败（继续，只缺组名回填）：${(e as Error).message}`);
  }
  return out;
}

/** mask 里引用到的 2 的幂（只看正数用户分组位） */
function referencedBits(mask: number): number[] {
  const bits: number[] = [];
  if (!(mask > 0)) return bits;
  for (let bit = 1, i = 0; i < MAX_GROUPS && bit <= mask; bit *= 2, i++) {
    if (Math.floor(mask / bit) % 2 === 1) bits.push(bit);
  }
  return bits;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.db)) throw new Error(`数据库不存在：${args.db}`);

  if (args.rollback) {
    if (!fs.existsSync(args.report)) throw new Error(`没有找到修复报告：${args.report}`);
    const rep = JSON.parse(fs.readFileSync(args.report, 'utf8')) as { createdGroupIds?: number[] };
    const ids = (rep.createdGroupIds ?? []).filter((n) => Number.isInteger(n));
    const db = new DatabaseSync(args.db);
    const del = db.prepare('DELETE FROM book_groups WHERE groupId = ?');
    db.exec('BEGIN');
    try {
      for (const id of ids) del.run(id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    fs.renameSync(args.report, `${args.report}.rolledback`);
    console.log(`[rollback] 已删除 ${ids.length} 个分组：${ids.join(',')}（书的 group 位未动）`);
    db.close();
    return;
  }

  const db = new DatabaseSync(args.db, { readOnly: !args.apply });
  const groups = db.prepare('SELECT groupId, groupName FROM book_groups').all() as unknown as GroupRow[];
  const have = new Set(groups.map((g) => g.groupId));
  const total = (db.prepare('SELECT COUNT(*) c FROM books').get() as { c: number }).c;

  const masks = db.prepare('SELECT "group" g, COUNT(*) c FROM books GROUP BY "group"').all() as Array<{ g: number; c: number }>;
  const missing = new Map<number, number>();
  for (const row of masks) {
    for (const bit of referencedBits(row.g)) {
      if (!have.has(bit)) missing.set(bit, (missing.get(bit) ?? 0) + row.c);
    }
  }

  console.log(`数据库：${args.db}`);
  console.log(`书：${total} 本；分组：${groups.length} 个（${groups.map((g) => `${g.groupId}:${g.groupName}`).join(', ') || '空'}）`);
  if (!missing.size) {
    console.log('没有悬空分组位，无需修复。');
    db.close();
    return;
  }

  const backup = readBackupGroups(args.backup);
  const plan: Array<{ groupId: number; groupName: string; books: number; backup: BackupGroup }> = [];
  for (const [id, books] of [...missing.entries()].sort((a, b) => a[0] - b[0])) {
    const b = backup.get(id);
    plan.push({ groupId: id, groupName: String(b?.groupName ?? '').trim() || `恢复分组${id}`, books, backup: b ?? {} });
  }

  console.log('\n待补分组（只新增 book_groups，不改书的行）：');
  for (const p of plan) {
    const origins = db
      .prepare('SELECT origin, COUNT(*) c FROM books WHERE "group" = ? GROUP BY origin ORDER BY c DESC LIMIT 3')
      .all(p.groupId) as Array<{ origin: string; c: number }>;
    console.log(
      `  groupId=${p.groupId} name=${p.groupName} 影响 ${p.books} 本；来源：${origins.map((o) => `${o.origin}(${o.c})`).join(', ') || '-'}`,
    );
  }
  const affected = plan.reduce((s, p) => s + p.books, 0);
  console.log(`合计影响 ${affected} 本书；这些书会从「未分组」移动到上述分组，总书数不变。`);

  if (!args.apply) {
    console.log('\n[dry-run] 未写库。确认后加 --apply；回滚用 --rollback（删除本次新增的分组行）。');
    db.close();
    return;
  }

  const insert = db.prepare(
    `INSERT INTO book_groups (groupId, groupName, cover, "order", enableRefresh, show, bookSort, onlyUpdateRead)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  db.exec('BEGIN');
  try {
    for (const p of plan) {
      const b = p.backup;
      insert.run(
        p.groupId,
        p.groupName,
        typeof b.cover === 'string' ? b.cover : null,
        Number.isFinite(Number(b.order)) ? Number(b.order) : 0,
        b.enableRefresh === false ? 0 : 1,
        b.show === false ? 0 : 1,
        Number.isFinite(Number(b.bookSort)) ? Number(b.bookSort) : -1,
        b.onlyUpdateRead === true ? 1 : 0,
      );
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  fs.mkdirSync(path.dirname(args.report), { recursive: true });
  fs.writeFileSync(
    args.report,
    JSON.stringify(
      { at: new Date().toISOString(), db: args.db, createdGroupIds: plan.map((p) => p.groupId), groups: plan },
      null,
      2,
    ),
  );
  console.log(`\n[apply] 已新增 ${plan.length} 个分组；回滚报告：${args.report}`);
  db.close();
}

main();
