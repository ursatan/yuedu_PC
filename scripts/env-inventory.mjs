#!/usr/bin/env node
/**
 * R35 · **未文档化 env 盘点**（P2-28 收尾：把「152（评估值）」换成脚本实测值）。
 *
 * 口径：代码里出现的 `process.env.X` / `process.env['X']` 集合 **减去**
 * `docs/guides/developer-guide.md` 附录 B 环境变量表里列出的变量 = miss 清单。
 * 本轮只**盘点**，不补文档（补全留到后续轮次）。
 *
 * 三档（按影响面，纯按读取点所在文件判定 —— 判据写死，不猜运行期行为）：
 *   · 启动参数：`index.ts` / `app.ts` / `app-deps.ts` / `data-dir.ts` / `batch-child.ts`
 *     （装配期读取，改它要重启）；
 *   · 仅测试：`*.test.ts` / `__tests__/` / `tests/` 下的读取点；
 *   · 运行期开关：其余业务文件（每次用到时读，改它不必重启）。
 *
 * 用法：`node scripts/env-inventory.mjs [--json]`
 * 退出码：0（纯盘点，不设阈值）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUIDES = path.join(ROOT, 'docs', 'guides', 'developer-guide.md');
const SCAN_DIRS = [path.join(ROOT, 'apps', 'server', 'src'), ...fs.readdirSync(path.join(ROOT, 'packages'))
  .map((p) => path.join(ROOT, 'packages', p, 'src'))
  .filter((p) => fs.existsSync(p))];

const STARTUP_FILES = new Set(['index.ts', 'app.ts', 'app-deps.ts', 'data-dir.ts', 'batch-child.ts']);
const ENV_RE = /process\.env(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[['"]([A-Za-z_][A-Za-z0-9_]*)['"]\])/g;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|mts|js)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** 读取点：var → [{ file, line, bucket }] */
const hits = new Map();
for (const dir of SCAN_DIRS) {
  for (const file of walk(dir)) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const isTest = /\.test\.ts$|\/__tests__\/|\/tests\//.test(rel);
    const bucket = isTest ? 'test' : STARTUP_FILES.has(path.basename(file)) ? 'startup' : 'runtime';
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((text, i) => {
      for (const m of text.matchAll(ENV_RE)) {
        const name = m[1] ?? m[2];
        if (!hits.has(name)) hits.set(name, []);
        hits.get(name).push({ file: rel, line: i + 1, bucket });
      }
    });
  }
}

/** 文档表：`| \`VAR\` | …` */
const documented = new Set();
for (const line of fs.readFileSync(GUIDES, 'utf8').split('\n')) {
  const m = /^\|\s*`([A-Za-z_][A-Za-z0-9_]*)`\s*\|/.exec(line);
  if (m) documented.add(m[1]);
}

const all = [...hits.keys()].sort();
const miss = all.filter((v) => !documented.has(v));
const byBucket = { startup: [], runtime: [], test: [] };
for (const v of miss) {
  const where = hits.get(v);
  const buckets = new Set(where.map((h) => h.bucket));
  const key = buckets.has('startup') ? 'startup' : buckets.has('runtime') ? 'runtime' : 'test';
  byBucket[key].push({ name: v, sites: where.filter((h) => h.bucket === key).slice(0, 3) });
}

const summary = {
  scannedDirs: SCAN_DIRS.map((d) => path.relative(ROOT, d).split(path.sep).join('/')),
  envTotal: all.length,
  documented: all.filter((v) => documented.has(v)).length,
  miss: miss.length,
  byBucket: { startup: byBucket.startup.length, runtime: byBucket.runtime.length, test: byBucket.test.length },
  detail: byBucket,
};

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
} else {
  console.log(`扫描：${summary.scannedDirs.join('、')}`);
  console.log(`env 变量 ${summary.envTotal} 个 / 已文档化 ${summary.documented} / **未文档化 ${summary.miss}**`);
  console.log(`分档：启动参数 ${summary.byBucket.startup} · 运行期开关 ${summary.byBucket.runtime} · 仅测试 ${summary.byBucket.test}`);
  for (const [bucket, label] of [['startup', '启动参数'], ['runtime', '运行期开关'], ['test', '仅测试']]) {
    if (!byBucket[bucket].length) continue;
    console.log(`\n[${label}]`);
    for (const { name, sites } of byBucket[bucket]) {
      console.log(`  ${name}  ${sites.map((s) => `${s.file}:${s.line}`).join(' · ')}`);
    }
  }
}
process.exit(0);
