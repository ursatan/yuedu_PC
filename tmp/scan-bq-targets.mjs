/**
 * 用途：找出「`~=` 规则落在**对外可见字段**上」的源，并按基线状态排序 —— 用来挑类BQ 的真源验证样本。
 * 用法：node tmp/scan-bq-targets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = 'data/sources/book-482';
const BASE = JSON.parse(fs.readFileSync('data/baseline/2026-09-25-r3.json', 'utf8')).sources;
const byId = new Map(BASE.map((e) => [e.id, e]));

/** 对外可见字段（detail 响应里会出现的） */
const VISIBLE = new Set([
  'ruleBookInfo.name',
  'ruleBookInfo.author',
  'ruleBookInfo.intro',
  'ruleBookInfo.lastChapter',
  'ruleBookInfo.tocUrl',
  'ruleBookInfo.coverUrl',
  'ruleBookInfo.wordCount',
  'ruleSearch.name',
  'ruleSearch.author',
  'ruleSearch.intro',
  'ruleSearch.lastChapter',
  'ruleSearch.coverUrl',
]);

const rows = [];
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.json'))) {
  const id = f.replace(/\.json$/, '');
  let o;
  try {
    o = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
  } catch {
    continue;
  }
  const hits = [];
  const walk = (v, p) => {
    if (typeof v === 'string') {
      if (v.includes('~=') && VISIBLE.has(p)) hits.push(p + '  «' + v.replace(/\s+/g, ' ').slice(0, 46) + '»');
      return;
    }
    if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], p ? p + '.' + k : k);
  };
  walk(o, '');
  if (!hits.length) continue;
  const b = byId.get(id);
  rows.push({
    name: o.bookSourceName ?? '?',
    id,
    searchOk: b?.search?.ok,
    detailOk: b?.detail?.ok,
    detailTitle: b?.detail?.title ?? '',
    hits,
  });
}

const rank = (r) => (r.detailOk ? 0 : r.searchOk ? 1 : 2);
rows.sort((a, b) => rank(a) - rank(b));
console.log('候选（`~=` 落在对外可见字段）共 ' + rows.length + ' 个：\n');
for (const r of rows) {
  console.log(
    `[${r.detailOk ? '详情OK' : r.searchOk ? '仅搜索OK' : '搜索失败'}]  ${r.name.padEnd(18)} ${r.id}`,
  );
  console.log(`    基线 detail.title=${r.detailTitle || '(无)'}`);
  for (const h of r.hits) console.log('    · ' + h);
}
