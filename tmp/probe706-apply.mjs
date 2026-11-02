/**
 * `#706`（#543）把 `docs/ref/rule-lint-fix-plan-2026-10-20.json` 的 35 条 lint 补丁
 * 应用到当前源存储 `data/yuedu.db`（表 `sources`）。
 *
 * 用法：
 *   node tmp/probe706-apply.mjs            # dry-run（只打印，不写库）
 *   node tmp/probe706-apply.mjs --write    # 真正写库
 *
 * 原则：
 * 1) 解析顺序 id → identity → name，但**必须 name 与清单一致**才采用（旧 id `____` 现在属于
 *    明月书阁，直接按 id 会改错源 —— 这是 `#640` 的折叠残留）；
 * 2) 只改清单指明的那个字段，其余字段/缩进不动；
 * 3) 每条写前校验 search 命中；命中 0 记 skipped，不猜；
 * 4) 输出 JSON + Markdown 明细（tmp/706-apply-report.json / tmp/706-apply-report.md）。
 */
import fs from 'node:fs';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const WRITE = process.argv.includes('--write');
const PLAN = 'docs/ref/rule-lint-fix-plan-2026-10-20.json';
const DB = 'data/yuedu.db';

const plan = JSON.parse(fs.readFileSync(PLAN, 'utf8'));
const db = new DatabaseSync(DB, { readOnly: !WRITE });
const rows = db.prepare('SELECT id, identity, name, raw FROM sources').all();
const byId = new Map(rows.map((r) => [r.id, r]));
const byIdentity = new Map(rows.filter((r) => r.identity).map((r) => [r.identity, r]));
const byName = new Map();
for (const r of rows) {
  if (!r.name) continue;
  const arr = byName.get(r.name) ?? [];
  arr.push(r);
  byName.set(r.name, arr);
}

function getPath(obj, path) {
  const parts = path.split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}
function setPath(obj, path, value) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    cur = cur?.[parts[i]];
    if (cur == null || typeof cur !== 'object') throw new Error(`setPath 路径断在 ${parts[i]}`);
  }
  cur[parts.at(-1)] = value;
}
function ctx(s, i, n = 34) {
  return s.slice(Math.max(0, i - n), i + n).replace(/\n/g, '⏎');
}

/** 解析一条补丁对应的库行：名字必须与清单一致 */
function resolve(f) {
  const tries = [];
  const cand = byId.get(f.sourceId);
  if (cand) tries.push(['id', cand]);
  const candIdn = byIdentity.get(f.sourceId);
  if (candIdn) tries.push(['identity', candIdn]);
  for (const r of byName.get(f.source) ?? []) tries.push(['name', r]);
  const hit = tries.find(([, r]) => r.name === f.source);
  if (!hit) {
    return { err: 'SOURCE NOT FOUND（库中无同名源；候选: ' + tries.map(([k, r]) => `${k}:${r.id}/${r.name}`).join(',') + '）' };
  }
  return { row: hit[1], how: hit[0], shadowed: tries.filter(([k]) => k === 'id' && cand && cand.id !== hit[1].id).map(([, r]) => `${r.id}/${r.name}`) };
}

const results = [];
const touched = new Map(); // id -> raw object

