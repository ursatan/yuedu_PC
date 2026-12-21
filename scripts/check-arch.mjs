#!/usr/bin/env node
/**
 * 架构判据五条（R34 / B0 补做；把散在 ADR 与排期表里的「人工评审」变成一条可执行命令）
 *
 * 为什么要有它：架构约束原本只写在 ADR 与任务书里，靠评审人肉记；一旦换人就会退化。
 * 这里固定五条**当前应为绿**的判据，任何一条被破坏 CI 立刻红：
 *
 *   1. `scc`           包内静态环 = 0（`packages/`，复用 `scripts/cycle-check.mjs` 的 Tarjan 口径）
 *   2. `bare-fetch`    `apps/server/src` 的裸 `fetch(` 必须为 **0**（回环 `127.0.0.1` 自调不计；
 *                      注释与模板字符串里的页内脚本不计 —— 与排期书「8 处裸 fetch」同口径）
 *   3. `facade-engine` `packages/facade/**` 不得出现 `@yuedu/engine-`，且 package.json 不得依赖引擎（ADR-0003）
 *   4. `reader-exports` `apps/web/src/stores/reader.ts` 的导出集合冻结（只许这 6 个名字，ADR-0004）
 *   5. `web-server`    `apps/web/src` 不得 import 服务端实现（Web 只能走 HTTP，不能跨层引 `apps/server`）
 *   6. `external-url`  `apps/server/src` 非测试文件里的 `http(s)://` **字面量**按「文件 → 处数」冻基线，
 *                      只减不增（防新增硬编码外链；R39 建立基线）
 *
 * 口径细节：
 *   · 剥注释 + 剥字符串/模板字面量后再扫 `fetch(`，避免把 `// fetch(...)` 与注入脚本算进来；
 *   · 回环自调按**原始行**（含字符串）判断：同一条语句/后两行里出现 `127.0.0.1` / `localhost` 记为自调；
 *   · 白名单按「文件 → 处数」比对：**只减不增**，新增文件或同文件多处都算违规（R39 已把 A4 归零）；
 *   · `external-url` 只剥注释、保留字符串（字面量本来就在字符串里），回环地址同样计入基线。
 *   · `YUEDU_ARCH_SERVER_SRC` 可把扫描目录指到临时目录（`guardrail-selftest` 的负例用）。
 *
 * 零依赖、只读仓库。用法：`node scripts/check-arch.mjs [--json]`
 * 退出码：0 全绿 / 1 有判据不满足
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXTS = ['.ts', '.tsx', '.mts', '.vue'];

/** 裸 fetch 白名单：文件 → 处数（R39 已归零；任何新增裸 fetch 都红） */
const FETCH_WHITELIST = {};

/**
 * 硬编码外链白名单：文件 → `http(s)://` 字面量处数（R39 实测基线；只减不增）。
 * 新增文件或同文件处数上涨 ⇒ `external-url` 红。
 */
const URL_LITERAL_WHITELIST = {
  // R46：段评那两条「回环自调 `/api/proxy`」的 `http://127.0.0.1:${PORT}` 随路由搬到簇文件
  // （总数不变、只换文件：app.ts 的 2 处已归零，故原 `apps/server/src/app.ts: 2` 一并删掉）
  'apps/server/src/routes/sources/review.ts': 2,
  'apps/server/src/browser-session.ts': 1,
  'apps/server/src/cors.ts': 2,
  'apps/server/src/demo-engine.ts': 5,
  'apps/server/src/edge-tts.ts': 2,
  'apps/server/src/index.ts': 1,
  'apps/server/src/renderer.ts': 1,
  'apps/server/src/review.ts': 1,
  'apps/server/src/routes/proxy/guard.ts': 3,
  'apps/server/src/routes/system/ops.ts': 2,
  'apps/server/src/tvbox-pan-cleanup.ts': 8,
  'apps/server/src/tvbox-pan-login.ts': 15,
};

/** 扫描根（`YUEDU_ARCH_SERVER_SRC` 仅供自检指向临时目录） */
const SERVER_SRC = process.env.YUEDU_ARCH_SERVER_SRC
  ? path.resolve(process.env.YUEDU_ARCH_SERVER_SRC)
  : path.join(ROOT, 'apps', 'server', 'src');

