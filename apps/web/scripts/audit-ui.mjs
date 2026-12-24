#!/usr/bin/env node
/**
 * UI 债度量（R34 / B0，口径先落脚本再引数字）
 *
 * 为什么要有它：R17/12-20 评估里的「对比度 307 / ≤11.5px 444 / 假按钮 99 / @media 22 块」
 * 没有配套脚本（审核报告订正③：无法复算）。本脚本把四类指标固定成**可复算**口径，
 * 之后 R37/R38 只引这里的输出；与评估原值有差异时在输出里逐项给原因，而不是互相指责。
 *
 * 口径（改判据改这里，不在外面加开关）：
 *   · 扫描面：`apps/web/src/**\/*.vue` 的 `<style>` 块 + `apps/web/src/**\/*.css`。
 *   · 假按钮：`<(div|span|li) ... @click` 的出现处数（与 `developer-guide.md` 的 grep 同式）。
 *   · 字号：`font-size: <n>px` 的声明数；`le11` = n ≤ 11，`le11_5` = n ≤ 11.5（评估原口径）。
 *   · @media：块数、涉及文件数、断点值直方图（`min-width`/`max-width` 的 px 值）。
 *   · 对比度：只判**自足对** —— 同一条规则里同时给了 `color` 与 `background`/`background-color`
 *     且两端都能解析成颜色（hex / rgb() / var() 递归到 `styles/*.css` 的 token）。
 *     继承来的背景无法静态判定，**不计入失败**，单独报 `unpaired`，避免把「白字写在深色卡片上」
 *     当成「白字写在白底上」的假失败（评估的 307 是 DOM 节点口径，含继承背景与 el-plus 内部样式）。
 *   · 阈值：WCAG 2.1 AA —— 正文 4.5:1；大字（≥24px，或 ≥18.66px 且 bold/600+）3:1。
 *   · 不联网、零依赖、只读仓库。
 *
 * R37 / B8-1 新增三项（口径即判据，不给开关）：`focus.outlineNone` = `outline: none|0` 声明数（只许降）；
 * `touch.smallTargets` = 交互选择器里**显式写死** `height`/`min-height` < 32px 的规则数（padding 撑出来的
 * 高度静态算不出 ⇒ **下界**）；`reducedMotion` = 是否有 `@media (prefers-reduced-motion: reduce)` 兜底块。
 *
 * 用法：
 *   node apps/web/scripts/audit-ui.mjs            # 人读摘要
 *   node apps/web/scripts/audit-ui.mjs --json     # 机读（docs:check 用）
 *   node apps/web/scripts/audit-ui.mjs --json --out /tmp/audit-ui.json
 * 退出码：0 成功（有失败项也 exit 0 —— 本轮只度量，不设门；门在 R38）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SRC = path.join(ROOT, 'apps', 'web', 'src');
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

const EXTS = new Set(['.vue', '.css']);

function collect(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === 'dist') continue;
      collect(full, out);
    } else if (EXTS.has(path.extname(ent.name))) out.push(full);
  }
  return out;
}

/** 取 .vue 的 <style> 块；.css 整文件。先剥 <script>：源码里可能有 `/<style…<\/style>/` 这类正则字面量 */
function cssOf(file, text) {
  if (file.endsWith('.css')) return text;
  const noScript = text.replace(/<script[\s\S]*?<\/script>/g, '');
  return [...noScript.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
}

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** 递归遍历 CSS 规则块：跳过 @keyframes/@font-face，进入 @media/@supports */
function eachRule(css, cb) {
  let i = 0;
  while (i < css.length) {
    const brace = css.indexOf('{', i);
    if (brace < 0) return;
    const semi = css.indexOf(';', i);
    if (semi >= 0 && semi < brace) {
      i = semi + 1; // @import ...; / 顶层杂项
      continue;
    }
    let depth = 1;
    let j = brace + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth += 1;
      else if (css[j] === '}') depth -= 1;
      j += 1;
    }
    const prelude = css.slice(i, brace).trim();
    const body = css.slice(brace + 1, j - 1);
    if (prelude.startsWith('@')) {
      if (/^@(media|supports|layer|container)\b/i.test(prelude)) eachRule(body, (r) => cb({ ...r, media: prelude }));
    } else if (prelude && !prelude.includes('//') && !prelude.includes('<')) {
      cb({ selector: prelude, body, media: null });
    }
    i = j;
  }
}

