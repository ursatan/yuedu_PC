#!/usr/bin/env node
/**
 * 首屏字节门槛（R24）。**纯 Node，零依赖**（只用 `node:fs` / `node:path` / `node:zlib`）。
 *
 * 口径（写死在代码里，改门槛要改这里，别在 CI 里加环境变量绕过）：
 *   「首屏 closure」= `dist/index.html` 里的
 *     ① `<script type="module" src>`（入口）；
 *     ② **全部** `<link rel="modulepreload" href>`（入口的静态依赖，浏览器会同步预载）。
 *   **不计入**：`rel="prefetch"`、`rel="preload"`（含 `as=style`）、动态 `import()` 出来的 chunk。
 *   这样「把代码挪进异步 chunk 骗过门槛」不会生效 —— 挪走的代码不再属于首屏，但首页
 *   （`DashboardView`）及其依赖本来就该在 closure 里，挪走会立刻被 `tests/router-lazy.test.ts` 抓到。
 *
 * 用法：
 *   node scripts/check-bundle-budget.mjs            # 人读格式，达标 exit 0 / 超标 exit 1
 *   node scripts/check-bundle-budget.mjs --json     # 结构化结果（给后续轮次复算）
 *   node scripts/check-bundle-budget.mjs --dist DIR # 指定 dist 目录（仅测试用）
 *
 * 退出码：0 达标 / 1 超标 / 2 没有可用产物（未构建、index.html 缺失、引用的文件不存在）。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** 2.5 MB / 800 kB（1024 进制，与构建日志的 kB 口径一致） */
export const RAW_LIMIT = 2_621_440;
export const GZIP_LIMIT = 819_200;

/**
 * 单块上限（R31）。与上面的「首屏 closure 总量」**并列**，任一超标都 `exit 1`。
 *
 * 为什么光有 closure 总量不够：R30 把 `vendor-element` 从 939,407 B 压到 195,428 B，
 * 但只要有人把 `main.ts` 改回 `import ElementPlus from 'element-plus'`（根导入），
 * `vite build` 照样成功、closure 也只涨到 ~1.9 MB（仍在 2.5 MB 内）⇒ **收益回潮无人拦**。
 * 所以对「按需注册」的直接证据 —— `vendor-element-*.js` —— 钉一条只许降不许涨的线。
 *
 * 口径：扫 `dist/` 下所有 `.js` 产物的**文件名**（Vite 的 hash 会被忽略），按前缀匹配。
 * 上限值不许为了过而调高；真要调整等于改产品口径，必须在 PR 里说明原因。
 */
export const CHUNK_LIMITS = [
  { name: 'vendor-element', test: (f) => /^vendor-element-.*\.js$/.test(f), limit: 220_000 },
  { name: 'index', test: (f) => /^index-.*\.js$/.test(f), limit: 500_000 },
];

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIST = resolve(SCRIPT_DIR, '..', 'dist');

/** 解析 HTML 标签上的属性（够用即可：只认 `name="value"` / `name='value'` / 裸属性） */
function attrsOf(tag) {
  const out = Object.create(null);
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  const body = tag.replace(/^<\s*\/?\s*[a-zA-Z0-9-]+/, '').replace(/\/?>$/, '');
  let m;
  while ((m = re.exec(body))) {
    const key = m[1].toLowerCase();
    const value = m[2] ?? m[3] ?? m[4] ?? '';
    if (!(key in out)) out[key] = value;
  }
  return out;
}

/** 把 HTML 里的 URL 落成 dist 下的真实文件路径（去掉 query/hash、处理 base 前缀） */
function fileOfUrl(distDir, url) {
  const clean = decodeURIComponent(String(url).split('#')[0].split('?')[0]);
  if (!clean) return null;
  if (clean.startsWith('/')) return join(distDir, clean.slice(1));
  return resolve(distDir, clean);
}

/**
 * 从 index.html 抽首屏 closure。
 * @returns {{entry: string|null, files: string[], links: string[]}}
 */