/** reader store 冻结导出（ADR-0004：新增必须走 ADR 修订 + 本表更新） */
const READER_EXPORTS = ['Bookmark', 'ShelfBook', 'ShelfGroup', 'WatchEntry', 'itemKey', 'useReaderStore'];

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.git') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else if (EXTS.includes(path.extname(ent.name))) out.push(full);
  }
  return out;
}

/**
 * 「生产代码」判据：`.ts` 且不是测试。
 * R40：`__tests__/` 下的**非 `*.test.ts`** 也是测试代码（如 `helpers/ctx.ts` 的假上游要绑
 * `http://127.0.0.1:<port>`）⇒ 一并排除；生产文件一个都没被放宽。
 */
// Windows 的 walk() 给的是反斜杠路径 ⇒ 分隔符要两种都认（R40 合并时 `__tests__/helpers/ctx.ts` 被误判为产物代码）
const isProdTs = (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !/__tests__[\\/]/.test(f);

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/** 剥块注释与整行 `//`，保留换行（行号不变） */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map((l) => (/^\s*\/\//.test(l) ? ' '.repeat(l.length) : l))
    .join('\n');
}

/** 再把字符串/模板字面量替换成空串（保留换行数），用于只扫「代码」 */
function stripStrings(src) {
  return src
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/'(?:\\[\s\S]|[^'\\\n])*'/g, "''")
    .replace(/"(?:\\[\s\S]|[^"\\\n])*"/g, '""');
}

function hitLines(src, regex) {
  const out = [];
  src.split('\n').forEach((line, i) => {
    if (regex.test(line)) out.push({ line: i + 1, text: line.trim() });
    regex.lastIndex = 0;
  });
  return out;
}

const checks = [];

// ---- 1. 包内环 ----
function sccCheck() {
  let out = '';
  try {
    out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'cycle-check.mjs'), 'packages'], { cwd: ROOT, encoding: 'utf8' });
  } catch (e) {
    out = String(e.stdout ?? '');
  }
  const m = out.match(/SCC\s+(\d+)/);
  const n = m ? Number(m[1]) : null;
  checks.push({ id: 'scc', ok: n === 0, detail: `packages/ SCC=${n ?? '未取到'}（期望 0）`, command: 'node scripts/cycle-check.mjs packages' });
}

