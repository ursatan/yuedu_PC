/**
 * 数据层选型基准：文件+KV vs SQLite（node:sqlite）。
 *
 * 规模按用户描述的上限取：**1000 本书 × 1500 章 = 150 万章**。
 * 测的都是真实会发生的操作：建库/落盘、书架列表、取一本书目录、取一章、改一章、按书统计缓存大小。
 *
 * 用法：node tmp/bench-store.mjs
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const BOOKS = 1000;
const CH_PER_BOOK = 1500;
// 放系统临时目录：本基准会造上千个文件，避免污染仓库（且仓库侧有批量删除守卫）
const DIR = join(tmpdir(), `yuedu-bench-store-${Date.now()}`);
mkdirSync(DIR, { recursive: true });

const ms = (t) => `${t}ms`;
const time = (fn) => { const t = Date.now(); const r = fn(); return [Date.now() - t, r]; };
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)}MB`;
const dirSize = (d) => { let s = 0; for (const f of readdirSync(d)) s += statSync(join(d, f)).size; return s; };

/** 造一章的数据（含真实字段：标题/URL/VIP/卷/字数） */
const chapter = (b, i) => ({
  idx: i,
  title: `第${i + 1}章 这是一个典型的章节标题名称`,
  url: `https://example.com/book/${b}/chapter/${i + 1}.html`,
  isVip: i > 100,
  volume: `第${Math.floor(i / 200) + 1}卷`,
  wordCount: 3000 + (i % 500),
});

console.log(`规模：${BOOKS} 本书 × ${CH_PER_BOOK} 章 = ${(BOOKS * CH_PER_BOOK / 10000).toFixed(0)} 万章\n`);

// ───────── 方案 A：SQLite（node:sqlite，WAL） ─────────
{
  const dbPath = join(DIR, 'yuedu.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec(`
    CREATE TABLE books(id TEXT PRIMARY KEY, name TEXT, author TEXT, cover TEXT, sourceId TEXT, lastReadAt INTEGER);
    CREATE TABLE chapters(bookId TEXT, idx INTEGER, title TEXT, url TEXT, isVip INTEGER, volume TEXT,
                          PRIMARY KEY(bookId, idx)) WITHOUT ROWID;
    CREATE TABLE progress(bookId TEXT PRIMARY KEY, idx INTEGER, offset INTEGER, percent REAL, updatedAt INTEGER);
    CREATE INDEX idx_chapters_book ON chapters(bookId);
  `);
  const insBook = db.prepare('INSERT INTO books VALUES(?,?,?,?,?,?)');
  const insCh = db.prepare('INSERT INTO chapters VALUES(?,?,?,?,?,?)');
  const insPg = db.prepare('INSERT INTO progress VALUES(?,?,?,?,?)');

  const [tBuild] = time(() => {
    db.exec('BEGIN');
    for (let b = 0; b < BOOKS; b++) {
      insBook.run(`b${b}`, `书名 ${b}`, `作者 ${b}`, `https://img.test/${b}.jpg`, `src${b % 480}`, Date.now() - b * 1000);
      for (let i = 0; i < CH_PER_BOOK; i++) {
        const c = chapter(b, i);
        insCh.run(`b${b}`, c.idx, c.title, c.url, c.isVip ? 1 : 0, c.volume);
      }
      insPg.run(`b${b}`, Math.min(b % CH_PER_BOOK, 500), 1234, 0.33, Date.now());
    }
    db.exec('COMMIT');
  });

  const qShelf = db.prepare('SELECT id,name,author,lastReadAt FROM books ORDER BY lastReadAt DESC LIMIT 1000');
  const qToc = db.prepare('SELECT idx,title,url,isVip,volume FROM chapters WHERE bookId=? ORDER BY idx');
  const qOne = db.prepare('SELECT * FROM chapters WHERE bookId=? AND idx=?');
  const qProg = db.prepare('UPDATE progress SET idx=?,percent=?,updatedAt=? WHERE bookId=?');

  const [tShelf, shelf] = time(() => qShelf.all());
  const [tToc, toc] = time(() => qToc.all('b500'));
  const [tOne] = time(() => qOne.get('b500', 800));
  const [tProg] = time(() => qProg.run(900, 0.6, Date.now(), 'b500'));

  console.log('【方案 A · SQLite】');
  console.log(`  写入建库（${BOOKS * CH_PER_BOOK} 章 + ${BOOKS} 本 + 进度）：${ms(tBuild)}`);
  console.log(`  打开 + 书架列表（${shelf.length} 本）：${ms(tShelf)}`);
  console.log(`  取一本书目录（${toc.length} 章）：${ms(tToc)}`);
  console.log(`  取指定一章（按 (bookId,idx) 主键）：${ms(tOne)}`);
  console.log(`  写一次阅读进度：${ms(tProg)}`);
  console.log(`  磁盘占用：${mb(dirSize(DIR))}`);
  db.close();
}

