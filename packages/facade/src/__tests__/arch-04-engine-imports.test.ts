/**
 * `ARCH-04` **禁止 `facade → engine-*`**（依赖方向断言）。
 *
 * ## 为什么要有这条
 * `@yuedu/facade` 的定位是「引擎无关的门面」：上层（server / web）只认 facade，
 * facade 通过 `@yuedu/core` 的 `EngineRegistry` 分发到具体引擎。一旦 facade 直接
 * import `@yuedu/` 下的 `engine-*` 包：
 *  · 依赖方向变成 facade → engine ⇒ 引擎包相互可见，R20 刚拆掉的环会重新长回来；
 *  · facade 的单测不再能「用 mock 引擎」隔离具体引擎；
 *  · `packages/facade/package.json` 的 dependencies 会被迫跟着改，构建顺序也被绑死。
 *
 * ## 判据
 * 扫 `packages/facade/src/**\/*.ts`（含测试文件）里的**静态依赖**：
 *  · `import … from '@yuedu/' + 'engine-*'`（含 `import type`、副作用 import）；
 *  · `export … from` 同前缀的 re-export（同样是静态依赖）；
 *  · 动态 `import()` / `require(...)`（仍是硬依赖）。
 * 命中即失败，并打印 `文件:行`。
 *
 * ## 基线例外（`BASELINE_ALLOWED`）—— R22 已清零
 * R21 时 `importer.ts` 还从 `engine-tvbox` 包取 TVBox 配置判据，登记了 1 条例外。
 * R22 把配置层抽成 `@yuedu/tvbox-config`（facade 依赖「配置层」而不是「引擎」）后，
 * **例外已清零**：表必须为空（`ARCH-04 例外已清零` 用例断言 `length === 0`）。
 * 机制保留 —— 表**不是**免检牌：
 *  · 任何**新**命中 ⇒ 立刻失败；
 *  · 表里若再登记条目，必须仍然存在（消失也要失败：名单不许腐烂）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC_DIR = path.join(import.meta.dirname, '..');
const FACADE_PKG = path.join(import.meta.dirname, '..', '..', 'package.json');
const ENGINE_SPEC = /@yuedu\/engine-[a-z0-9-]+/;

/**
 * 当前**已存在**的命中 —— **R22 起必须为空**。
 * 新增条目必须先在这里登记说明理由，否则 CI 立刻红 —— 这正是这条测试的目的；
 * 但按 `ADR-0003`（决策 4 修订），登记条目本身也要在下一轮清掉（`@yuedu/tvbox-config`
 * 的既有先例），所以这里的正常状态就是 0 条。
 */
const BASELINE_ALLOWED: ReadonlyArray<{ file: string; spec: string; why: string }> = [];

interface Hit {
  /** 相对 `packages/facade/src` 的路径 */
  file: string;
  line: number;
  spec: string;
  kind: 'import' | 'export' | 'dynamic';
  text: string;
}

