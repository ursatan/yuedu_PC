#!/usr/bin/env node
/**
 * 三册数字对账（R28）。**纯 Node，零依赖**（`node:fs` / `node:path` / `node:child_process`）。
 *
 * 为什么要有它：手册里的首屏字节、包数、java 方法数全是人肉抄的，抄一次漂一次
 * （R28 起点实测：§5.2 还停在 4,129 例 / 10 包 / 148 例挂载）。这里把「带锚点的数字」抽出来，
 * 跟**能当场取数的真实来源**比对，不一致直接红。
 *
 * 口径（写死在 METRICS 里，改判据改这里，不在外面加开关）：
 *   · 只认「同一行同时出现**锚点**与**数字**」的写法，例如 `` `JAVA_WORKER_METHODS` 共 **31** 个方法 ``；
 *     没有锚点的人话数字（年份、端口、字号）不会被误抓。首屏字节按「首屏」行取第一个 kB、按「gzip」行取 gzip 值。
 *   · 首屏取 `apps/web/scripts/check-bundle-budget.mjs --json`；**未构建就跳过并 warning**（门槛脚本自己也是 exit 2）。
 *   · 包数读 `pnpm-workspace.yaml` 的 `packages/*` `apps/*` + 各包 `package.json` 有无 `typecheck`；
 *     `java` 方法数读 `diag/java-surface.ts`；行数与 `wc -l` 同口径；SCC 跑 `scripts/cycle-check.mjs`。
 *
 * 用法：`node scripts/check-docs-numbers.mjs [--json]`；退出码 0 全部一致（含「来源不可取数已跳过」）/ 1 有不一致 / 2 一个指标都没核对成
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** `--guides <dir>`：只给门禁负例自检用（拿一份改坏的副本证明「不一致必红」），默认仍是 docs/guides */
const guidesArg = process.argv.indexOf('--guides');
const GUIDES = guidesArg > 0 && process.argv[guidesArg + 1] ? path.resolve(ROOT, process.argv[guidesArg + 1]) : path.join(ROOT, 'docs', 'guides');
/** 来源取不到 ≠ 数字错：跳过并 warning，不改变退出码 */
const SKIP = Symbol('skip');

const toNum = (s) => Number(String(s).replace(/[,\s]/g, ''));
// 负例自检会把 `docs/guides` 复制到系统临时目录（可能在仓库外、甚至跨盘）⇒ 绝对路径必须直用
const readText = (rel) => fs.readFileSync(path.isAbsolute(rel) ? rel : path.join(ROOT, rel), 'utf8');
const countLines = (rel) => {
  const lines = readText(rel).split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.length;
};

/** workspace 包目录（按 `pnpm-workspace.yaml` 里 `xxx/*` 展开） */
function workspaceDirs() {
  const globs = [...readText('pnpm-workspace.yaml').matchAll(/^\s*-\s*'?([^'\n]+?)'?\s*$/gm)].map((m) => m[1].trim());
  const dirs = [];
  for (const g of globs.filter((x) => x.endsWith('/*'))) {
    const base = path.join(ROOT, g.slice(0, -2));
    for (const e of fs.readdirSync(base, { withFileTypes: true })) {
      // 只算真正的 workspace 包：目录里必须有 package.json。
      // `apps/data`（运行期数据目录）没有 package.json，早先被算进去 ⇒ 内部树 13 vs 公开树 12（R28 合并实测）。
      if (!e.isDirectory()) continue;
      const dir = path.join(base, e.name);
      if (!fs.existsSync(path.join(dir, 'package.json'))) continue;
      dirs.push(dir);
    }
  }
  return dirs;
}

/** 包数 + 带 typecheck 脚本的包数（一次遍历，两个指标共用） */
function pkgs() {
  const dirs = workspaceDirs();
  const tc = dirs.filter((d) => {
    try {
      return Boolean(JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).scripts?.typecheck);
    } catch {
      return false;
    }
  }).length;
  return { total: dirs.length, typecheck: tc };
}