// ---- 2. 裸 fetch 白名单 ----
function fetchCheck() {
  const dir = SERVER_SRC;
  const hits = [];
  for (const file of walk(dir).filter(isProdTs)) {
    const raw = fs.readFileSync(file, 'utf8').split('\n');
    const code = stripStrings(stripComments(raw.join('\n'))).split('\n');
    code.forEach((line, i) => {
      if (!/(^|[^a-zA-Z0-9_$.])fetch\s*\(/.test(line)) return;
      // 回环自调用原始行（+后两行）判断：模板串被剥掉了，URL 只剩空白
      const context = raw.slice(i, i + 3).join('\n');
      if (/127\.0\.0\.1|localhost/.test(context)) return;
      hits.push({ file: rel(file), line: i + 1 });
    });
  }
  const byFile = {};
  for (const h of hits) byFile[h.file] = (byFile[h.file] ?? 0) + 1;
  const extra = Object.entries(byFile).filter(([f, n]) => n > (FETCH_WHITELIST[f] ?? 0));
  const total = hits.length;
  const allowed = Object.values(FETCH_WHITELIST).reduce((a, b) => a + b, 0);
  checks.push({
    id: 'bare-fetch',
    ok: extra.length === 0 && total <= allowed,
    detail: `裸 fetch ${total} 处（白名单 ${allowed}）${extra.length ? `；越界：${extra.map(([f, n]) => `${f} ${n}>${FETCH_WHITELIST[f] ?? 0}`).join('、')}` : ''}`,
    command: 'git grep -nE "[^a-zA-Z_.]fetch\\(" -- apps/server/src（再排除回环自调与页内脚本文本）',
    hits,
  });
}

// ---- 3. facade 不得依赖引擎 ----
function facadeCheck() {
  const files = walk(path.join(ROOT, 'packages', 'facade'));
  const hits = [];
  for (const f of files) {
    stripComments(fs.readFileSync(f, 'utf8')).split('\n').forEach((line, i) => {
      if (/@yuedu\/engine-/.test(line)) hits.push({ file: rel(f), line: i + 1, text: line.trim() });
    });
  }
  const deps = Object.keys(JSON.parse(read('packages/facade/package.json')).dependencies ?? {}).filter((k) => k.includes('engine'));
  checks.push({
    id: 'facade-engine',
    ok: hits.length === 0 && deps.length === 0,
    detail: `facade 内 @yuedu/engine- 命中 ${hits.length} 处；package.json 引擎依赖 ${deps.length} 个（期望 0/0）`,
    command: 'git grep -n "@yuedu/engine-" -- packages/facade',
    hits,
  });
}

// ---- 4. reader store 导出冻结 ----
function readerExportsCheck() {
  const text = read('apps/web/src/stores/reader.ts');
  const names = new Set();
  for (const m of text.matchAll(/^export\s+(?:declare\s+)?(?:interface|type|const|function|class|enum)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  for (const m of text.matchAll(/^export\s+(?:type\s+)?\{([^}]+)\}/gm)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) names.add(name);
    }
  }
  const actual = [...names].sort();
  const expected = [...READER_EXPORTS].sort();
  const added = actual.filter((n) => !expected.includes(n));
  const removed = expected.filter((n) => !actual.includes(n));
  checks.push({
    id: 'reader-exports',
    ok: added.length === 0 && removed.length === 0,
    detail: `导出 ${actual.length} 个（冻结 ${expected.length}）${added.length ? `；新增：${added.join('、')}` : ''}${removed.length ? `；缺失：${removed.join('、')}` : ''}`,
    command: 'node scripts/check-arch.mjs（解析 apps/web/src/stores/reader.ts 的 export 声明）',
    actual,
  });
}

// ---- 5. Web 不得跨层 import 服务端 ----
function webServerCheck() {
  const files = walk(path.join(ROOT, 'apps', 'web', 'src'));
  const hits = [];
  for (const f of files) {
    const code = stripStrings(stripComments(fs.readFileSync(f, 'utf8')));
    hitLines(code, /(?:from\s*|import\s*\(\s*)['"][^'"]*(?:apps\/server|@yuedu\/server)/).forEach((h) => hits.push({ file: rel(f), ...h }));
  }
  checks.push({
    id: 'web-server',
    ok: hits.length === 0,
    detail: `apps/web/src 跨层 import 服务端 ${hits.length} 处（期望 0）`,
    command: 'git grep -nE "from .*(apps/server|@yuedu/server)" -- apps/web/src',
    hits,
  });
}

// ---- 6. 硬编码外链字面量（只减不增）----
function externalUrlCheck() {
  const byFile = {};
  for (const file of walk(SERVER_SRC).filter(isProdTs)) {
    const code = stripComments(fs.readFileSync(file, 'utf8'));
    const n = (code.match(/https?:\/\//g) ?? []).length;
    if (n) byFile[rel(file)] = n;
  }
  const extra = Object.entries(byFile).filter(([f, n]) => n > (URL_LITERAL_WHITELIST[f] ?? 0));
  checks.push({
    id: 'external-url',
    ok: extra.length === 0,
    detail: `http(s):// 字面量 ${Object.keys(byFile).length} 个文件${extra.length ? `；越界：${extra.map(([f, n]) => `${f} ${n}>${URL_LITERAL_WHITELIST[f] ?? 0}`).join('、')}` : ''}`,
    command: 'node scripts/check-arch.mjs（扫 apps/server/src 非测试 .ts，剥注释后计 `http(s)://`）',
    files: byFile,
  });
}

sccCheck();
fetchCheck();
facadeCheck();
readerExportsCheck();
webServerCheck();
externalUrlCheck();

const bad = checks.filter((c) => !c.ok);
if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify({ ok: bad.length === 0, checks }, null, 2)}\n`);
} else {
  for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.id.padEnd(14)} ${c.detail}`);
  console.log(`\n架构判据：${checks.length - bad.length}/${checks.length} 通过`);
}
process.exit(bad.length ? 1 : 0);
