/** 三种源存储形态的读写基准（2000 源规模）—— 结论只用这里的实测数字，不靠估 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DIR = 'tmp/bench-store';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(path.join(DIR, 'one-per-file'), { recursive: true });

// ---- 取材：真实源 raw（文件源 + 覆盖层） ----
const raws = [];
const srcDir = 'data/sources/book-482';
for (const f of fs.readdirSync(srcDir).filter((x) => x.endsWith('.json'))) {
  try { raws.push(JSON.parse(fs.readFileSync(path.join(srcDir, f), 'utf8'))); } catch {}
}
const ov = JSON.parse(fs.readFileSync('data/imported-sources.json', 'utf8'));
for (const e of ov.sources || []) if (e.raw) raws.push(e.raw);

const N = 2000;
const items = [];
for (let i = 0; i < N; i++) {
  const base = raws[i % raws.length];
  items.push({ id: `src-${i}`, raw: { ...base, bookSourceUrl: `${base.bookSourceUrl ?? 'x'}?b=${i}`, bookSourceName: `${base.bookSourceName ?? 'n'}#${i}` } });
}
const avgKB = (items.reduce((s, x) => s + JSON.stringify(x.raw).length, 0) / N / 1024).toFixed(1);
console.log(`源数=${N} · 单源平均 ${avgKB}KB · 总量 ${(items.reduce((s, x) => s + JSON.stringify(x.raw).length, 0) / 1048576).toFixed(1)}MB`);

const ms = (t0) => Math.round(performance.now() - t0);

// ---- A. 单文件 JSON ----
const A = path.join(DIR, 'all-in-one.json');
let t = performance.now();
fs.writeFileSync(A, JSON.stringify(items.map((x) => ({ id: x.id, raw: x.raw })), null, 1));
const aWriteAll = ms(t);
t = performance.now();
const aParsed = JSON.parse(fs.readFileSync(A, 'utf8'));
const aReadAll = ms(t);
t = performance.now();
const aDoc = JSON.parse(fs.readFileSync(A, 'utf8'));
aDoc[1000].raw = { ...aDoc[1000].raw, bookSourceName: 'edited' };
fs.writeFileSync(A, JSON.stringify(aDoc, null, 1));
const aEditOne = ms(t);
const aSizeMB = (fs.statSync(A).size / 1048576).toFixed(1);

// ---- B. 1 源 1 文件 ----
const B = path.join(DIR, 'one-per-file');
t = performance.now();
for (const x of items) fs.writeFileSync(path.join(B, `${x.id}.json`), JSON.stringify(x.raw, null, 1));
const bWriteAll = ms(t);
t = performance.now();
let bCount = 0;
for (const f of fs.readdirSync(B)) { try { JSON.parse(fs.readFileSync(path.join(B, f), 'utf8')); bCount++; } catch {} }
const bReadAll = ms(t);
t = performance.now();
fs.writeFileSync(path.join(B, 'src-1000.json'), JSON.stringify({ ...items[1000].raw, bookSourceName: 'edited' }, null, 1));
const bEditOne = ms(t);
// 按名字找：必须全读（没有索引）
t = performance.now();
let bHits = [];
for (const f of fs.readdirSync(B)) {
  const r = JSON.parse(fs.readFileSync(path.join(B, f), 'utf8'));
  if (String(r.bookSourceName ?? '').includes('#1234')) bHits.push(f);
}
const bFindByName = ms(t);

// ---- C. SQLite ----
const C = path.join(DIR, 'yuedu.db');
const db = new DatabaseSync(C);
db.exec('PRAGMA journal_mode = WAL');
db.exec(`CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  identity TEXT NOT NULL,
  name TEXT,
  kind TEXT,
  raw TEXT NOT NULL,
  enabled INTEGER DEFAULT 1,
  search_enabled INTEGER DEFAULT 1,
  explore_enabled INTEGER DEFAULT 1,
  added_at INTEGER,
  updated_at INTEGER
)`);
db.exec('CREATE UNIQUE INDEX ux_sources_identity ON sources(identity)');
db.exec('CREATE INDEX ix_sources_name ON sources(name)');
t = performance.now();
db.exec('BEGIN');
const ins = db.prepare('INSERT INTO sources(id,identity,name,kind,raw,added_at,updated_at) VALUES(?,?,?,?,?,?,?)');
const now = Date.now();
for (const x of items) ins.run(x.id, x.raw.bookSourceUrl, x.raw.bookSourceName, 'legado', JSON.stringify(x.raw), now, now);
db.exec('COMMIT');
const cWriteAll = ms(t);
t = performance.now();
const cAll = db.prepare('SELECT id,name,raw FROM sources ORDER BY id').all();
const cReadAll = ms(t);
t = performance.now();
db.prepare('UPDATE sources SET name=?, raw=?, updated_at=? WHERE id=?').run('edited', JSON.stringify({ ...items[1000].raw, bookSourceName: 'edited' }), Date.now(), 'src-1000');
const cEditOne = ms(t);
t = performance.now();
const cHit = db.prepare("SELECT id,name FROM sources WHERE name LIKE ?").all('%#1234%');
const cFindByName = ms(t);
const cSizeMB = ((fs.statSync(C).size + (fs.existsSync(C + '-wal') ? fs.statSync(C + '-wal').size : 0)) / 1048576).toFixed(1);

console.log('\n操作                单文件JSON   1源1文件    SQLite');
const row = (k, a, b, c) => console.log(k.padEnd(18), String(a).padStart(9), String(b).padStart(9), String(c).padStart(9));
row('首建全量(ms)', aWriteAll, bWriteAll, cWriteAll);
row('启动读全量(ms)', aReadAll, bReadAll, cReadAll);
row('改1源(ms)', aEditOne, bEditOne, cEditOne);
row('按名找1源(ms)', aReadAll + '(需全读)', bFindByName, cFindByName);
row('落盘体积(MB)', aSizeMB, (fs.statSync(B).size / 1048576).toFixed(1) + '(无)', cSizeMB);
console.log('\n校验：单文件条数', aParsed.length, '| 1源1文件', bCount, '| sqlite', cAll.length, '| 命中', bHits.length, cHit.length);
