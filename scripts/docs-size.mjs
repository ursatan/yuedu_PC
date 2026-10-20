#!/usr/bin/env node
/**
 * docs 阈值体检（`#263`）
 *
 * 口径（`docs/README.md` §阈值维护）：
 *   - live/   单文件正文**非空白字符** 目标 3000~4500、容忍到 **5000**
 *   - logs/   单文件到 **8000** 即新建下一个 `agent-changelog-<日期>.md`
 *   - archive/ 是快照区，**不设上限**（只列出来看规模）
 *   - notes-xxx / agent-notes 属 live，同 5000
 *
 * 为什么要这个脚本：`#263` 的教训是「阈值只能靠人肉记」⇒ 三个月内两次超标都没人发现。
 * 落成脚本后 `pnpm check:docs` 一跑就出表，超标项 exit 1（可挂 CI / 提交前自检）。
 *
 * ★ 计数用**非空白字符**（`\s` 全去掉）—— 与 `#257` 收尾时的实测口径一致，
 *   **不是**字节数、也**不是**行数。中文一字算 1。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');

// 用户 2026-10-20 拍板：全部放宽 ×1.5（5000→7500 · 8000→12000）
export const LIMIT_LIVE = 7500;
export const LIMIT_LOGS = 12000;

/** 非空白字符数 —— 本仓统一口径 */
export function nonWsChars(s) {
  return s.replace(/\s/g, '').length;
}

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.md')) out.push(p);
  }
  return out;
}

/**
 * @returns {Array<{rel:string, chars:number, limit:number|null, over:boolean, bucket:string, mtime:number}>}
 *
 * ★ **logs 豁免规则**（`#263`）：logs 铁律是「**只追加、绝不修改删除已有内容**」⇒ **已封存**的日志文件
 *   根本没法「精简」—— 它们超标是**历史事实**，不是待办。⇒ 只有 **mtime 最新的那一个**（= 当前正在写的）
 *   适用 8000 限制并参与轮换判断；其余一律标 `logs封存` 豁免。
 *   这条同时覆盖命名订正前的 `agent-changelog-202609.md`~`202612.md`（用户 2026-10-04 拍板：保留不动）。
 */
export function scan() {
  const rows = [];
  for (const abs of walk(DOCS)) {
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    const chars = nonWsChars(fs.readFileSync(abs, 'utf8'));
    const mtime = fs.statSync(abs).mtimeMs;
    let limit = null;
    let bucket = 'other';
    if (rel.startsWith('docs/live/')) {
      limit = LIMIT_LIVE;
      bucket = 'live';
    } else if (rel.startsWith('docs/logs/')) {
      limit = LIMIT_LOGS;
      bucket = 'logs';
    } else if (rel.startsWith('docs/archive/')) {
      bucket = 'archive';
    }
    rows.push({ rel, chars, limit, over: limit !== null && chars > limit, bucket, mtime });
  }

  // logs：只有 mtime 最新的那个是「正在写的」，其余封存豁免
  const logs = rows.filter((r) => r.bucket === 'logs');
  if (logs.length > 1) {
    let newest = logs[0];
    for (const r of logs) if (r.mtime > newest.mtime) newest = r;
    for (const r of logs) {
      if (r !== newest) {
        r.limit = null;
        r.over = false;
        r.bucket = 'logs封存';
      }
    }
  }

  rows.sort((a, b) => b.chars - a.chars);
  return rows;
}

// ---- CLI ----
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const rows = scan();
  const pad = (n, w) => String(n).padStart(w);
  console.log('bucket    chars  limit  mark  file');
  console.log('--------  -----  -----  ----  ----');
  for (const r of rows) {
    const mark = r.over ? '  ✗ 超' : r.limit ? '  ok' : '  -';
    console.log(
      r.bucket.padEnd(8) + '  ' + pad(r.chars, 5) + '  ' + pad(r.limit ?? '-', 5) + mark + '  ' + r.rel,
    );
  }
  const over = rows.filter((r) => r.over);
  console.log('\n合计 ' + rows.length + ' 个 .md；超标 ' + over.length + ' 个');
  if (over.length) {
    console.log('超标清单：');
    for (const r of over) console.log('  ' + r.rel + '  ' + r.chars + ' > ' + r.limit);
    process.exitCode = 1;
  }
}