export function parseFirstScreen(html, distDir) {
  const scripts = [];
  const preloads = [];
  const others = [];

  const tagRe = /<script\b[^>]*>|<link\b[^>]*>/gi;
  let m;
  while ((m = tagRe.exec(html))) {
    const tag = m[0];
    const a = attrsOf(tag);
    if (tag.toLowerCase().startsWith('<script')) {
      if ((a.type ?? '').toLowerCase() === 'module' && a.src) scripts.push(a.src);
      continue;
    }
    const rel = (a.rel ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!a.href) continue;
    if (rel.includes('modulepreload')) {
      preloads.push(a.href);
      continue;
    }
    // prefetch / preload / stylesheet / icon … 都不是首屏 closure 的一份子（见文件头口径）
    if (rel.length) others.push({ rel: rel.join(' '), href: a.href });
  }

  // 入口取第一个 `<script type="module" src>`：Vite 单入口产物只会有一个
  const entry = scripts[0] ? fileOfUrl(distDir, scripts[0]) : null;
  const files = [entry, ...preloads.map((h) => fileOfUrl(distDir, h))].filter(Boolean);
  return { entry, files: [...new Set(files)], links: [...scripts, ...preloads], others };
}

function kb(bytes) {
  return (bytes / 1024).toFixed(2);
}

function measure(files) {
  return files.map((file) => {
    const buf = readFileSync(file);
    return { file, rawBytes: buf.length, gzipBytes: gzipSync(buf).length };
  });
}

/**
 * 扫 `dist/` 下全部 `.js`，按 `CHUNK_LIMITS` 逐个比字节。
 * 递归是为了兼容 `vite.assetsDir` 被改过的情形；目前产物都在 `dist/assets/` 一层。
 */
function measureChunks(distDir) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.isFile() && e.name.endsWith('.js')) {
        for (const rule of CHUNK_LIMITS) {
          if (!rule.test(e.name)) continue;
          const rawBytes = statSync(abs).size;
          out.push({ file: abs, name: e.name, rule: rule.name, rawBytes, limit: rule.limit, ok: rawBytes <= rule.limit });
        }
      }
    }
  };
  walk(distDir);
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

/** 超标时给出的**修法**（Task 2 要求：文案必须指向注册表检查，而不是只说「超了」） */
const CHUNK_FIX_HINT =
  '改 ElementPlus 注册表请跑 node apps/web/scripts/check-el-registry.mjs（= pnpm --filter @yuedu/web check:el-registry）核对「用了哪些 el-* / 注册了哪些」；' +
  '单个分块涨大通常是某处又改回根导入 `import ElementPlus from \'element-plus\'`。';

function table(rows, rawBytes, gzipBytes) {
  const nameW = Math.max(4, ...rows.map((r) => r.file.length));
  const head = `${'文件'.padEnd(nameW)}  ${'raw'.padStart(12)}  ${'gzip'.padStart(12)}  ${'占 raw'.padStart(8)}`;
  const lines = [head, '-'.repeat(head.length)];
  for (const r of rows) {
    const share = rawBytes ? `${((r.rawBytes / rawBytes) * 100).toFixed(1)}%` : '0.0%';
    lines.push(
      `${r.file.padEnd(nameW)}  ${`${kb(r.rawBytes)} kB`.padStart(12)}  ${`${kb(r.gzipBytes)} kB`.padStart(12)}  ${share.padStart(8)}`,
    );
  }
  return lines.join('\n');
}

