#!/usr/bin/env node
/**
 * R35 · 日志 query 脱敏门禁（P1-05）。
 *
 * 判据（写死，不加开关）：日志里**不许**出现「看起来像凭据的 query 值」——
 *   `grep -E "\?[a-z]+=[^&*\s]{8,}"` 必须 0 命中。
 *
 * 为什么是这条正则：`?sign=` / `?token=` / `?expires=` 这类临时凭据都在 8 字符以上；
 * 脱敏后的 `?sign=***` 值只有 3 个 `*`，天然不命中（`[^&*\s]` 排掉了 `*`）。
 *
 * 用法：
 *   node scripts/check-log-query.mjs <logfile>   # 读文件 → 正则统计 → 有命中 exit 1（打印前 5 行）
 *   node scripts/check-log-query.mjs             # 自检：正例 0 / 负例 1（CI 用，不依赖真实日志）
 *
 * 退出码：0 干净 / 1 有命中（或自检反例没红）/ 2 文件读不到
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 与任务书 §4 逐字同一条正则（`g` 用于逐行收集，判定时看 length） */
const PATTERN = /\?[a-z]+=[^&*\s]{8,}/g;

/** 按行扫，返回命中清单（行号 + 该行文本，最多保留 `limit` 条） */
function scan(text, limit = 5) {
  const hits = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const m = line.match(PATTERN);
    if (m) hits.push({ line: i + 1, text: line.trim().slice(0, 200), found: m });
  });
  return { count: hits.length, hits: hits.slice(0, limit) };
}

function printHits(file, r) {
  console.error(`[log-query] ${file}：命中 ${r.count} 行（判据 ${PATTERN.source}）`);
  for (const h of r.hits) console.error(`  :${h.line}  ${h.text}`);
}

const file = process.argv[2];

if (file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    console.error(`[log-query] 读不到日志文件 ${file}：${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  const r = scan(text);
  if (r.count) {
    printHits(file, r);
    process.exit(1);
  }
  console.log(`[log-query] ${file}：query 已脱敏（命中 0 行）`);
  process.exit(0);
}

/* ---------------- 无参数 = 自检（正例 0 / 负例 1） ---------------- */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-logquery-'));
try {
  const okFile = path.join(tmp, 'masked.log');
  const badFile = path.join(tmp, 'raw.log');
  const masked = [
    '[proxy-fail] host=cdn.test status=403 timeout=0 cover=1 u=https://cdn.test/a.jpg?token=***&size=***',
    '[proxy-cred] host=cdn.test sid=s1 dropped=Cookie reason=not-same-site u=https://cdn.test/a?sign=***',
    'plain line without query',
  ].join('\n');
  fs.writeFileSync(okFile, `${masked}\n`);
  fs.writeFileSync(badFile, `${masked}\n[proxy-fail] u=https://cdn.test/a.jpg?token=abcdefgh\n`);

  const ok = scan(fs.readFileSync(okFile, 'utf8'));
  const bad = scan(fs.readFileSync(badFile, 'utf8'));
  const pass = ok.count === 0 && bad.count === 1;
  console.log(`[log-query] 自检：正例 命中 ${ok.count}（期望 0）/ 负例 命中 ${bad.count}（期望 1）`);
  if (bad.count) printHits(badFile, bad);
  process.exit(pass ? 0 : 1);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
