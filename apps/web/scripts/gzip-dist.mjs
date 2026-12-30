#!/usr/bin/env node
/**
 * 构建期静态资源压缩（R93 / 优化项 O1）。**纯 Node，零依赖**（只用 `node:fs` / `node:path` / `node:zlib`）。
 *
 * 为什么要有：R92 在完整链路（真实服务端 + 1058 条源）实测弱网 LCP **25,924 ms**，而
 * 400 kbps 的传输下限 = 1,280 kB ÷ 50 kB/s = **25.6 s** ⇒ 首屏**贴着带宽下限**，
 * 瓶颈是字节不是 CPU。同一轮取证：`apps/server/src` 里 `content-encoding` **0 处** ——
 * 静态资源一直以**未压缩**形式下发。Vite 只算体积不产 `.gz`，所以这里补上。
 *
 * 做法：给 `dist/` 下的**文本类**产物各写一份同名 `<file>.gz`（`index.html` 与
 * `assets/*.js|*.css` 都在内）。服务端 `apps/server/src/static-serve.ts` 按
 * `Accept-Encoding` 决定下发原文件还是 `.gz` —— 没有 `.gz` 时行为**完全不变**，
 * 所以「先发布本脚本没跑过的 dist」也不会坏。
 *
 * 三条口径（改之前先想清楚为什么要改）：
 *   ① **只压文本类**：png/jpg/webp/avif/woff2/mp4 本身就是压缩格式，再 gzip 只会更大；
 *   ② **不划算就不写**：gzip 后 >= 原文件（极小的 html/js）时删掉 `.gz`，让服务端走下原文件，
 *      免得「压缩了反而多传字节」；
 *   ③ **确定性**：`gzipSync` 不写 mtime/文件名（gzip 头 MTIME 恒 0）⇒ 同一输入两次构建
 *      得到的 `.gz` 逐字节相同，diff 与缓存校验都不会抖。
 *
 * 用法：
 *   node apps/web/scripts/gzip-dist.mjs            # 压 `apps/web/dist`
 *   node apps/web/scripts/gzip-dist.mjs --json     # 结构化结果（给回归/回执复算）
 *   node apps/web/scripts/gzip-dist.mjs --dist DIR # 指定目录（仅测试用）
 *
 * 退出码：0 正常（含「没有 dist」）/ 2 dist 不存在或不是目录。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** 值得压缩的扩展名（服务端 `static-serve.ts` 的 COMPRESSIBLE_EXT 必须与此**同集合**） */
export const COMPRESSIBLE_EXT = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.svg',
  '.txt',
  '.md',
  '.map',
  '.webmanifest',
]);

const SELF = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(SELF);
const DEFAULT_DIST = path.resolve(SCRIPT_DIR, '..', 'dist');

/** 递归收集 dist 下所有文件（绝对路径） */
function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full));
    else if (e.isFile()) out.push(full);
  }
  return out;
}

/**
 * @param {string} distDir
 * @returns {{written: Array<{file: string, rawBytes: number, gzBytes: number}>, skipped: string[], orphans: string[]}}
 */
export function gzipDist(distDir) {
  const files = walk(distDir);
  const written = [];
  const skipped = [];
  const orphans = [];
  const seen = new Set(files);

  for (const file of files) {
    if (file.endsWith('.gz')) continue;
    const ext = path.extname(file).toLowerCase();
    const gzPath = `${file}.gz`;
    if (!COMPRESSIBLE_EXT.has(ext)) continue;
    const raw = fs.readFileSync(file);
    const gz = gzipSync(raw, { level: 9 });
    if (gz.length >= raw.length) {
      // ② 不划算：删掉可能存在的旧 .gz，让服务端走原文件
      if (fs.existsSync(gzPath)) fs.rmSync(gzPath, { force: true });
      skipped.push(file);
      continue;
    }
    fs.writeFileSync(gzPath, gz);
    seen.add(gzPath);
    written.push({ file, rawBytes: raw.length, gzBytes: gz.length });
  }

  // 孤儿 `.gz`（原文件已不在）必须清掉：留着会被服务端当成有效副本下发，内容却是旧的
  for (const file of files) {
    if (!file.endsWith('.gz')) continue;
    if (seen.has(file.slice(0, -3))) continue;
    fs.rmSync(file, { force: true });
    orphans.push(file);
  }

  return { written, skipped, orphans };
}

function kb(bytes) {
  return (bytes / 1024).toFixed(2);
}

function main(argv) {
  const json = argv.includes('--json');
  const di = argv.indexOf('--dist');
  const distDir = di >= 0 && argv[di + 1] ? path.resolve(argv[di + 1]) : DEFAULT_DIST;

  let st;
  try {
    st = fs.statSync(distDir);
  } catch {
    const msg = `dist 不存在，先 vite build（找不到 ${distDir}）`;
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, error: msg }, null, 2)}\n`);
    else process.stderr.write(`[gzip-dist] ${msg}\n`);
    return 2;
  }
  if (!st.isDirectory()) {
    const msg = `${distDir} 不是目录`;
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, error: msg }, null, 2)}\n`);
    else process.stderr.write(`[gzip-dist] ${msg}\n`);
    return 2;
  }

  const { written, skipped, orphans } = gzipDist(distDir);
  const rawBytes = written.reduce((n, r) => n + r.rawBytes, 0);
  const gzBytes = written.reduce((n, r) => n + r.gzBytes, 0);
  const rel = (f) => path.relative(distDir, f).split('\\').join('/');

  if (json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: true,
          dist: distDir,
          files: written.map((r) => ({ file: rel(r.file), rawBytes: r.rawBytes, gzBytes: r.gzBytes })),
          skipped: skipped.map(rel),
          orphans: orphans.map(rel),
          rawBytes,
          gzBytes,
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }

  for (const r of written) {
    process.stdout.write(`  ${rel(r.file)}  ${kb(r.rawBytes)} kB → ${kb(r.gzBytes)} kB\n`);
  }
  const ratio = rawBytes ? ((gzBytes / rawBytes) * 100).toFixed(1) : '0.0';
  process.stdout.write(
    `[gzip-dist] ${written.length} 个文件写出 .gz：${kb(rawBytes)} kB → ${kb(gzBytes)} kB（${ratio}%）` +
      `${skipped.length ? `；不划算跳过 ${skipped.length}` : ''}${orphans.length ? `；清孤儿 ${orphans.length}` : ''}\n`,
  );
  return 0;
}

// 只在被直接执行时跑 main（供回归 import 复用 `gzipDist`）
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  process.exitCode = main(process.argv.slice(2));
}