function main(argv) {
  const json = argv.includes('--json');
  const distFlag = argv.indexOf('--dist');
  const distDir = distFlag >= 0 && argv[distFlag + 1] ? resolve(argv[distFlag + 1]) : DEFAULT_DIST;

  /**
   * 相对 dist 的展示名。**必须统一成 POSIX 分隔符**：
   * HTML 里的 href 是 `/`，而 Windows 下从绝对路径 slice 出来的是 `\` ——
   * 两边不一致会让 `--json` 输出与用例期望在 Windows 上漂移（R24 合并时实测 3 条用例红）。
   */
  const relFile = (abs) => abs.slice(distDir.length + 1).split('\\').join('/');

  const fail = (message) => {
    if (json) process.stdout.write(`${JSON.stringify({ error: message, ok: false }, null, 2)}\n`);
    else process.stderr.write(`[bundle-budget] ${message}\n`);
    process.exit(2);
  };

  let distStat;
  try {
    distStat = statSync(distDir);
  } catch {
    fail(`dist 不存在，先 pnpm --filter @yuedu/web build（找不到 ${distDir}）`);
    return;
  }
  if (!distStat.isDirectory()) fail(`${distDir} 不是目录，先 pnpm --filter @yuedu/web build`);

  const indexPath = join(distDir, 'index.html');
  let html;
  try {
    html = readFileSync(indexPath, 'utf8');
  } catch {
    fail(`dist/index.html 不存在，先 pnpm --filter @yuedu/web build（找不到 ${indexPath}）`);
    return;
  }

  const { files } = parseFirstScreen(html, distDir);
  if (!files.length) fail('index.html 里没有解析到入口 script / modulepreload，构建产物异常（先 pnpm --filter @yuedu/web build）');

  const missing = files.filter((f) => {
    try {
      return !statSync(f).isFile();
    } catch {
      return true;
    }
  });
  if (missing.length) fail(`index.html 引用的文件不存在：\n  ${missing.join('\n  ')}`);

  const rows = measure(files);
  const rawBytes = rows.reduce((n, r) => n + r.rawBytes, 0);
  const gzipBytes = rows.reduce((n, r) => n + r.gzipBytes, 0);
  const closureOk = rawBytes <= RAW_LIMIT && gzipBytes <= GZIP_LIMIT;
  const chunkRows = measureChunks(distDir);
  const chunkBad = chunkRows.filter((c) => !c.ok);
  const ok = closureOk && chunkBad.length === 0;

  if (json) {
    const payload = {
      rawBytes,
      gzipBytes,
      files: rows.map((r) => ({
        file: relFile(r.file),
        rawBytes: r.rawBytes,
        gzipBytes: r.gzipBytes,
      })),
      limits: { rawBytes: RAW_LIMIT, gzipBytes: GZIP_LIMIT },
      /** R31 新增（只加不删）：per-chunk 明细与上限，供后续轮次复算 */
      chunks: chunkRows.map((c) => ({
        file: relFile(c.file),
        name: c.name,
        rule: c.rule,
        rawBytes: c.rawBytes,
        limit: c.limit,
        ok: c.ok,
      })),
      chunkLimits: CHUNK_LIMITS.map((r) => ({ name: r.name, limit: r.limit })),
      ok,
    };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    const short = rows.map((r) => ({ ...r, file: relFile(r.file) }));
    if (ok) {
      process.stdout.write(`首屏 raw ${kb(rawBytes)} kB / gzip ${kb(gzipBytes)} kB（门槛 2.5 MB / 800 kB）\n`);
      for (const c of chunkRows) {
        process.stdout.write(`分块 ${relFile(c.file)} ${c.rawBytes} B（上限 ${c.limit} B）\n`);
      }
    } else {
      if (!closureOk) {
        process.stderr.write(`${table(short, rawBytes, gzipBytes)}\n\n`);
        const overRaw = rawBytes - RAW_LIMIT;
        const overGzip = gzipBytes - GZIP_LIMIT;
        if (overRaw > 0) process.stderr.write(`超出 raw ${kb(overRaw)} kB（上限 ${kb(RAW_LIMIT)} kB）\n`);
        if (overGzip > 0) process.stderr.write(`超出 gzip ${kb(overGzip)} kB（上限 ${kb(GZIP_LIMIT)} kB）\n`);
        process.stderr.write('首屏预算超标：检查上面的明细表，最大的那几行就是首屏该挪走的依赖\n');
      }
      for (const c of chunkBad) {
        process.stderr.write(
          `分块超标 ${relFile(c.file)}：${c.rawBytes} B > 上限 ${c.limit} B（规则 ${c.rule}-*.js，超出 ${c.rawBytes - c.limit} B）\n`,
        );
      }
      if (chunkBad.length) process.stderr.write(`${CHUNK_FIX_HINT}\n`);
    }
  }

  process.exit(ok ? 0 : 1);
}

// 只在被直接执行时跑 main（供单测 import 复用 parseFirstScreen）
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
