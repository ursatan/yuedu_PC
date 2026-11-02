#!/usr/bin/env node
/**
 * 清理 `data/kv.json` 里已不存在的源留下的 `source-var:<sourceId>` 孤儿键。
 *
 * 用法：
 *   node scripts/kv-prune-orphans.mjs            # 只报告，不写盘
 *   node scripts/kv-prune-orphans.mjs --write     # 备份 + 原子写入
 *
 * ⚠️ 服务进程会把内存里的 kv 回写磁盘：3000 端口在跑时先停服务再清理，
 *    否则清理结果会被下一次回写覆盖。本脚本不杀进程。
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dry = !process.argv.includes('--write');
const KV = 'data/kv.json';
const DB = 'data/yuedu.db';
const PREFIX = 'source-var:';

const raw = JSON.parse(fs.readFileSync(KV, 'utf8'));
const db = new DatabaseSync(DB, { readOnly: true });
const ids = new Set(db.prepare('select id from sources').all().map((r) => r.id));
db.close();

const keys = Object.keys(raw).filter((k) => k.startsWith(PREFIX));
const orphans = keys.filter((k) => !ids.has(k.slice(PREFIX.length)));
console.log(`source-var 键 ${keys.length} 个｜孤儿 ${orphans.length} 个`);

if (orphans.length) {
  console.log('被删键（截断显示）：');
  for (const k of orphans) console.log('  ', k.length > 46 ? `${k.slice(0, 44)}…` : k);
}

if (!dry && orphans.length) {
  for (const k of orphans) delete raw[k];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
  const backup = `data/kv.json.bak${stamp}`;
  fs.copyFileSync(KV, backup);
  const tmp = path.join('data', `.kv.json.prune-${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(raw, null, 2), 'utf8');
  const check = JSON.parse(fs.readFileSync(tmp, 'utf8'));
  if (Object.keys(check).length !== Object.keys(raw).length) throw new Error('临时文件键数不符');
  fs.renameSync(tmp, KV);
  const kept = Object.keys(check).filter((k) => k.startsWith(PREFIX)).length;
  console.log(`已原子写入：source-var 键 ${keys.length} → ${kept}｜备份 ${backup}`);
} else if (!dry) {
  console.log('没有孤儿键，未写盘');
}