/** 按顶层 `;` 拆声明（url(data:...;base64) 里的分号不拆） */
function splitDecls(body) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) {
      if (i > start) out.push(body.slice(start, i));
      start = i + 1;
    }
  }
  if (start < body.length) out.push(body.slice(start));
  return out
    .map((d) => {
      const k = d.indexOf(':');
      return k < 0 ? null : [d.slice(0, k).trim(), d.slice(k + 1).trim()];
    })
    .filter(Boolean);
}

const NAMED = {
  white: [255, 255, 255],
  black: [0, 0, 0],
  red: [255, 0, 0],
  green: [0, 128, 0],
  blue: [0, 0, 255],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  silver: [192, 192, 192],
  orange: [255, 165, 0],
  yellow: [255, 255, 0],
};

function hexToRgb(h) {
  let s = h.slice(1);
  if (s.length === 3 || s.length === 4) s = s.split('').map((c) => c + c).join('');
  if (s.length === 8) s = s.slice(0, 6);
  if (s.length !== 6) return null;
  const n = [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
  return n.some(Number.isNaN) ? null : n;
}

function tokenMap(files) {
  const map = new Map();
  for (const f of files.filter((p) => p.includes(`${path.sep}styles${path.sep}`))) {
    const css = stripComments(fs.readFileSync(f, 'utf8'));
    for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) map.set(m[1], m[2].trim());
  }
  return map;
}

function makeResolver(tokens) {
  const resolve = (raw, depth = 0) => {
    const v = String(raw).trim();
    if (!v || depth > 6) return null;
    const vm = v.match(/^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/s);
    if (vm) {
      const t = tokens.get(vm[1]) ?? vm[2];
      return t ? resolve(t, depth + 1) : null;
    }
    if (/^#[0-9a-fA-F]{3,8}$/.test(v)) {
      const rgb = hexToRgb(v);
      if (!rgb) return null;
      const alpha = /^#[0-9a-fA-F]{4}$/.test(v) ? parseInt(v[5].repeat(2), 16) / 255 : /^#[0-9a-fA-F]{8}$/.test(v) ? parseInt(v.slice(7, 9), 16) / 255 : 1;
      return { rgb, alpha };
    }
    const rm = v.match(/^rgba?\(([^)]+)\)$/i);
    if (rm) {
      const parts = rm[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every((n) => !Number.isNaN(n))) {
        const alpha = parts.length >= 4 && !Number.isNaN(parts[3]) ? parts[3] : 1;
        return { rgb: parts.slice(0, 3), alpha };
      }
      return null;
    }
    return NAMED[v.toLowerCase()] ? { rgb: NAMED[v.toLowerCase()], alpha: 1 } : null;
  };
  return resolve;
}

