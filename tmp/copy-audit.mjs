import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIRS = ['apps/web/src/views', 'apps/web/src/components'];
const PATTERNS = [
  [/`[A-Za-z_][\w.]*`/, '代码标识（反引号）'],
  [/上游|Legado 的|AppConfig|ThemeConfig|pref_config/, '上游对照/内部配置名'],
  [/#\d{2,4}/, '票号'],
  [/本仓|本实现|引擎侧|服务端|payload|engine/, '实现视角'],
  [/不移植|无对应能力|能力边界/, '内部取舍说明'],
];
const rows = [];
for (const dir of DIRS) {
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.vue')) continue;
    const src = readFileSync(join(dir, f), 'utf8');
    const m = /\n<template>([\s\S]*?)\n<\/template>/.exec(src);
    if (!m) continue;
    const lines = src.split('\n');
    const start = lines.findIndex((l) => l.trim() === '<template>');
    // 先剥掉 HTML 注释（含跨行），否则开发注释全被当成可见文案
    const view = m[1].replace(/<!--[\s\S]*?-->/g, (mm) => mm.replace(/[^\n]/g, ' ')).split('\n');
    view.forEach((line, i) => {
      const t = line.trim();
      if (!t || t.startsWith('<!--') || t.startsWith('//')) return;
      // 只取「>text<」形态的可见文本
      const vis = /^[^<>]*>[^<>{}]+</.test(t) || /^[\u4e00-\u9fa5]/.test(t);
      if (!vis) return;
      if (!/[\u4e00-\u9fa5]/.test(t)) return;
      for (const [re, label] of PATTERNS) {
        if (re.test(t)) { rows.push({ file: f, line: start + i + 2, label, text: t.slice(0, 150) }); break; }
      }
    });
  }
}
const byFile = new Map();
for (const r of rows) { if (!byFile.has(r.file)) byFile.set(r.file, []); byFile.get(r.file).push(r); }
let out = `# UI 文案审计清单（自动扫描）\n\n> 生成：\`node tmp/copy-audit.mjs\`；只扫**模板里可见的中文文本**，不含注释与 CSS。\n> 命中 ${rows.length} 处，分布 ${byFile.size} 个文件。\n\n`;
for (const [file, list] of [...byFile.entries()].sort((a, b) => b[1].length - a[1].length)) {
  out += `## ${file}（${list.length}）\n\n| 行 | 类型 | 文案 |\n|---|---|---|\n`;
  for (const r of list) out += `| ${r.line} | ${r.label} | ${r.text.replace(/\|/g, '\\|')} |\n`;
  out += '\n';
}
writeFileSync('docs/live/ui-copy-audit.md', out);
console.log('命中', rows.length, '文件', byFile.size);
for (const [f, l] of [...byFile.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8)) console.log(' ', f, l.length);
