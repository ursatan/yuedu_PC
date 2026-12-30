#!/usr/bin/env node
/**
 * R55 · **设计档位守卫**（字号 6+3 / 断点 5 / 动效 3 / 按钮 3）
 *
 * 为什么要有它：`audit-ui` 只答「有没有小字/假按钮」，不回答「字号是不是在一个有限的档位里」。
 * 没有守卫时，「顺手写个 13.5px / 720px / 0.18s」会持续渗进来，档位表就永远只是文档。
 *
 * 判据（与 `styles/theme.css` 的 `:root` 注释同一口径）：
 *  · 字号：正文六档 `10.5 / 11 / 11.5 / 12 / 12.5 / 13` + 标题三档 `15 / 19 / 26`；
 *    装饰字（图标字 / 封面占位 / 品牌字形）≥29px 单列，由 baseline 逐条登记；
 *  · 断点：`1280 / 1100 / 1024 / 860 / 760`（媒体查询里写死像素，变量进不去 `@media`）；
 *  · 动效：`transition` 的时长只许 `var(--dur-1|2|3)`；`1ms`（减少动效兜底）放行；
 *  · 按钮：`.btn*` 的 `height/min-height` 只许 `22 / 26 / 32`（或对应 `var(--btn-h-*)`）。
 *
 * 与「基线」的关系：先把存量按**文件**登记进 `design-scale-baseline.json`，之后
 * **只许减少**——新增一处越档就红。收缩后跑 `--update` 把基线一起改小（diff 里能看见）。
 *
 * 用法：`node apps/web/scripts/check-design-scale.mjs [--update] [--json]`
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SRC = path.join(ROOT, 'apps/web/src');
const BASELINE = path.join(ROOT, 'apps/web/scripts/design-scale-baseline.json');
const argv = process.argv.slice(2);
const UPDATE = argv.includes('--update');
const JSON_OUT = argv.includes('--json');

const FONT_OK = new Set(['10.5', '11', '11.5', '12', '12.5', '13', '15', '19', '26']);
const BP_OK = new Set(['1280', '1100', '1024', '860', '760']);
const BTN_OK = new Set(['22', '26', '32']);

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(vue|css)$/.test(e.name)) files.push(p);
  }
})(SRC);

/** 只扫样式块（`.vue` 的 `<style>`；`.css` 全文），JS 里的内联数值不算 */
function stylesOf(file, src) {
  if (!file.endsWith('.vue')) return src;
  return [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
}

const hits = { font: [], breakpoint: [], button: [], duration: [] };
for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const css = stylesOf(file, fs.readFileSync(file, 'utf8'));
  const push = (bucket, value, extra = '') => hits[bucket].push(`${rel}${extra}::${value}`);

  for (const m of css.matchAll(/font-size:\s*([\d.]+)px/g)) {
    if (!FONT_OK.has(m[1]) && Number(m[1]) < 29) push('font', m[1]);
  }
  for (const m of css.matchAll(/@media[^{]*max-width:\s*(\d+)px/g)) {
    if (!BP_OK.has(m[1])) push('breakpoint', m[1]);
  }
  for (const m of css.matchAll(/\.btn[\w.\- ]*\{[^}]*?(?:min-)?height:\s*([\d.]+)px/g)) {
    if (!BTN_OK.has(m[1])) push('button', m[1]);
  }
  // `transition` 里出现裸时长（`1ms` 是减少动效兜底）
  for (const m of css.matchAll(/transition(?:-duration)?\s*:\s*([^;}]+)/g)) {
    for (const d of m[1].matchAll(/(\d*\.?\d+)(ms|s)\b/g)) {
      const ms = d[2] === 's' ? Number(d[1]) * 1000 : Number(d[1]);
      if (ms > 1) push('duration', `${d[1]}${d[2]}`);
    }
  }
}

/** 基线按「桶 + 文件」计数（行号会漂，不写进行号） */
function countByFile(list) {
  const m = {};
  for (const item of list) {
    const file = item.split('::')[0];
    m[file] = (m[file] ?? 0) + 1;
  }
  return m;
}
const current = {
  font: countByFile(hits.font),
  breakpoint: countByFile(hits.breakpoint),
  button: countByFile(hits.button),
  duration: countByFile(hits.duration),
};

if (UPDATE) {
  fs.writeFileSync(BASELINE, `${JSON.stringify({ updatedAt: new Date().toISOString().slice(0, 10), note: 'R55 存量基线：只许减少', ...current }, null, 2)}\n`, 'utf8');
  console.log(`[design-scale] 基线已写入 ${path.relative(ROOT, BASELINE)}`);
  process.exit(0);
}

const base = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
const worse = [];
for (const bucket of ['font', 'breakpoint', 'button', 'duration']) {
  for (const [file, n] of Object.entries(current[bucket] ?? {})) {
    const allowed = Number(base[bucket]?.[file] ?? 0);
    if (n > allowed) worse.push(`${bucket} ${file}: ${n} > 基线 ${allowed}`);
  }
}
const total = Object.fromEntries(['font', 'breakpoint', 'button', 'duration'].map((k) => [k, (hits[k] ?? []).length]));
if (JSON_OUT) {
  console.log(JSON.stringify({ ok: worse.length === 0, total, worse }, null, 2));
} else {
  console.log(
    `[design-scale] 越档 字号 ${total.font} / 断点 ${total.breakpoint} / 按钮 ${total.button} / 动效 ${total.duration}` +
      `（基线内 ${worse.length === 0 ? '通过' : '超基线'}）`,
  );
  for (const w of worse) console.log('  ✗ ' + w);
}
process.exit(worse.length === 0 ? 0 : 1);