/** 递归收集 `src/**\/*.ts`（不跟 node_modules；本目录下没有） */
function tsFiles(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) tsFiles(p, out);
    else if (ent.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

/** 行号（1 基）：按 `\n` 数到命中位置 */
function lineOf(src: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (src.charCodeAt(i) === 10) line += 1;
  return line;
}

/** 扫一个文件的静态/动态依赖 */
export function scanEngineImports(file: string, src: string): Hit[] {
  const hits: Hit[] = [];
  const rel = path.relative(SRC_DIR, file).split(path.sep).join('/');
  const push = (at: number, spec: string, kind: Hit['kind']): void => {
    const line = lineOf(src, at);
    const text = (src.split('\n')[line - 1] ?? '').trim();
    hits.push({ file: rel, line, spec, kind, text });
  };
  /**
   * ① `import … from '…'` / `export … from '…'` / 副作用 `import '…'`。
   * `[^;]` 限定在**同一条语句**内，避免从上一句 `export type {…};` 一路吃到下一句的 import
   * （实测会把它标成 `export`，加错 kind）。
   */
  const staticRe = /(?:^|[\n;])\s*(import|export)\b[^;]{0,400}?(?:from\s*)?['"]([^'"]+)['"]/g;
  for (const m of src.matchAll(staticRe)) {
    const spec = (m[2] ?? '').trim();
    if (!ENGINE_SPEC.test(spec)) continue;
    // 报**依赖说明符所在的字符位置**（多行 import 时报 `from '…'` 那一行，而不是 `import {` 那行）
    const at = (m.index ?? 0) + m[0].lastIndexOf(spec);
    push(at, spec, m[1] === 'export' ? 'export' : 'import');
  }
  /** ② 动态 `import('…')` / `require('…')` —— 不是静态 import，但仍是硬依赖 */
  const dynRe = /(?:import\s*\(|require\s*\()\s*['"]([^'"]+)['"]/g;
  for (const m of src.matchAll(dynRe)) {
    const spec = (m[1] ?? '').trim();
    if (!ENGINE_SPEC.test(spec)) continue;
    const at = (m.index ?? 0) + m[0].lastIndexOf(spec);
    push(at, spec, 'dynamic');
  }
  return hits;
}

function scanAll(): Hit[] {
  return tsFiles(SRC_DIR).flatMap((f) => scanEngineImports(f, fs.readFileSync(f, 'utf-8')));
}

const isAllowed = (h: Hit): boolean =>
  BASELINE_ALLOWED.some((b) => b.file === h.file && b.spec === h.spec);

test('ARCH-04 facade 不得静态 import engine-* 包（基线例外之外，命中即失败）', () => {
  const found = scanAll();
  // 清单先打出来（含基线），便于交付/复核
  for (const h of found) {
    console.warn(`[arch-04] ${h.file}:${h.line} ${h.kind} ${h.spec}${isAllowed(h) ? '（基线例外）' : ''}`);
  }
  const fresh = found.filter((h) => !isAllowed(h));
  assert.deepEqual(
    fresh.map((h) => `${h.file}:${h.line} ${h.kind} ${h.spec}`),
    [],
    'facade 出现了新的 engine-* 依赖（依赖方向应为 facade → @yuedu/core → engine）',
  );
});

test('ARCH-04 基线例外已清零（表必须为空，且登记过的命中不许腐烂）', () => {
  assert.equal(
    BASELINE_ALLOWED.length,
    0,
    'ARCH-04 例外已清零：facade 只允许依赖 @yuedu/core / @yuedu/tvbox-config，不得重新登记 engine-*',
  );
  const found = scanAll();
  for (const b of BASELINE_ALLOWED) {
    const hit = found.find((h) => h.file === b.file && h.spec === b.spec);
    assert.ok(hit, `${b.file} 的 ${b.spec} 命中已消失 ⇒ 请从 BASELINE_ALLOWED 删掉该条（${b.why}）`);
  }
});

test('ARCH-04 扫描器自检：真能抓到 import / export / type / 副作用 / 动态形态', () => {
  /**
   * ⚠️ 说明符用**字符串拼接**构造：本文件自己也在扫描范围内，直接写出完整的
   * 「@yuedu/ + engine-…」说明符会让扫描器抓到这条「样例」自己（自指假阳性）；
   * 顺带让 ADR-0003 的验收命令（git grep 引擎包前缀）保持 0 命中。
   */
  const E = '@yuedu/' + 'engine-';
  const src = [
    `import { a } from '${E}legado';`,
    `import type { B } from '${E}maccms';`,
    `export { c } from '${E}rss';`,
    `import '${E}tvbox';`,
    `const d = await import('${E}tvbox/lib/x');`,
    `import { e } from '@yuedu/core';`, // 不是 engine-* ⇒ 不该报
    `export type { F } from './hub';`, // 相对路径 ⇒ 不该报
  ].join('\n');
  const hits = scanEngineImports(path.join(SRC_DIR, 'probe.ts'), src);
  assert.deepEqual(
    hits.map((h) => `${h.line} ${h.kind} ${h.spec}`),
    [
      `1 import ${E}legado`,
      `2 import ${E}maccms`,
      `3 export ${E}rss`,
      `4 import ${E}tvbox`,
      `5 dynamic ${E}tvbox/lib/x`,
    ],
    `扫描器漏报/误报：${JSON.stringify(hits, null, 1)}`,
  );
});

test('ARCH-04 packages/facade/package.json 的 dependencies 不含 engine-*', () => {
  const pkg = JSON.parse(fs.readFileSync(FACADE_PKG, 'utf-8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const deps = Object.keys(pkg.dependencies ?? {}).filter((d) => /^@yuedu\/engine-/.test(d));
  const allowedDeps = BASELINE_ALLOWED.map((b) => b.spec);
  assert.deepEqual(
    deps.filter((d) => !allowedDeps.includes(d)),
    [],
    'facade 的 dependencies 不得出现 engine-*（R22 起基线为空：配置层走 @yuedu/tvbox-config）',
  );
});
