#!/usr/bin/env node
/**
 * 门禁负例自检（R34 / B0）
 *
 * 为什么要有它：`cycle-check` / `check-docs-numbers` 平时都是「绿的」，但没人证明它们**会红**。
 * R34 的验收判据是「CI 故意加回边必红」——这里把两件事都做成可复算的自动检查：
 *   · 依赖环：把 sidecar-jvm 的 src 复制到临时目录，往 jdk.ts 加回一条 `import … from './index'`，
 *     期望 `cycle-check` exit 1 且输出 SCC ≥ 1；同时真实仓库必须 exit 0。
 *   · 文档数字：把 docs/guides 复制一份、把一个带锚点的数字改错，期望 `check-docs-numbers --guides`
 *     exit 1 且 mismatches ≥ 1；同时真实文档必须「不一致 0」（SKIP 允许）。
 *
 * 只读仓库（临时目录在 os.tmpdir()，跑完删除），零依赖。
 * 用法：node scripts/guardrail-selftest.mjs [--verbose]
 * 退出码：0 全部符合预期 / 1 有反例没红（门禁失效）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERBOSE = process.argv.includes('--verbose');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-guard-'));

function run(args, env) {
  const r = spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...(env ?? {}) },
  });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (VERBOSE) console.log(`$ node ${args.join(' ')}\nexit ${r.status}\n${out.slice(0, 1200)}\n`);
  return { code: r.status, out };
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`);
}

try {
  // ---- 1. 依赖环：正例 ----
  const cycOk = run(['scripts/cycle-check.mjs', 'packages/sidecar-jvm']);
  check('cycle-check 正例（真实 sidecar-jvm 无环）', cycOk.code === 0 && /SCC\s+0/.test(cycOk.out), `exit ${cycOk.code} / ${/SCC\s+\d+/.exec(cycOk.out)?.[0] ?? '无 SCC 行'}`);

  // ---- 2. 依赖环：负例（加回边必红）----
  const cycDir = path.join(tmp, 'cycle');
  fs.mkdirSync(path.join(cycDir, 'src'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'packages', 'sidecar-jvm', 'src'), path.join(cycDir, 'src'), { recursive: true });
  const jdk = path.join(cycDir, 'src', 'jdk.ts');
  fs.appendFileSync(jdk, "\nimport { findJavaBin as __backEdge } from './index';\nvoid __backEdge;\n");
  const cycBad = run(['scripts/cycle-check.mjs', path.relative(ROOT, cycDir)]);
  check(
    'cycle-check 负例（加回边必红）',
    cycBad.code === 1 && /SCC\s+[1-9]/.test(cycBad.out) && /环 1/.test(cycBad.out),
    `exit ${cycBad.code} / ${/SCC\s+\d+/.exec(cycBad.out)?.[0] ?? '无 SCC 行'}`,
  );

  // ---- 3. 文档数字：正例 ----
  const docsOk = run(['scripts/check-docs-numbers.mjs', '--json']);
  let docsJson = null;
  try {
    docsJson = JSON.parse(docsOk.out.slice(docsOk.out.indexOf('{')));
  } catch {
    docsJson = null;
  }
  check(
    'check-docs-numbers 正例（不一致 0；SKIP 允许）',
    docsOk.code === 0 && Boolean(docsJson) && docsJson.mismatches?.length === 0,
    `exit ${docsOk.code} / 核对 ${docsJson?.rows?.length ?? '?'} 处 / 不一致 ${docsJson?.mismatches?.length ?? '?'} / 跳过 ${docsJson?.skipped?.length ?? '?'}`,
  );

  // ---- 4. 文档数字：负例（改错一个锚点数字必红）----
  const guidesDir = path.join(tmp, 'guides');
  fs.cpSync(path.join(ROOT, 'docs', 'guides'), guidesDir, { recursive: true });
  const target = path.join(guidesDir, 'developer-guide.md');
  const lines = fs.readFileSync(target, 'utf8').split('\n');
  const idx = lines.findIndex((l) => /workspace projects/.test(l) && /\d+\s*个包/.test(l));
  if (idx < 0) throw new Error('负例准备失败：developer-guide.md 里找不到「workspace projects … N 个包」锚点行');
  lines[idx] = lines[idx].replace(/(\d+)(\s*个包)/, (_, n, tail) => `${Number(n) + 7}${tail}`);
  fs.writeFileSync(target, lines.join('\n'));
  const docsBad = run(['scripts/check-docs-numbers.mjs', '--guides', path.relative(ROOT, guidesDir), '--json']);
  let badJson = null;
  try {
    badJson = JSON.parse(docsBad.out.slice(docsBad.out.indexOf('{')));
  } catch {
    badJson = null;
  }
  // JSON 解析依赖 `--json` 与 `--guides` 的组合；内部树里正文可能先打表格 ⇒ 再用文本兜底判定
  const textMismatch = /不一致\s*(\d+)\s*处/.exec(docsBad.out);
  const badMismatches = badJson?.mismatches?.length ?? Number(textMismatch?.[1] ?? 0);
  check(
    'check-docs-numbers 负例（改错数字必红）',
    docsBad.code === 1 && badMismatches >= 1,
    `exit ${docsBad.code} / 不一致 ${badMismatches}（改的是 ${path.relative(ROOT, target)}:${idx + 1}）`,
  );

  // ---- 5. check-arch 负例：新增裸 fetch 必红（R39 A4 归零后）----
  const fetchDir = path.join(tmp, 'arch-fetch');
  fs.mkdirSync(fetchDir, { recursive: true });
  fs.writeFileSync(path.join(fetchDir, 'bad-fetch.ts'), "export const r = fetch('https://x.test/a');\n");
  const fetchBad = run(['scripts/check-arch.mjs'], { YUEDU_ARCH_SERVER_SRC: fetchDir });
  check(
    'check-arch 负例（新增裸 fetch 必红）',
    fetchBad.code === 1 && /FAIL\s+bare-fetch/.test(fetchBad.out),
    `exit ${fetchBad.code} / ${/裸 fetch \d+ 处[^\n]*/.exec(fetchBad.out)?.[0] ?? '无 bare-fetch 行'}`,
  );

  // ---- 6. check-arch 负例：新增硬编码外链必红（R39 external-url）----
  const urlDir = path.join(tmp, 'arch-url');
  fs.mkdirSync(urlDir, { recursive: true });
  fs.writeFileSync(path.join(urlDir, 'bad-link.ts'), "export const u = 'https://hardcoded.test/b';\n");
  const urlBad = run(['scripts/check-arch.mjs'], { YUEDU_ARCH_SERVER_SRC: urlDir });
  check(
    'check-arch 负例（新增硬编码外链必红）',
    urlBad.code === 1 && /FAIL\s+external-url/.test(urlBad.out),
    `exit ${urlBad.code} / ${/http\(s\):\/\/ 字面量[^\n]*/.exec(urlBad.out)?.[0] ?? '无 external-url 行'}`,
  );

  // ---- 7. lint 规则一负例：新增 `any` 必红（R40）----
  const anyDir = path.join(tmp, 'lint-any');
  fs.mkdirSync(anyDir, { recursive: true });
  fs.writeFileSync(path.join(anyDir, 'bad-any.ts'), 'export const bad: any = 1;\n');
  const anyBad = run(['scripts/check-no-explicit-any.mjs'], { YUEDU_LINT_WEB_SRC: anyDir });
  check(
    'check-no-explicit-any 负例（新增 any 必红）',
    anyBad.code === 1 && /FAIL\s+no-explicit-any/.test(anyBad.out) && /bad-any\.ts:1/.test(anyBad.out),
    `exit ${anyBad.code} / ${/显式 any \d+ 处[^\n]*/.exec(anyBad.out)?.[0] ?? '无 no-explicit-any 行'}`,
  );

  // ---- 8. lint 规则二负例：裸 `!important` 必红（R40）----
  const impDir = path.join(tmp, 'lint-important');
  fs.mkdirSync(impDir, { recursive: true });
  fs.writeFileSync(
    path.join(impDir, 'BadStyle.vue'),
    `<template><div class="a" /></template>\n<style scoped>\n.a { color: red !important; }\n</style>\n`,
  );
  const impBad = run(['scripts/check-no-important.mjs'], { YUEDU_LINT_WEB_SRC: impDir });
  check(
    'check-no-important 负例（新增裸 !important 必红）',
    impBad.code === 1 && /FAIL\s+no-important/.test(impBad.out) && /BadStyle\.vue:3/.test(impBad.out),
    `exit ${impBad.code} / ${/!\s*important[^\n]*/.exec(impBad.out)?.[0] ?? '无 no-important 行'}`,
  );
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n门禁自检：${results.length - failed.length}/${results.length} 符合预期${failed.length ? `；${failed.length} 条门禁失效` : ''}`);
process.exit(failed.length ? 1 : 0);
