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
 *   node scripts/check-log-query.mjs --scan      # `#R36` 静态扫描 apps/server/src/** 的日志 URL 点
 *
 * 退出码：0 干净 / 1 有命中（或自检反例没红）/ 2 文件读不到
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

/* ---------------- `--scan`：源码里「把变量 URL 拼进日志」的静态点 ---------------- */

/**
 * `#R36` 为什么要有它：上面那条正则只能证明**跑出来的日志**是干净的，
 * 防不住「下次又有人写一行 `${url}`」。静态扫描把「日志语句里直接拼 URL 变量」标出来，
 * 要求进日志前先过 `maskUrlQuery()`（键保留、值 `***`）。
 *
 * 白名单**只许减不许增**：R36 起为 0 —— 任何新增点都必须先脱敏，而不是先登记。
 */
const SCAN_WHITELIST = [];

const CONSOLE_CALL = /console\s*\.\s*(log|warn|error|info|debug)\s*\(/;
const MASKED = /maskUrlQuery\s*\(/;
/** 表达式像不像 URL：`url` / `href` / `uri` / `endpoint` / `link`（含 `a.url` 这种成员访问） */
const URL_REF = /(^|[.\s(])(url|href|uri|endpoint|link)\b/i;
const SCAN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'server', 'src');

function walkTs(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === '__tests__' || e.name === 'node_modules') continue;
      walkTs(p, out);
    } else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

/** 一条日志调用可能跨行 ⇒ 先按括号配平合并成一段，再看里面有没有「未脱敏的 URL 插值」 */
function scanLogSites(text) {
  const lines = text.split(/\r?\n/);
  const sites = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!CONSOLE_CALL.test(lines[i])) continue;
    let chunk = lines[i];
    let depth = [...lines[i]].reduce((n, c) => n + (c === '(' ? 1 : c === ')' ? -1 : 0), 0);
    for (let j = i; depth > 0 && j + 1 < lines.length && j - i < 25; ) {
      j += 1;
      chunk += `\n${lines[j]}`;
      depth += [...lines[j]].reduce((n, c) => n + (c === '(' ? 1 : c === ')' ? -1 : 0), 0);
    }
    if (MASKED.test(chunk)) continue;
    const exprs = [...chunk.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1].trim()).filter((e) => URL_REF.test(e));
    if (exprs.length) sites.push({ line: i + 1, expr: exprs[0].slice(0, 80), text: chunk.replace(/\s+/g, ' ').slice(0, 160) });
  }
  return sites;
}

function runScan() {
  const sites = [];
  for (const f of walkTs(SCAN_ROOT)) {
    for (const s of scanLogSites(fs.readFileSync(f, 'utf8'))) {
      sites.push({ ...s, file: path.relative(process.cwd(), f).split(path.sep).join('/') });
    }
  }
  const allowed = new Set(SCAN_WHITELIST.map((w) => `${w.file}:${w.line}`));
  const leaks = sites.filter((s) => !allowed.has(`${s.file}:${s.line}`));
  console.log(
    `[log-scan] apps/server/src/**：日志里拼 URL 的调用 ${sites.length} 处；白名单 ${SCAN_WHITELIST.length} 处；待处理 ${leaks.length} 处`,
  );
  for (const s of leaks.slice(0, 20)) console.error(`  ${s.file}:${s.line}  ${s.text}`);
  return leaks.length ? 1 : 0;
}

if (process.argv.includes('--scan')) process.exit(runScan());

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
