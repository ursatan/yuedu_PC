/**
 * `tmp/probe-*` 收尾清理：删掉「批量实测」留下的当轮现场目录。
 *
 * 背景：一次全量基线/探针批量跑下来，`tmp/probe-<编号>-<随机>/` 每个约 16 MB / 560 文件，
 * 三周攒了 3.5 GB / 9.8 万文件（2026-10-21 实测）。`tmp/*` 已在 .gitignore 里，
 * 但**磁盘上没人清** ⇒ 每批跑完必须收尾。
 *
 * 安全边界（宁可不删，也不误删脚本）：
 *   1. 只删 **tmp/ 下的目录**，且目录名必须匹配 `^probe-?\d+`（`probe352` / `probe-451-xxx`）；
 *   2. **文件一律不碰** —— `tmp/probe-chain.mts`、`tmp/probe-header.mts` 这类是**可复用脚本**，
 *      名字同样以 `probe-` 开头，靠「只处理目录」区分；
 *   3. 例外：`tmp/probe-*.log` 是探针运行日志（一次性），一并删除；
 *   4. 不跟随符号链接，不越过 `tmp/`。
 *
 * 用法：
 *   node scripts/clean-tmp-probes.mjs                # 预览（**默认 dry-run**，不加 --force 不删）
 *   node scripts/clean-tmp-probes.mjs --force        # 真删当轮全部 probe 目录
 *   node scripts/clean-tmp-probes.mjs --days 3       # 只清 3 天前的（默认 0 = 全部）
 *   node scripts/clean-tmp-probes.mjs --days 3 --force
 */
import { lstatSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const TMP = resolve('tmp');
const argv = process.argv.slice(2);
const dry = !argv.includes('--force') || argv.includes('--dry');
const daysIdx = argv.indexOf('--days');
const days = daysIdx >= 0 ? Number(argv[daysIdx + 1]) : 0;
if (!Number.isFinite(days) || days < 0) {
  console.error('--days 需要一个非负数字');
  process.exit(2);
}
const cutoff = Date.now() - days * 86400_000;
const PROBE_DIR = /^probe-?\d+/;
const PROBE_LOG = /^probe-.*\.log$/;

/** 递归统计大小与文件数（不跟随符号链接） */
function sizeOf(p) {
  let bytes = 0;
  let files = 0;
  const stack = [p];
  while (stack.length) {
    const cur = stack.pop();
    let items;
    try {
      items = readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const it of items) {
      const full = join(cur, it.name);
      if (it.isSymbolicLink()) continue;
      try {
        if (it.isDirectory()) stack.push(full);
        else {
          bytes += statSync(full).size;
          files++;
        }
      } catch {
        /* 单个文件读不到不影响整体 */
      }
    }
  }
  return { bytes, files };
}

const MB = (n) => (n / 1048576).toFixed(1);

let entries;
try {
  entries = readdirSync(TMP, { withFileTypes: true });
} catch {
  console.log(`没有 ${TMP} ，无事可做`);
  process.exit(0);
}

const targets = [];
for (const e of entries) {
  const full = join(TMP, e.name);
  if (e.isSymbolicLink()) continue;
  if (e.isDirectory()) {
    if (!PROBE_DIR.test(e.name)) continue;
    let st;
    try {
      st = lstatSync(full);
    } catch {
      continue;
    }
    if (st.mtimeMs > cutoff) continue;
    targets.push({ path: full, kind: 'dir', ...sizeOf(full) });
  } else if (PROBE_LOG.test(e.name)) {
    let st;
    try {
      st = lstatSync(full);
    } catch {
      continue;
    }
    if (st.mtimeMs > cutoff) continue;
    targets.push({ path: full, kind: 'file', bytes: st.size, files: 1 });
  }
}

if (!targets.length) {
  console.log(`tmp/ 下没有${days ? ` ${days} 天前的` : ''} probe-* 目录/日志，干净。`);
  process.exit(0);
}

const totalBytes = targets.reduce((a, t) => a + t.bytes, 0);
const totalFiles = targets.reduce((a, t) => a + t.files, 0);
console.log(`${dry ? '[预览]' : '[执行]'} ${targets.length} 项 · ${MB(totalBytes)} MB · ${totalFiles} 文件`);
for (const t of targets) {
  console.log(`  ${t.kind === 'dir' ? 'd' : 'f'} ${MB(t.bytes).padStart(8)} MB ${String(t.files).padStart(6)} f  ${t.path.slice(TMP.length + 1)}`);
}

if (dry) {
  console.log('\n以上为预览，未删除。确认无误后加 --force 执行。');
  process.exit(0);
}

let failed = 0;
for (const t of targets) {
  try {
    rmSync(t.path, { recursive: true, force: true });
  } catch (err) {
    failed++;
    console.error(`删除失败（可能被占用）：${t.path} — ${err.message}`);
  }
}
console.log(`\n完成：删除 ${targets.length - failed}/${targets.length} 项，释放约 ${MB(totalBytes)} MB`);
if (failed) process.exit(1);
