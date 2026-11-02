/**
 * `#715` `scripts/rule-lint.mts` 的回归锁。
 *
 * 覆盖三件事：
 *  · L001 从「只认 2 参数」改为括号配对扫描（2/3/4 参数、嵌套解构、已正确写法不报）；
 *  · L002 覆盖全字符集 + 「同码点显式转义在字面量内」白名单；
 *  · 语料改为**只读** SQLite `sources` 表：夹具建临时库，验证装载、坏行计数、缺库/缺表报错。
 *
 * 运行：`pnpm test:scripts`（或 `npx tsx --test scripts/__tests__/rule-lint-715.test.mts`）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  INVISIBLE_CHARS,
  cpLabel,
  destructuringFindings,
  destructuringHits,
  enhancedFindings,
  hasExplicitEscape,
  invisibleFindings,
  lintSourceEnhanced,
  loadSourcesFromDb,
  scanSources,
} from '../rule-lint.mts';

interface FixtureDb {
  exec(sql: string): void;
  prepare(sql: string): { run(...args: unknown[]): unknown };
  close(): void;
}

function tempSqliteFile(): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'rule-lint-715-'));
  return { dir, file: join(dir, 'fixture.db') };
}

function openFixtureDb(file: string): FixtureDb {
  const g = process as unknown as { getBuiltinModule?: (id: string) => unknown };
  const { DatabaseSync } = (g.getBuiltinModule?.('node:sqlite') ?? {}) as {
    DatabaseSync?: new (path: string) => FixtureDb;
  };
  assert.ok(DatabaseSync, '本机 Node 需要 node:sqlite（≥22.5）');
  return new DatabaseSync!(file);
}

function createFixtureDb(file: string, rows: Array<{ id: string; name: string | null; raw: string }>): void {
  const db = openFixtureDb(file);
  db.exec('CREATE TABLE sources (id TEXT PRIMARY KEY, identity TEXT, name TEXT, kind TEXT, raw TEXT NOT NULL)');
  const stmt = db.prepare('INSERT INTO sources(id, identity, name, kind, raw) VALUES(?,?,?,?,?)');
  for (const r of rows) stmt.run(r.id, '', r.name, 'legado', r.raw);
  db.close();
}

test('L001：任意参数个数都能命中，已正确的写法不报', () => {
  for (const n of [2, 3, 4]) {
    const p = ['a', 'b', 'c', 'd'].slice(0, n).join(',');
    const hit = destructuringHits(`var x = list.map([${p}] => 1);`)[0];
    assert.ok(hit, `${n} 参数解构必须命中`);
    assert.equal(hit.params, n, `参数计数 = ${n}`);
    assert.equal(hit.replace, `.map(([${p}]) =>`, '补丁只在 [ 前加 (、] 后加 )，空白与 => 保持原样');
    assert.ok(hit.search.startsWith('.map(['), 'search 必须在原文可命中');
  }
  // 嵌套解构：顶层只有 2 个参数
  const nested = destructuringHits('list.forEach([title, { id, url }] => 1)')[0];
  assert.equal(nested?.params, 2);
  // 已正确带括号 / 非箭头函数 / 方法名不在名单：都不报
  assert.equal(destructuringHits('list.map(([a,b]) => 1)').length, 0);
  assert.equal(destructuringHits('list.map([a,b])').length, 0);
  assert.equal(destructuringHits('list.at([a,b] => 1)').length, 0);
});

test('L001：lintSourceEnhanced 给出可自动修补丁，且 search 在原文命中', () => {
  const raw = '@js:list.forEach([title, id, rankList, cateList] => {})';
  const f = lintSourceEnhanced({ bookSourceUrl: 'https://t.test', ruleExplore: { bookList: raw } }, 'legado').find(
    (x) => x.ruleId === 'L001',
  );
  assert.ok(f?.fix, 'L001 应带 fix');
  assert.equal(f!.fix!.field, 'ruleExplore.bookList');
  assert.ok(raw.includes(f!.fix!.search), 'fix.search 必须能在原文命中');
  assert.equal(f!.fix!.replace, '.forEach(([title, id, rankList, cateList]) =>');
  assert.match(f!.message, /4 个参数/, '消息要写出参数个数');
});

test('L002：字符集覆盖全部零宽/不可见格式字符', () => {
  const cps = new Set(INVISIBLE_CHARS.map((c) => c.cp));
  for (const cp of [0x200b, 0x200c, 0x200d, 0xfeff, 0x00ad, 0x180e, 0x2060, 0x3164, 0xffa0]) {
    assert.ok(cps.has(cp), `字符集应含 ${cpLabel(cp)}`);
  }
  // 变体选择符与 emoji 标签字符**刻意排除**（删了会拆坏 emoji）
  for (const cp of [0xfe0f, 0xe0001, 0xe0067]) assert.ok(!cps.has(cp), `${cpLabel(cp)} 不应在删除名单`);
  assert.ok(INVISIBLE_CHARS.every((c) => c.name.length > 0), '每个码点都要有人类可读名称');
});

test('L002：裸零宽字符报；显式转义（字面量内）白名单不报；普通文本不报', () => {
  const zwsp = String.fromCharCode(0x200b);
  const raw = `var a = "x${zwsp}y"; a`;
  const hits = invisibleFindings('ruleContent.content', raw);
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.fix?.search, zwsp);
  assert.equal(hits[0]!.fix?.all, true);
  assert.match(hits[0]!.snippet!, /⟨U\+200B⟩/, '片段要把不可见字符显式标出来');

  // 同字段里存在 `'\u200B'`（字面量内显式转义）⇒ 视为有意分隔符，豁免
  const escaped = `var sep = '\\u200B'; var a = "x${zwsp}y"; a`;
  assert.equal(invisibleFindings('ruleContent.content', escaped).length, 0);
  assert.equal(hasExplicitEscape(escaped, 0x200b), true);

  // 转义在**注释**里不算字面量 ⇒ 不豁免（这是白名单的判据边界）
  const commented = `// '\\u200B'\nvar a = "x${zwsp}y"; a`;
  assert.equal(hasExplicitEscape(commented, 0x200b), false);
  assert.equal(invisibleFindings('ruleContent.content', commented).length, 1);

  assert.equal(invisibleFindings('ruleContent.content', 'var a = "xy"; a').length, 0);
});

test('L002：同一字段多码点分别计数（月色书屋式混淆）', () => {
  const text =
    '["全' +
    String.fromCharCode(0x00ad) +
    '部","' +
    String.fromCharCode(0x200d) +
    String.fromCharCode(0x200b) +
    '言"]';
  const hits = invisibleFindings('exploreUrl', text);
  assert.deepEqual(
    hits.map((h) => h.fix!.search.charCodeAt(0)).sort((a, b) => a - b),
    [0x00ad, 0x200b, 0x200d],
    '三个不同码点应各报一条',
  );
});

test('DB 语料：只读装载 + 坏行计数 + 跳过 vod', () => {
  const { dir, file } = tempSqliteFile();
  try {
    createFixtureDb(file, [
      {
        id: 'src-l001',
        name: '夹具·四参数',
        raw: JSON.stringify({
          bookSourceUrl: 'https://a.test',
          bookSourceName: '夹具·四参数',
          ruleExplore: { bookList: '@js:list.forEach([title, id, rankList, cateList] => {})' },
        }),
      },
      {
        id: 'src-ok',
        name: '夹具·正常 RSS',
        raw: JSON.stringify({ sourceUrl: 'https://rss.test', ruleArticles: 'div.item' }),
      },
      {
        id: 'src-vod',
        name: '夹具·影视',
        raw: JSON.stringify({ apiUrl: 'https://cms.test/api.php/provide/vod/' }),
      },
      { id: 'src-broken', name: '坏行', raw: '{not json' },
    ]);
    const loaded = loadSourcesFromDb(file);
    assert.equal(loaded.total, 4);
    assert.equal(loaded.broken, 1, '坏行必须被计数，不能静默少算');
    assert.equal(loaded.sources.length, 3);
    assert.equal(loaded.sources.filter((s) => s.kind === 'vod').length, 1, 'apiUrl ⇒ vod');

    const rows = scanSources(loaded.sources);
    const scanned = loaded.sources.length - 1;
    assert.equal(scanned, 2, '扫描 2 源（跳过 vod）');
    const l001 = rows.filter((r) => r.ruleId === 'L001');
    assert.equal(l001.length, 1, '只有四参数那条命中 L001（L008/L009 是连带项，不参与本条断言）');
    assert.equal(l001[0]!.id, 'src-l001', '输出必须带源 id');
    assert.equal(l001[0]!.source, '夹具·四参数', '输出必须带源名称');
    assert.equal(l001[0]!.field, 'ruleExplore.bookList', '输出必须带字段路径');
    assert.ok(l001[0]!.snippet, '输出必须带命中片段');
    assert.ok(rows.length >= 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DB 语料：缺库 / 缺 sources 表都要明确报错（不是静默 0 源）', () => {
  const { dir, file } = tempSqliteFile();
  try {
    assert.equal(existsSync(file), false);
    assert.throws(() => loadSourcesFromDb(file), /源库不存在/);

    const db = openFixtureDb(file);
    db.exec('CREATE TABLE unrelated (id TEXT)');
    db.close();
    assert.throws(() => loadSourcesFromDb(file), /没有可读的 `sources` 表/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('L001/L002 之外：core 规则仍然生效（过滤只针对这两个 id）', () => {
  const findings = lintSourceEnhanced(
    { bookSourceUrl: 'https://t.test', searchUrl: 'https://t.test/search/all', ruleToc: { chapterList: '' } },
    'legado',
  );
  assert.ok(findings.some((f) => f.ruleId === 'L011'), 'L011 应仍然生效');
  assert.ok(findings.some((f) => f.ruleId === 'L009'), 'L009 应仍然生效');
  assert.equal(findings.filter((f) => f.ruleId === 'L001').length, 0);
});

test('enhancedFindings 不重复：core 的 L001/L002 已被过滤，只留增强版', () => {
  const raw = {
    bookSourceUrl: 'https://t.test',
    ruleExplore: { bookList: '@js:list.map([a,b] => 1)' },
    ruleContent: { content: `var a = "x${String.fromCharCode(0x200b)}y"` },
  };
  const fs = enhancedFindings(raw);
  assert.equal(fs.filter((f) => f.ruleId === 'L001').length, 1);
  assert.equal(fs.filter((f) => f.ruleId === 'L002').length, 1);
  const all = lintSourceEnhanced(raw, 'legado');
  assert.equal(all.filter((f) => f.ruleId === 'L001').length, 1, '不能因过滤漏掉增强版');
  assert.equal(all.filter((f) => f.ruleId === 'L002').length, 1);
});