/** 首屏 closure（kB）。未构建 ⇒ SKIP；超门槛（exit 1）仍能取到 JSON */
let bundleCache;
function bundleJson() {
  if (bundleCache !== undefined) return bundleCache;
  const script = path.join(ROOT, 'apps', 'web', 'scripts', 'check-bundle-budget.mjs');
  try {
    const out = execFileSync(process.execPath, [script, '--json'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    bundleCache = JSON.parse(out);
  } catch (e) {
    const out = String(e?.stdout ?? '');
    bundleCache = out.trim() ? JSON.parse(out) : SKIP;
  }
  return bundleCache;
}
function bundle() {
  const j = bundleJson();
  if (j === SKIP || typeof j.rawBytes !== 'number') return SKIP;
  return { raw: j.rawBytes / 1024, gzip: j.gzipBytes / 1024, command: 'node apps/web/scripts/check-bundle-budget.mjs --json' };
}
const fromBundle = (k) => () => {
  const b = bundle();
  return b === SKIP ? SKIP : { expect: b[k], command: `${b.command} → ${k}Bytes/1024` };
};

/** R35：读 `scripts/test-count.mjs` 落下的同一轮汇总；没有就 SKIP（不猜、不缓存旧值） */
function readCountArtifact(rel) {
  try {
    return JSON.parse(readText(rel));
  } catch {
    return null;
  }
}

/**
 * docs/ 下 .md 篇数（与 docs-size 的 walk 同口径）。
 * **只在公开快照里可比**：内部工作树还含 `docs/rounds`（505 篇）与 `docs/archive`，同一个数字没有意义，
 * 强行比对只会天天红（R28 合并实测：内部 802 篇 vs 公开 12 篇）。故内部树返回 SKIP。
 */
function docFiles() {
  if (fs.existsSync(path.join(ROOT, 'docs', 'rounds'))) return SKIP;
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      return e.isDirectory() ? walk(p) : e.name.endsWith('.md') ? [p] : [];
    });
  return walk(path.join(ROOT, 'docs')).length;
}
const def = (id, label, anchor, pick, from, float) => ({ id, label, anchor, pick, from, float });