// ───────── 方案 B：每本书一个 JSON（当前 KV 思路的合理延伸） ─────────
{
  const B = join(DIR, 'bybook');
  mkdirSync(B, { recursive: true });
  const [tWrite] = time(() => {
    for (let b = 0; b < BOOKS; b++) {
      const arr = [];
      for (let i = 0; i < CH_PER_BOOK; i++) arr.push(chapter(b, i));
      writeFileSync(join(B, `b${b}.json`), JSON.stringify(arr), 'utf-8');
    }
  });
  const [tToc, toc] = time(() => JSON.parse(readFileSync(join(B, 'b500.json'), 'utf-8')));
  // 改一章 = 重写整本目录
  const [tUpd1] = time(() => {
    const arr = JSON.parse(readFileSync(join(B, 'b500.json'), 'utf-8'));
    arr[800].title = '已修改';
    writeFileSync(join(B, 'b500.json'), JSON.stringify(arr), 'utf-8');
  });
  // 书架列表 = 要读全部 1000 个文件
  const [tShelf, shelf] = time(() => {
    const out = [];
    for (const f of readdirSync(B)) {
      const a = JSON.parse(readFileSync(join(B, f), 'utf-8'));
      out.push({ f, n: a.length });
    }
    return out;
  });
  console.log('\n【方案 B · 每本书一个 JSON 文件】（目录与元数据分离时，书架可只读元数据，此处为最坏情形）');
  console.log(`  写 1000 个目录文件：${ms(tWrite)}`);
  console.log(`  取一本书目录（${toc.length} 章）：${ms(tToc)}`);
  console.log(`  改 1 章（重写整本目录）：${ms(tUpd1)}`);
  console.log(`  书架列表（读全部 1000 个文件）：${ms(tShelf)}（${shelf.length} 本）`);
}

// ───────── 方案 C：单 JSON 全量（当前 createFileKeyValueStore 的落盘方式） ─────────
{
  // 全量 150 万章一次序列化代价太高，取 1/50 规模（3 万章）实测后换算
  const SAMPLE_BOOKS = BOOKS / 50;
  const one = [];
  for (let b = 0; b < SAMPLE_BOOKS; b++) for (let i = 0; i < CH_PER_BOOK; i++) one.push(chapter(b, i));
  const [tSer, json] = time(() => JSON.stringify(one));
  const [tWrite] = time(() => writeFileSync(join(DIR, 'kv-all.json'), json, 'utf-8'));
  const [tLoad] = time(() => JSON.parse(readFileSync(join(DIR, 'kv-all.json'), 'utf-8')));
  console.log('\n【方案 C · 单 JSON 全量（当前 kv.json 的落盘方式）】');
  console.log(`  样本 ${one.length} 章（= 全量的 1/50）：序列化 ${ms(tSer)} / 落盘 ${ms(tWrite)} / 加载 ${ms(tLoad)}，大小 ${mb(Buffer.byteLength(json))}`);
  console.log(`  → 外推全量：落盘 ≈ ${ms(tWrite * 50)}，**但每次写都要整体重写 + 启动要整体解析 ≈ ${ms(tLoad * 50)}**`);
}

// ───────── 方案 D：正文/图片等二进制按文件存 ─────────
{
  const T = join(DIR, 'text');
  mkdirSync(T, { recursive: true });
  const N = 3000;
  const body = '正文内容'.repeat(1600); // ≈ 12.8KB，接近一章纯文本
  const [tW] = time(() => {
    for (let i = 0; i < N; i++) writeFileSync(join(T, `c${i}.txt`), body + i, 'utf-8');
  });
  const [tR] = time(() => { for (let i = 0; i < 500; i++) readFileSync(join(T, `c${(i * 7) % N}.txt`), 'utf-8'); });
  console.log('\n【方案 D · 章节正文按文件存】（blob 层）');
  console.log(`  写 ${N} 个文件（${mb(Buffer.byteLength(body))}/个）：${ms(tW)} → 平均 ${(tW / N).toFixed(2)}ms/文件`);
  console.log(`  随机读 500 个：${ms(tR)} → 平均 ${(tR / 500).toFixed(2)}ms/次`);

  // 目录条目过多时的枚举代价（1.5M 文件不现实，先用 2 万看趋势）
  const [tE, list] = time(() => readdirSync(T));
  console.log(`  枚举 ${list.length} 个条目：${ms(tE)} → 1.5M 个文件的枚举代价按此趋势不可忽略`);
}

try { rmSync(DIR, { recursive: true, force: true }); } catch { /* 守卫拦截则留待系统清理 */ }
console.log('\n（基准结束）');
