// `#640` 追加审计：`data/kv.json` 里的 `source-var:` 键按 **源 id** 索引，
// 历史 id 折叠/复用时变量袋会“串源”。这里只统计孤儿键（当前 sources 表里没有该 id），不改数据。
import fs from 'node:fs';
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const db = new DatabaseSync('data/yuedu.db', { readOnly: true });
const ids = new Set(db.prepare('SELECT id FROM sources').all().map((r) => r.id));
const kv = JSON.parse(fs.readFileSync('data/kv.json', 'utf8'));
const keys = Object.keys(kv).filter((k) => k.startsWith('source-var:'));
const orphans = keys.filter((k) => !ids.has(k.slice('source-var:'.length)));
console.log('source-var keys', keys.length, 'live ids', ids.size, 'orphans', orphans.length);
const folded = orphans.filter((k) => /source-var:_+(\-\w+)?$/.test(k));
console.log('orphan 折叠形态', folded.length, JSON.stringify(folded));
console.log('前 20 个孤儿', JSON.stringify(orphans.slice(0, 20)));