/** `audit-ui.mjs --json` 只跑一次（四个指标共用）；脚本缺失/失败 ⇒ SKIP */
let auditUiJson;
function auditUi() {
  if (auditUiJson === undefined) {
    try {
      const out = execFileSync(process.execPath, [path.join(ROOT, 'apps', 'web', 'scripts', 'audit-ui.mjs'), '--json'], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      auditUiJson = JSON.parse(out);
    } catch {
      auditUiJson = null;
    }
  }
  return auditUiJson;
}
const fromAudit = (pick) => () => {
  const j = auditUi();
  return j ? { expect: pick(j), command: 'node apps/web/scripts/audit-ui.mjs --json' } : SKIP;
};

/** `check-el-registry.mjs` 的输出只跑一次（三个指标共用），避免同一份检查跑三遍 */
let elRegistryOut;
function elRegistry() {
  if (elRegistryOut === undefined) {
    try {
      elRegistryOut = execFileSync(process.execPath, [path.join(ROOT, 'apps', 'web', 'scripts', 'check-el-registry.mjs')], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      elRegistryOut = String(e?.stdout ?? '');
    }
  }
  const m = elRegistryOut.match(/el-\*\s*标签\s*(\d+)\s*种\s*(\d+)\s*处/);
  return m ? { kinds: Number(m[1]), sites: Number(m[2]) } : null;
}

/**
 * 侧栏菜单项数：`MainLayout.vue` 的 `groups[].items` 条目数（单一来源）。
 * 为什么用代码而不是数文档表格：R17 之后「影视」并入「我的库」分组，表格行数变了、
 * 条目数没变 —— 只有从 `groups` 数才不会被表格形态带偏。
 */
function sidebarItems() {
  const text = readText('apps/web/src/layouts/MainLayout.vue');
  const block = text.match(/const groups[\s\S]*?\n\];/);
  const n = block ? (block[0].match(/\bpath:\s*'/g) || []).length : 0;
  return n || SKIP;
}

const METRICS = [
  def('bundle-raw', '首屏 raw (kB)', /首屏/, /([\d,]+\.\d+)\s*kB/, fromBundle('raw'), true),
  def('bundle-gzip', '首屏 gzip (kB)', /gzip/, /gzip\s*\*{0,2}\s*([\d,]+\.\d+)\s*kB/, fromBundle('gzip'), true),
  def('pkg-typecheck', '带 typecheck 的包', /typecheck/, /(\d+\s*\/\s*\d+)/, () => {
    const n = pkgs().typecheck;
    return { expect: `${n}/${n}`, command: 'pnpm-workspace.yaml 的 packages/* apps/* 里 scripts.typecheck 计数' };
  }),
  def('pkg-total', 'workspace 包数', /workspace projects/, /（(\d+) 个包 \+ 根）/, () => ({
    expect: pkgs().total,
    command: 'pnpm-workspace.yaml 的 packages/* apps/* 目录计数',
  })),
  def('java-methods', 'java worker 方法数', /JAVA_WORKER_METHODS/, /JAVA_WORKER_METHODS[^\n]*?(\d+)\D{0,4}个方法/, () => {
    const body = readText('packages/core/src/diag/java-surface.ts').match(/JAVA_WORKER_METHODS[^=]*=\s*\[([\s\S]*?)\]/);
    const n = body ? (body[1].match(/'[^']+'/g) || []).length : 0;
    return n ? { expect: n, command: 'diag/java-surface.ts 的 JAVA_WORKER_METHODS 条目数' } : SKIP;
  }),
  def('worker-pool-lines', 'worker-pool.ts 行数', /worker-pool\.ts/, /([\d,]+)\s*行/, () => ({
    expect: countLines('packages/core/src/sandbox/worker-pool.ts'),
    command: 'wc -l packages/core/src/sandbox/worker-pool.ts',
  })),
  def('scc', 'packages/core SCC', /SCC/, /SCC\s*(\d+)/, () => {
    const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'cycle-check.mjs'), 'packages/core'], { cwd: ROOT, encoding: 'utf8' });
    const m = out.match(/SCC\s+(\d+)/);
    return m ? { expect: Number(m[1]), command: 'node scripts/cycle-check.mjs packages/core → "SCC N 个"' } : SKIP;
  }),
  def('docs-count', 'docs 篇数（docs-size）', /docs-size/, /(\d+)\s*个\s*\.md/, () => {
    const n = docFiles();
    // 内部工作树（含 docs/rounds）没有统一口径 ⇒ 跳过，不误报（见 docFiles 注释）
    return n === SKIP
      ? SKIP
      : { expect: n, command: 'node scripts/docs-size.mjs → "合计 N 个 .md"（仅公开快照口径）' };
  }),
  /** R31 新增：侧栏菜单项（锚点「侧栏导航」，取数 `MainLayout.vue` 的 `groups[].items`） */
  def('sidebar-items', '侧栏菜单项', /侧栏导航/, /(\d+)\s*项/, () => {
    const n = sidebarItems();
    return n === SKIP ? SKIP : { expect: n, command: 'apps/web/src/layouts/MainLayout.vue 的 groups[].items 条数' };
  }),
  /** R31 新增：`el-*` 标签种类 / 出现处数（锚点「el-registry」，取数 `check-el-registry.mjs`） */
  def('el-tag-kinds', 'el-* 标签种类', /el-registry/, /(\d+)\*{0,2}\s*种/, () => {
    const r = elRegistry();
    return r ? { expect: r.kinds, command: 'node apps/web/scripts/check-el-registry.mjs → "el-* 标签 N 种 M 处"' } : SKIP;
  }),
  def('el-tag-sites', 'el-* 标签处数', /el-registry/, /(\d+)\*{0,2}\s*处/, () => {
    const r = elRegistry();
    return r ? { expect: r.sites, command: 'node apps/web/scripts/check-el-registry.mjs → "el-* 标签 N 种 M 处"' } : SKIP;
  }),
  /** R34 新增：侧车包内环（锚点「scc-sidecar-jvm」，取数 `cycle-check`） */
  def('scc-sidecar-jvm', 'sidecar-jvm 包内环', /scc-sidecar-jvm/, /包内环\s*\*{0,2}(\d+)/, () => {
    const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'cycle-check.mjs'), 'packages/sidecar-jvm'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    const m = out.match(/SCC\s+(\d+)/);
    return m ? { expect: Number(m[1]), command: 'node scripts/cycle-check.mjs packages/sidecar-jvm → "SCC N 个"' } : SKIP;
  }),
  /** R34 新增：bat 写死本机绝对路径（锚点「bat-abs-path」，取数 start-server.bat 的盘符路径） */
  def('bat-abs-path', 'bat 写死本机路径', /bat-abs-path/, /写死本机绝对路径\s*\*{0,2}(\d+)/, () => {
    const text = readText('start-server.bat');
    const n = (text.match(/[A-Za-z]:\\/g) || []).length;
    return { expect: n, command: 'start-server.bat 里 `[A-Za-z]:\\` 出现次数（0 = 全部改成 %~dp0）' };
  }),
  /** R34 新增：UI 债四类指标（锚点各自独立，取数 `audit-ui.mjs --json`） */
  def('audit-contrast', '对比度失败声明点', /audit-contrast/, /失败\s*\*{0,2}(\d+)/, fromAudit((j) => j.contrast.failNodes)),
  def('audit-font-11', '≤11px 字号声明', /audit-font-11/, /≤11px\s*\*{0,2}(\d+)/, fromAudit((j) => j.fontSize.le11)),
  def('audit-fake-button', '假按钮', /audit-fake-button/, /@click`?\s*\*{0,2}(\d+)/, fromAudit((j) => j.fakeButtons.count)),
  def('audit-media', '@media 块', /audit-media/, /@media[^\n]*?(\d+)\*{0,2}\s*块/, fromAudit((j) => j.media.blocks)),
  /** R35 新增：三条 R34 未落的锚点（用例数 / 入口 chunk / 挂载数） */
  def('test-count', '全量用例数', /test-count/, /test-count`?\s*\*{0,2}([\d,]+)/, () => {
    const j = readCountArtifact('tmp/test-count.json');
    return j && typeof j.tests === 'number' ? { expect: j.tests, command: 'node scripts/test-count.mjs → tmp/test-count.json 的 tests' } : SKIP;
  }),
  def('test-mount', '挂载用例数', /test-mount/, /test-mount`?\s*\*{0,2}([\d,]+)/, () => {
    const j = readCountArtifact('tmp/mount-count.json');
    return j && typeof j.tests === 'number' ? { expect: j.tests, command: 'node scripts/test-count.mjs --mount → tmp/mount-count.json 的 tests' } : SKIP;
  }),
  def('entry-chunk', '入口 chunk 字节', /entry-chunk/, /entry-chunk`?\s*\*{0,2}([\d,]+)\s*B/, () => {
    const j = bundleJson();
    if (j === SKIP) return SKIP;
    const c = (j.chunks ?? []).find((x) => /(^|\/)index-[^/]*\.js$/.test(String(x.file)));
    return c ? { expect: c.rawBytes, command: 'node apps/web/scripts/check-bundle-budget.mjs --json → chunks[index].rawBytes' } : SKIP;
  }),
];