for (const [i, f] of plan.fixes.entries()) {
  const n = i + 1;
  const rec = {
    n,
    ruleId: f.ruleId,
    source: f.source,
    planSourceId: f.sourceId,
    field: f.field,
    search: f.search,
    replace: f.replace,
    all: f.all,
    status: '',
    dbId: '',
    how: '',
    occurrences: 0,
    replaced: 0,
    contexts: [],
    note: '',
  };
  const r = resolve(f);
  if (r.err) {
    rec.status = 'SKIPPED';
    rec.note = r.err;
    results.push(rec);
    continue;
  }
  rec.dbId = r.row.id;
  rec.how = r.how;
  if (r.shadowed?.length) rec.note += `旧 id 现属 [${r.shadowed.join(',')}]，已按 ${r.how} 解析到正确源；`;

  let raw;
  try { raw = touched.get(r.row.id)?.obj ?? JSON.parse(r.row.raw); } catch {
    rec.status = 'SKIPPED'; rec.note += 'raw 不是合法 JSON'; results.push(rec); continue;
  }
  const val = getPath(raw, f.field);
  if (typeof val !== 'string') {
    rec.status = 'SKIPPED'; rec.note += `字段 ${f.field} 不存在或非字符串（type=${typeof val}）`;
    results.push(rec); continue;
  }
  const occurrences = f.search === '' ? 0 : val.split(f.search).length - 1;
  rec.occurrences = occurrences;
  if (occurrences === 0) {
    rec.status = 'SKIPPED'; rec.note += 'search 命中 0（字段已被改过或不含该写法）';
    results.push(rec); continue;
  }
  // 每个命中点记上下文（最多 3 处），便于人工复核「删掉的是什么」
  let at = -1;
  while (rec.contexts.length < 3) {
    at = val.indexOf(f.search, at + 1);
    if (at < 0) break;
    rec.contexts.push(ctx(val, at));
  }
  const next = f.all ? val.split(f.search).join(f.replace) : val.replace(f.search, f.replace);
  if (next === val) {
    rec.status = 'SKIPPED'; rec.note += '替换后无变化'; results.push(rec); continue;
  }
  rec.replaced = f.all ? occurrences : 1;
  setPath(raw, f.field, next);
  const prev = touched.get(r.row.id);
  touched.set(r.row.id, { obj: raw, row: r.row, prevRaw: prev?.prevRaw ?? r.row.raw });
  rec.status = 'APPLIED';
  results.push(rec);
}

const applied = results.filter((x) => x.status === 'APPLIED');
const skipped = results.filter((x) => x.status !== 'APPLIED');
console.log(`plan=${plan.fixes.length} applied=${applied.length} skipped=${skipped.length} touchedSources=${touched.size} mode=${WRITE ? 'WRITE' : 'DRY-RUN'}`);
for (const rec of results) {
  console.log(
    `${String(rec.n).padStart(2)} ${rec.status.padEnd(8)} ${rec.ruleId} ${rec.source} [${rec.dbId || '-'}] ${rec.field} ` +
      `occ=${rec.occurrences} fixed=${rec.replaced}${rec.note ? ' | ' + rec.note : ''}`,
  );
}
for (const [id, t] of touched) {
  const obj = JSON.parse(t.prevRaw);
  console.log(`  · source ${id}: deltaChars ${t.prevRaw.length} → ${JSON.stringify(t.obj).length}`);
  void obj;
}

if (WRITE && touched.size) {
  const stmt = db.prepare('UPDATE sources SET raw = ?, updated_at = ? WHERE id = ?');
  const now = Date.now();
  db.exec('BEGIN');
  try {
    for (const [id, t] of touched) stmt.run(JSON.stringify(t.obj), now, id);
    db.exec('COMMIT');
    console.log(`committed ${touched.size} rows`);
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
db.close();

// 报告落盘（tmp 被 .gitignore，仅本机留证）
fs.writeFileSync('tmp/706-apply-report.json', JSON.stringify({ write: WRITE, results }, null, 1));
const md = [
  '| # | 规则 | 源 | db id | 字段 | 命中 | 替换 | 状态/说明 |',
  '|---|---|---|---|---|---|---|---|',
  ...results.map(
    (r) =>
      `| ${r.n} | ${r.ruleId} | ${r.source} | \`${r.dbId || '-'}\` | ${r.field} | ${r.occurrences} | ${r.replaced} | ${r.status}${r.note ? '：' + r.note : ''} |`,
  ),
].join('\n');
fs.writeFileSync('tmp/706-apply-report.md', md);
console.log('report -> tmp/706-apply-report.{json,md}');
