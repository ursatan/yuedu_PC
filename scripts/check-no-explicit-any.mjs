#!/usr/bin/env node
/**
 * 规则一：`apps/web/src` 禁止显式 `any`（R40 / B5-1）
 *
 * 为什么不是 eslint：公开树**零新依赖**（不动 `pnpm-lock.yaml`），仓库里也没有 eslint 安装；
 * `@typescript-eslint/no-explicit-any` 的判据本身很窄（只认类型位置的 `any`），这里用同一口径
 * 的静态扫描实现，形态与 `scripts/check-arch.mjs` 一致（剥注释 + 剥字符串后按行匹配）。
 *
 * 口径：
 *   · 只扫 `apps/web/src/**`（本轮授权范围），扩展名 `.ts/.tsx/.mts/.vue`；
 *   · 剥块注释 / 整行 `//` / 字符串与模板字面量 ⇒ 文档与文案里的 "any" 不算；
 *   · 命中形态：`: any`、`as any`、`<any>`、`any[]`、`Array<any>`、`Record<…, any>`；
 *   · **存量基线冻结**（只减不增）：当前 4 处，全部在 `PdfPages.vue` 的 pdf.js 动态句柄上
 *     （`import('pdfjs-dist')` 走动态导入，拿不到完整类型；R40 不做全量泛型化）。
 *     任何**新增**文件 / 同文件处数上涨 ⇒ 红，并给出 `文件:行: 代码`。
 *
 * `YUEDU_LINT_WEB_SRC` 可把扫描根指到临时目录（`scripts/guardrail-selftest.mjs` 的负例用）。
 * 零依赖、只读仓库。用法：`node scripts/check-no-explicit-any.mjs [--json]`
 * 退出码：0 未超基线 / 1 有新增 `any`
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_SRC = process.env.YUEDU_LINT_WEB_SRC
  ? path.resolve(process.env.YUEDU_LINT_WEB_SRC)
  : path.join(ROOT, 'apps', 'web', 'src');
const EXTS = ['.ts', '.tsx', '.mts', '.vue'];

/** 存量基线：文件 → 允许的 `any` 处数（R40 实测；**只减不增**，降到 0 就把行删掉） */
const BASELINE = {
  'apps/web/src/components/PdfPages.vue': 4,
};

/** 命中形态（类型位置的 `any`；`anyName` / `anything` 这类标识符不算） */
const ANY_RE = /(?::\s*any\b|\bas\s+any\b|<\s*any\s*>|\bany\s*\[\s*\]|\b(?:Array|Record)\s*<[^>]*\bany\b)/;

/** 报告里的扫描范围（默认就是 `apps/web/src`；负例自检时会显示临时目录） */
const SCOPE = WEB_SRC === path.join(ROOT, 'apps', 'web', 'src') ? 'apps/web/src' : WEB_SRC;

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.git') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else if (EXTS.includes(path.extname(ent.name))) out.push(full);
  }
  return out;
}

const relOf = (p) => {
  const r = path.relative(ROOT, p).split(path.sep).join('/');
  return r.startsWith('..') ? path.basename(p) : r;
};

/** 剥块注释（保留换行 ⇒ 行号不变）+ 剥字符串/模板字面量，只留「代码」 */
function codeOnly(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/'(?:\\[\s\S]|[^'\\\n])*'/g, "''")
    .replace(/"(?:\\[\s\S]|[^"\\\n])*"/g, '""')
    .split('\n')
    .map((l) => (/^\s*(\/\/|\*)/.test(l) ? ' '.repeat(l.length) : l))
    .join('\n');
}

const hits = [];
for (const file of walk(WEB_SRC)) {
  const code = codeOnly(fs.readFileSync(file, 'utf8'));
  code.split('\n').forEach((line, i) => {
    if (ANY_RE.test(line)) hits.push({ file: relOf(file), line: i + 1, text: line.trim() });
  });
}

const byFile = {};
for (const h of hits) byFile[h.file] = (byFile[h.file] ?? 0) + 1;
const extra = Object.entries(byFile).filter(([f, n]) => n > (BASELINE[f] ?? 0));
const allowed = Object.values(BASELINE).reduce((a, b) => a + b, 0);
const extraHits = hits.filter((h) => (BASELINE[h.file] ?? 0) < (byFile[h.file] ?? 0));

if (process.argv.includes('--json')) {
  process.stdout.write(
    `${JSON.stringify({ ok: extra.length === 0, total: hits.length, baseline: allowed, byFile, extra, hits }, null, 2)}\n`,
  );
} else {
  const ok = extra.length === 0;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  no-explicit-any  ${SCOPE} 显式 any ${hits.length} 处（基线 ${allowed}）` +
      (extra.length ? `；越界：${extra.map(([f, n]) => `${f} ${n}>${BASELINE[f] ?? 0}`).join('、')}` : ''),
  );
  // 越界时给出 `文件:行: 代码`，方便直接改
  for (const h of extraHits) console.log(`  ${h.file}:${h.line}: ${h.text}`);
  for (const [f, n] of Object.entries(byFile)) {
    if (n <= (BASELINE[f] ?? 0)) console.log(`  （基线内）${f}: ${n} 处`);
  }
}
process.exit(extra.length ? 1 : 0);