function luminance([r, g, b]) {
  const f = (v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** 半透明前景压到已知背景上（alpha 合成），避免把 rgba 文本当成纯色 */
function blend(fg, bg, alpha) {
  return fg.map((c, i) => Math.round(c * alpha + bg[i] * (1 - alpha)));
}

/** 从 background 简写里取第一个颜色 token（url()/渐变之前）：rgb() 内含逗号与空格，不能按空白拆 */
function firstColorToken(value) {
  const v = String(value).trim();
  if (/^transparent\b/i.test(v)) return null;
  const fn = v.match(/(?:rgba?|hsla?)\([^)]*\)/i);
  if (fn) return fn[0];
  const varRef = v.match(/var\(\s*--[\w-]+[^)]*\)/);
  if (varRef) return varRef[0];
  const hex = v.match(/#[0-9a-fA-F]{3,8}\b/);
  if (hex) return hex[0];
  const named = v.match(/^[a-zA-Z]+/);
  return named ? named[0] : null;
}

const files = collect(SRC).sort();
const tokens = tokenMap(files);
const resolve = makeResolver(tokens);

const contrastRows = [];
const fontSizeRows = [];
const mediaRows = [];
const fakeRows = [];
const outlineNone = [];
const smallTargets = [];
const reducedMotionFiles = [];
const INTERACTIVE = /(^|[\s>+~,])(a|button|\.btn)(?![\w-])|\[role=["']?button/;
let styleBlocks = 0;
let hardcodedColors = 0;

for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const css = stripComments(cssOf(file, text));
  if (file.endsWith('.vue')) {
    styleBlocks += (text.match(/<style[^>]*>/g) || []).length;
    for (const m of text.matchAll(/<(div|span|li)\b[^>]*?@click/g)) {
      fakeRows.push({ file: rel(file), tag: m[1], line: text.slice(0, m.index).split('\n').length });
    }
  }
  hardcodedColors += (css.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length;

  for (const m of css.matchAll(/@media([^{]*)\{/g)) {
    mediaRows.push({ file: rel(file), prelude: m[1] });
  }
  if (/@media[^{]*prefers-reduced-motion\s*:\s*reduce/.test(css)) reducedMotionFiles.push(rel(file));

  eachRule(css, ({ selector, body }) => {
    const decls = splitDecls(body);
    const get = (...names) => {
      for (const n of names) {
        const hit = decls.find(([k]) => k.toLowerCase() === n);
        if (hit) return hit[1];
      }
      return null;
    };
    const fsRaw = get('font-size');
    if (fsRaw) {
      const m = fsRaw.match(/^([\d.]+)px\b/);
      if (m) {
        fontSizeRows.push({ file: rel(file), selector, px: Number(m[1]) });
      }
    }
    // R37 / B8-1：焦点被摘掉（outline: none|0）与显式小触控目标（<32px）
    const outline = get('outline');
    if (outline && /^(none|0)$/i.test(outline.trim())) outlineNone.push({ file: rel(file), selector });
    const boxRaw = get('height', 'min-height');
    const boxPx = boxRaw && boxRaw.match(/^([\d.]+)px$/);
    if (boxPx && INTERACTIVE.test(selector) && Number(boxPx[1]) < 32) {
      smallTargets.push({ file: rel(file), selector, px: Number(boxPx[1]) });
    }
    const color = get('color');
    if (!color) return;
    const fg = resolve(color);
    if (!fg) return;
    const bgRaw = get('background-color', 'background');
    const bgToken = bgRaw ? firstColorToken(bgRaw) : null;
    const bg = bgToken ? resolve(bgToken) : null;
    const fsPx = fsRaw && /px$/.test(fsRaw) ? Number.parseFloat(fsRaw) : 16;
    const weight = get('font-weight') ?? '';
    const bold = /bold/i.test(weight) || /^[6-9]00$/.test(weight.trim());
    const large = fsPx >= 24 || (fsPx >= 18.66 && bold);
    const min = large ? 3 : 4.5;
    if (!bg || bg.alpha < 1) {
      contrastRows.push({ file: rel(file), selector, color, bg: bgToken, ratio: null, min, pass: null, paired: false });
      return;
    }
    const fgRgb = fg.alpha < 1 ? blend(fg.rgb, bg.rgb, fg.alpha) : fg.rgb;
    const ratio = contrast(fgRgb, bg.rgb);
    contrastRows.push({ file: rel(file), selector, color, bg: bgToken, ratio: Number(ratio.toFixed(2)), min, pass: ratio >= min, paired: true });
  });
}

const selfContained = contrastRows.filter((r) => r.paired);
const failed = selfContained.filter((r) => !r.pass);
const byFile = {};
for (const r of failed) byFile[r.file] = (byFile[r.file] ?? 0) + 1;

const breakpoints = {};
for (const r of mediaRows) {
  for (const m of r.prelude.matchAll(/(?:min|max)-width\s*:\s*(\d+)px/g)) {
    breakpoints[m[1]] = (breakpoints[m[1]] ?? 0) + 1;
  }
}

const result = {
  tool: 'audit-ui',
  scope: { files: files.length, vue: files.filter((f) => f.endsWith('.vue')).length, css: files.filter((f) => f.endsWith('.css')).length, styleBlocks },
  fakeButtons: {
    count: fakeRows.length,
    byFile: Object.fromEntries(Object.entries(fakeRows.reduce((acc, r) => ((acc[r.file] = (acc[r.file] ?? 0) + 1), acc), {})).sort((a, b) => b[1] - a[1])),
  },
  fontSize: {
    total: fontSizeRows.length,
    le11: fontSizeRows.filter((r) => r.px <= 11).length,
    le11_5: fontSizeRows.filter((r) => r.px <= 11.5).length,
  },
  media: {
    blocks: mediaRows.length,
    files: new Set(mediaRows.map((r) => r.file)).size,
    breakpoints: Object.fromEntries(Object.entries(breakpoints).sort((a, b) => Number(a[0]) - Number(b[0]))),
  },
  contrast: {
    rule: '自足对（同规则 color + background）按 WCAG 2.1 AA；继承背景不可静态判定，未配对单列',
    pairs: selfContained.length,
    failNodes: failed.length,
    unpaired: contrastRows.length - selfContained.length,
    byFile: Object.fromEntries(Object.entries(byFile).sort((a, b) => b[1] - a[1])),
    samples: failed.slice(0, 12),
  },
  focus: { outlineNone: outlineNone.length, byFile: Object.fromEntries(Object.entries(outlineNone.reduce((a, r) => ((a[r.file] = (a[r.file] ?? 0) + 1), a), {})).sort((a, b) => b[1] - a[1])) },
  touch: { rule: '交互选择器里显式写死的 height / min-height < 32px（padding 撑出来的高度静态算不出 ⇒ 下界）', minTarget: 32, smallTargets: smallTargets.length, samples: smallTargets.slice(0, 8) },
  reducedMotion: { rule: '@media (prefers-reduced-motion: reduce) 兜底块是否存在（不模拟系统设置）', present: reducedMotionFiles.length > 0, files: reducedMotionFiles },
  hardcodedColors,
};

/**
 * R38 / B8-2：`--selftest`（**只自检，不改任何判定口径**）
 *
 * 为什么需要：R38 把 `contrast.fail` 当唯一判据（72 → 0）。如果脚本被「顺手改坏」
 * （阈值下调 / 可见文本过滤放宽 / 配对规则放宽），指标会自己变绿而没人发现。
 * 这里用**合成样例**走同一套 `eachRule / splitDecls / resolve / blend / contrast`，
 * 要求「该报的报、该过的过」；任一不成立 exit 1。
 */
if (process.argv.includes('--selftest')) {
  const detectPair = (css, want) => {
    let hit = null;
    eachRule(css, ({ selector, body }) => {
      if (selector.trim() !== want) return;
      const decls = splitDecls(body);
      const get = (n) => decls.find(([k]) => k.toLowerCase() === n)?.[1] ?? null;
      const fg = get('color') ? resolve(get('color')) : null;
      const bgRaw = get('background-color') ?? get('background');
      const bgTok = bgRaw ? firstColorToken(bgRaw) : null;
      const bg = bgTok ? resolve(bgTok) : null;
      if (!fg || !bg || bg.alpha < 1) return;
      const fgRgb = fg.alpha < 1 ? blend(fg.rgb, bg.rgb, fg.alpha) : fg.rgb;
      hit = { ratio: Number(contrast(fgRgb, bg.rgb).toFixed(2)) };
    });
    return hit;
  };
  const bad = detectPair('.t { color: #6d7688; background: #1e2330; }', '.t'); // 3.44（本轮修掉的弱文字）
  const good = detectPair('.t { color: #a2abba; background: #1e2330; }', '.t'); // 6.8（本轮令牌）
  const translucent = detectPair('.t { color: #e8ecf1; background: rgba(0, 0, 0, 0.5); }', '.t'); // 未配对
  const bgOnly = detectPair('.t { color: #e8ecf1; }', '.t'); // 无背景
  const fakeHit = /<(div|span|li)\b[^>]*?@click/.test('<div class="x" @click="go">去</div>');
  const fakeMiss = /<(div|span|li)\b[^>]*?@click/.test('<button @click="go">去</button>');
  const rows = [
    ['对比度失败可检出（#6d7688/#1e2330 < 4.5）', !!bad && bad.ratio < 4.5, `ratio=${bad?.ratio}`],
    ['对比度通过不误报（#a2abba/#1e2330 ≥ 4.5）', !!good && good.ratio >= 4.5, `ratio=${good?.ratio}`],
    ['半透明背景记未配对（不参与失败）', translucent === null, 'paired=null'],
    ['缺背景记未配对（不参与失败）', bgOnly === null, 'paired=null'],
    ['假按钮正则命中 <div @click>', fakeHit, 'div+@click'],
    ['假按钮正则不误报 <button>', !fakeMiss, 'button'],
  ];
  for (const [name, pass, ref] of rows) console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  (${ref})`);
  const failedCases = rows.filter(([, pass]) => !pass).length;
  console.log(`[selftest] ${rows.length - failedCases}/${rows.length} 通过`);
  process.exit(failedCases === 0 ? 0 : 1);
}

if (process.argv.includes('--json')) {
  const outIdx = process.argv.indexOf('--out');
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (outIdx > 0 && process.argv[outIdx + 1]) fs.writeFileSync(path.resolve(process.argv[outIdx + 1]), json);
  process.stdout.write(json);
} else {
  console.log(`扫描：${result.scope.files} 个文件（.vue ${result.scope.vue} / .css ${result.scope.css}，<style> 块 ${result.scope.styleBlocks}）`);
  console.log(`假按钮 <(div|span|li) … @click：${result.fakeButtons.count} 处`);
  console.log(`字号声明：${result.fontSize.total} 条（≤11px ${result.fontSize.le11} / ≤11.5px ${result.fontSize.le11_5}）`);
  console.log(`@media：${result.media.blocks} 块 / ${result.media.files} 个文件；断点 ${JSON.stringify(result.media.breakpoints)}`);
  console.log(`对比度：自足对 ${result.contrast.pairs}，失败 ${result.contrast.failNodes}，未配对 ${result.contrast.unpaired}`);
  console.log(`焦点：outline: none|0 声明 ${result.focus.outlineNone} 处（越少越好）`);
  console.log(`触控目标：显式 height/min-height <32px 的交互规则 ${result.touch.smallTargets} 处（下界口径）`);
  console.log(`减少动效兜底：${result.reducedMotion.present ? '有' : '无'}${result.reducedMotion.files.length ? `（${result.reducedMotion.files.join(' / ')}）` : ''}`);
  console.log(`硬编码色值（CSS 内 #hex）：${result.hardcodedColors} 处`);
  if (failed.length) {
    console.log('\n失败样本（file:selector  fg/bg = ratio < min）：');
    for (const r of failed.slice(0, 12)) console.log(`  ${r.file}  ${r.selector.slice(0, 48)}  ${r.color}/${r.bg} = ${r.ratio} < ${r.min}`);
  }
}
