#!/usr/bin/env node
/**
 * 规则二：`apps/web/src` 的样式里禁止**裸 `!important`**（R40 / B5-1）
 *
 * 为什么：R38 的令牌体系（`--seek-*` / `--rd-*` 等变量 + 层级化选择器）一旦被 `!important`
 * 硬顶，令牌就形同虚设，改一个值要在多处「再 important 一次」才能压过 —— 可维护性直接归零。
 * 本轮**零新依赖**（不动 `pnpm-lock.yaml`，仓库也没有 stylelint），用静态扫描实现：
 *
 * 口径：
 *   · 只扫 `apps/web/src/**` 的 `<style>` 块（`.vue`）与独立样式文件（`.css/.scss/.less`）；
 *   · 剥 CSS 注释（`/* … *​/`）⇒ 文档里提到 `!important` 不算（ReaderOverlay 就有两处说明）；
 *   · **JS 里拼的 CSS 字符串不算**（`SiteCustomizeDialog` / `RichIntro` / `utils/html-shell.ts`）：
 *     那些是注入到**第三方站点页面**的样式，作用域不受我们控制，只能靠 `!important` 顶过站点规则；
 *   · **存量基线冻结**（只减不增，按「文件 → 处数」）：越界 ⇒ 红，并给出 `文件:行` + 就近选择器。
 *
 * `YUEDU_LINT_WEB_SRC` 可把扫描根指到临时目录（`scripts/guardrail-selftest.mjs` 的负例用）。
 * 零依赖、只读仓库。用法：`node scripts/check-no-important.mjs [--json]`
 * 退出码：0 未超基线 / 1 有新增裸 `!important`
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_SRC = process.env.YUEDU_LINT_WEB_SRC
  ? path.resolve(process.env.YUEDU_LINT_WEB_SRC)
  : path.join(ROOT, 'apps', 'web', 'src');
const STYLE_EXTS = ['.css', '.scss', '.less'];

/** 存量基线：文件 → 允许的 `!important` 处数（R40 实测；**只减不增**，烧到 0 就删行） */
const BASELINE = {
  'apps/web/src/components/HighlightRuleEditDialog.vue': 1,
  'apps/web/src/components/MediaPlayer.vue': 2,
  'apps/web/src/components/PlayerOverlay.vue': 1,
  'apps/web/src/components/ReaderOverlay.vue': 13,
  'apps/web/src/components/ReplaceRuleDialog.vue': 1,
  'apps/web/src/components/SourceLoginDialog.vue': 1,
  'apps/web/src/components/VerifyCodeOverlay.vue': 3,
  'apps/web/src/layouts/MainLayout.vue': 1,
  'apps/web/src/styles/theme.css': 1,
};

/** 报告里的扫描范围（默认就是 `apps/web/src`；负例自检时会显示临时目录） */
const SCOPE = WEB_SRC === path.join(ROOT, 'apps', 'web', 'src') ? 'apps/web/src' : WEB_SRC;

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.git') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else if (ent.name.endsWith('.vue') || STYLE_EXTS.includes(path.extname(ent.name))) out.push(full);
  }
  return out;
}

const relOf = (p) => {
  const r = path.relative(ROOT, p).split(path.sep).join('/');
  return r.startsWith('..') ? path.basename(p) : r;
};

/**
 * 取出要检查的样式文本：`.vue` 只取 `<style …>` 块（行号按原文折算）。
 * 返回 `[{ offset, text }]`，`offset` = 该块在原文中的起始行号 - 1。
 */
function styleBlocks(file, src) {
  if (!file.endsWith('.vue')) return [{ offset: 0, text: src }];
  const out = [];
  // `^<style` 只认**顶格**的 SFC 块：`RichIntro.vue` 在 `<script>` 里拼了 `<style>…` 字符串
  // （注入给第三方站点页），缩进过的这类不算样式块。
  const re = /^<style[^>]*>([\s\S]*?)^<\/style>/gm;
  let m;
  while ((m = re.exec(src))) {
    const before = src.slice(0, m.index + m[0].indexOf('>') + 1);
    out.push({ offset: before.split('\n').length - 1, text: m[1] ?? '' });
  }
  return out;
}

/** 剥 CSS 注释（保留换行 ⇒ 行号不变） */
const stripCssComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));

const hits = [];
for (const file of walk(WEB_SRC)) {
  const src = fs.readFileSync(file, 'utf8');
  for (const block of styleBlocks(file, src)) {
    const lines = stripCssComments(block.text).split('\n');
    lines.forEach((line, i) => {
      if (!/!\s*important/i.test(line)) return;
      // 就近找选择器：向上回看 12 行里最后一个 `{` 之前的非空行
      let selector = '';
      for (let k = i; k >= Math.max(0, i - 12); k--) {
        const t = (lines[k] ?? '').trim();
        if (!t) continue;
        selector = t.replace(/\{.*$/, '').trim() || t;
        if (t.includes('{')) break;
      }
      hits.push({ file: relOf(file), line: block.offset + i + 1, selector, text: line.trim() });
    });
  }
}

const byFile = {};
for (const h of hits) byFile[h.file] = (byFile[h.file] ?? 0) + 1;
const extra = Object.entries(byFile).filter(([f, n]) => n > (BASELINE[f] ?? 0));
const extraHits = hits.filter((h) => (BASELINE[h.file] ?? 0) < (byFile[h.file] ?? 0));
const allowed = Object.values(BASELINE).reduce((a, b) => a + b, 0);

if (process.argv.includes('--json')) {
  process.stdout.write(
    `${JSON.stringify({ ok: extra.length === 0, total: hits.length, baseline: allowed, byFile, extra, hits }, null, 2)}\n`,
  );
} else {
  const ok = extra.length === 0;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  no-important     ${SCOPE} 样式里的 !important ${hits.length} 处（基线 ${allowed}）` +
      (extra.length ? `；越界：${extra.map(([f, n]) => `${f} ${n}>${BASELINE[f] ?? 0}`).join('、')}` : ''),
  );
  for (const h of extraHits) console.log(`  ${h.file}:${h.line}: ${h.selector || '(未识别选择器)'}  ← ${h.text}`);
  for (const [f, n] of Object.entries(byFile)) {
    if (n <= (BASELINE[f] ?? 0)) console.log(`  （基线内）${f}: ${n} 处`);
  }
}
process.exit(extra.length ? 1 : 0);
