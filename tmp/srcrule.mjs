/**
 * 取源规则原文（文件源 + 用户导入源两处）。
 *
 *   node tmp/srcrule.mjs <源id>                 打印全部关键字段
 *   node tmp/srcrule.mjs <源id> header ruleToc   只打印指定字段
 *
 * 为什么不用 `data/sources/book-482/<id>.json` 直接读：用户导入的源盘上没有文件，
 * 活在 `data/imported-sources.json`（可能分块成 `imported-sources-<i>.json`）。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'F:/yuedu_PC';
const id = process.argv[2];
const only = process.argv.slice(3);
if (!id) {
  console.error('用法：node tmp/srcrule.mjs <源id> [字段…]');
  process.exit(1);
}

function loadAll() {
  const out = [];
  const dir = path.join(ROOT, 'data/sources/book-482');
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        out.push({ id: f.replace(/\.json$/, ''), raw: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) });
      } catch {
        /* 坏文件跳过 */
      }
    }
  }
  const main = path.join(ROOT, 'data/imported-sources.json');
  if (fs.existsSync(main)) {
    const j = JSON.parse(fs.readFileSync(main, 'utf8'));
    const shards = [];
    if (j?.chunked) {
      for (let i = 1; i <= j.chunked.count; i++) shards.push(path.join(ROOT, `data/imported-sources-${i}.json`));
    } else {
      shards.push(main);
    }
    for (const p of shards) {
      if (!fs.existsSync(p)) continue;
      const s = JSON.parse(fs.readFileSync(p, 'utf8'));
      for (const item of s.sources ?? []) out.push({ id: item.id, raw: item.raw });
    }
  }
  return out;
}

const all = loadAll();
const hit = all.find((s) => s.id === id) ?? all.find((s) => String(s.id).includes(id));
if (!hit) {
  console.error(`找不到源：${id}（共 ${all.length} 个）`);
  process.exit(2);
}
const raw = typeof hit.raw === 'string' ? JSON.parse(hit.raw) : hit.raw;
const KEYS = [
  'bookSourceName',
  'bookSourceUrl',
  'bookSourceType',
  'bookSourceGroup',
  'bookSourceComment',
  'enabled',
  'enabledExplore',
  'header',
  'searchUrl',
  'exploreUrl',
  'loginUrl',
  'loginUi',
  'loginCheckJs',
  'jsLib',
  'ruleSearch',
  'ruleExplore',
  'ruleBookInfo',
  'ruleToc',
  'ruleContent',
];
const keys = only.length ? only : KEYS;
console.log(`id=${hit.id}`);
for (const k of keys) {
  const v = raw[k];
  if (v === undefined) continue;
  if (typeof v === 'string') console.log(`\n### ${k}\n${v}`);
  else console.log(`\n### ${k}\n${JSON.stringify(v, null, 1)}`);
}