/** 数字比数字（容差 0.005 给 kB 两位小数）；带 `/` 的（如 11/11）按串比 */
function same(docRaw, expect, float) {
  const a = toNum(docRaw);
  if (!Number.isNaN(a) && !Number.isNaN(Number(expect))) return float ? Math.abs(a - Number(expect)) < 0.005 : a === Number(expect);
  return String(docRaw).replace(/\s+/g, '') === String(expect);
}

const rows = [];
const checked = new Set();
for (const name of fs.readdirSync(GUIDES).filter((f) => f.endsWith('.md')).sort()) {
  const file = path.relative(ROOT, path.join(GUIDES, name)).split(path.sep).join('/');
  readText(file).split('\n').forEach((line, i) => {
    for (const m of METRICS) {
      if (!m.anchor.test(line)) continue;
      const hit = line.match(m.pick);
      if (!hit) continue;
      const src = m.from();
      if (src === SKIP) continue;
      checked.add(m.id);
      rows.push({ file, line: i + 1, id: m.id, label: m.label, doc: hit[1].trim(), expect: m.float ? Number(src.expect).toFixed(2) : String(src.expect), ok: same(hit[1], src.expect, m.float), command: src.command });
    }
  });
}
const bad = rows.filter((r) => !r.ok);
const skipped = METRICS.filter((m) => !checked.has(m.id)).map((m) => m.id);
/** 跳过原因逐条写明：早先所有指标共用一句「首屏未构建属正常」，docs-count 被跳时提示是错的（R28 遗留，R29 修）。 */
const SKIP_NOTE = {
  'bundle-raw': '首屏未构建属正常',
  'bundle-gzip': '首屏未构建属正常',
  'docs-count': '内部树含 docs/rounds，篇数口径只在公开快照成立',
  'audit-contrast': 'UI 度量脚本缺失或输出非 JSON',
  'audit-font-11': 'UI 度量脚本缺失或输出非 JSON',
  'audit-fake-button': 'UI 度量脚本缺失或输出非 JSON',
  'audit-media': 'UI 度量脚本缺失或输出非 JSON',
  'scc-sidecar-jvm': 'cycle-check 或 sidecar-jvm 目录缺失',
  'bat-abs-path': 'start-server.bat 缺失',
  'test-count': '未跑 node scripts/test-count.mjs（tmp/test-count.json 不存在）',
  'test-mount': '未跑 node scripts/test-count.mjs --mount（tmp/mount-count.json 不存在）',
  'entry-chunk': '首屏未构建（取不到 chunks[]）',
};
const code = bad.length ? 1 : checked.size ? 0 : 2;
if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify({ ok: code === 0, code, checked: [...checked], skipped, skipNotes: Object.fromEntries(skipped.map((id) => [id, SKIP_NOTE[id] ?? '取数来源缺失'])), rows, mismatches: bad }, null, 2)}\n`);
} else {
  console.log('file:line'.padEnd(38) + 'metric'.padEnd(24) + 'doc'.padEnd(12) + 'actual'.padEnd(12) + 'mark');
  console.log('-'.repeat(92));
  for (const r of rows) console.log(`${r.file}:${r.line}`.padEnd(38) + r.label.padEnd(24) + r.doc.padEnd(12) + r.expect.padEnd(12) + (r.ok ? 'ok' : '✗ 不一致'));
  console.log(`\n核对 ${rows.length} 处 / 一致 ${rows.length - bad.length} 处 / 不一致 ${bad.length} 处`);
  if (skipped.length) console.warn(`[warn] 来源不可取数，已跳过：${skipped.map((id) => `${id}（${SKIP_NOTE[id] ?? '取数来源缺失'}）`).join('、')}`);
  if (bad.length) {
    console.log('不一致清单：');
    for (const r of bad) console.log(`  ${r.file}:${r.line}  ${r.label} 文档=${r.doc} 实测=${r.expect}  取数：${r.command}`);
  }
  if (code === 2) console.error('[docs-numbers] 一个指标都没核对成：docs/guides 或来源文件缺失');
}
process.exit(code);
