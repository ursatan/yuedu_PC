#!/usr/bin/env node
/**
 * 包内静态依赖环体检（Tarjan SCC）
 *
 * 用法：
 *   node scripts/cycle-check.mjs packages/core      # 指定包（自动扫 <包>/src）
 *   node scripts/cycle-check.mjs packages           # 指定目录（直接扫该目录下 *.ts）
 *   node scripts/cycle-check.mjs                    # 缺省扫 packages/*\/src
 *
 * 口径（R20 Task 2）：
 *   · 只看**静态** import / export-from（含 `import type` 与副作用 `import 'x'`）；
 *     动态 `import()` 不算——它不产生模块初始化期的循环依赖。
 *   · 只跟**相对路径**（`./` `../`）在包内走；裸包名（`node:fs`、第三方）不纳入包内环检测。
 *   · `export … from` 与 `import` 同等对待：TypeScript 里两者都会进模块图，环要一起拆。
 *   · 注释里的示例 import 不算（先剥注释再扫），否则文档里的代码片段会造出假环。
 *
 * 输出：无环 ⇒ 打印统计后 exit 0；有环 ⇒ 逐个 SCC 打印环上文件与环内边，exit 1。
 * 无新依赖、只读仓库（不写任何文件）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXTS = ['.ts', '.tsx', '.mts', '.cts'];

/** 收集 *.ts（跳过 node_modules / 产物目录） */
function collect(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.git') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) collect(full, out);
    else if (EXTS.includes(path.extname(ent.name))) out.push(full);
  }
  return out;
}

/** 剥注释（块注释 + 整行 `//`），保留行号无关的代码主体；字符串里的 `//` 不动 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? ' '.repeat(line.length) : line))
    .join('\n');
}

/** 相对说明符 → 真实文件（补 .ts / /index.ts，兼容 NodeNext 的 `.js` 后缀写法） */
function resolveSpec(fromFile, spec) {
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), spec);
  const cands = [];
  const js = /\.(m|c)?js$/.exec(base);
  if (js) cands.push(base.slice(0, -js[0].length) + '.ts');
  cands.push(base, ...EXTS.map((e) => base + e), ...EXTS.map((e) => path.join(base, 'index' + e)));
  for (const c of cands) {
    try {
      if (fs.statSync(c).isFile()) return c;
    } catch {
      /* 继续试下一个候选 */
    }
  }
  return null;
}

/** 抽一个文件的静态依赖边：[{ to, typeOnly, line }] */
function edgesOf(file) {
  const code = stripComments(fs.readFileSync(file, 'utf8'));
  const out = [];
  const lineAt = (offset) => code.slice(0, offset).split('\n').length;
  const add = (spec, typeOnly, offset) => {
    const to = resolveSpec(file, spec);
    if (to) out.push({ to, typeOnly, line: lineAt(offset) });
  };
  // import … from 'x'   /   export … from 'x'
  const withFrom = /(?:^|[\n;}])\s*(?:import|export)\s+(type\s+)?[\s\S]*?\bfrom\s*['"]([^'"]+)['"]/g;
  let m;
  while ((m = withFrom.exec(code))) {
    // 行号按 `import`/`export` 关键字算：匹配起点是上一个语句的分隔符，属于上一行
    add(m[2], Boolean(m[1]), m.index + m[0].search(/\b(?:import|export)\b/));
  }
  // 副作用 import 'x'
  const sideEffect = /(?:^|[\n;}])\s*import\s*['"]([^'"]+)['"]/g;
  while ((m = sideEffect.exec(code))) {
    add(m[1], false, m.index + m[0].search(/\bimport\b/));
  }
  return out;
}

/** Tarjan（迭代写法，避免深链爆栈） */
function sccs(nodes, adj) {
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const result = [];
  let counter = 0;

  for (const root of nodes) {
    if (index.has(root)) continue;
    const work = [{ v: root, i: 0, edges: adj.get(root) ?? [] }];
    index.set(root, counter);
    low.set(root, counter++);
    stack.push(root);
    onStack.add(root);
    while (work.length) {
      const frame = work[work.length - 1];
      if (frame.i < frame.edges.length) {
        const w = frame.edges[frame.i++];
        if (!index.has(w)) {
          index.set(w, counter);
          low.set(w, counter++);
          stack.push(w);
          onStack.add(w);
          work.push({ v: w, i: 0, edges: adj.get(w) ?? [] });
        } else if (onStack.has(w)) {
          low.set(frame.v, Math.min(low.get(frame.v), index.get(w)));
        }
      } else {
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1];
          low.set(parent.v, Math.min(low.get(parent.v), low.get(frame.v)));
        }
        if (low.get(frame.v) === index.get(frame.v)) {
          const comp = [];
          let w;
          do {
            w = stack.pop();
            onStack.delete(w);
            comp.push(w);
          } while (w !== frame.v);
          result.push(comp);
        }
      }
    }
  }
  return result;
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

function scan(target) {
  const files = collect(target);
  const set = new Set(files);
  const adj = new Map();
  const edgeInfo = new Map(); // "a->b" => { typeOnly, line }
  let edgeCount = 0;
  for (const f of files) {
    const outs = edgesOf(f);
    adj.set(
      f,
      outs.map((e) => e.to),
    );
    edgeCount += outs.length;
    for (const e of outs) {
      if (!set.has(e.to)) continue;
      edgeInfo.set(`${f}->${e.to}`, { typeOnly: e.typeOnly, line: e.line });
    }
  }

  const cycles = sccs(files, adj)
    .filter((c) => c.length > 1 || (adj.get(c[0]) ?? []).includes(c[0]))
    .map((c) => c.sort());
  // 环内边（只保留 SCC 内部的边）
  const withEdges = cycles.map((comp) => {
    const inside = new Set(comp);
    const seen = new Map();
    for (const f of comp) {
      for (const to of adj.get(f) ?? []) {
        if (!inside.has(to)) continue;
        const info = edgeInfo.get(`${f}->${to}`) ?? {};
        const key = `${f}->${to}`;
        // 同一对文件可能有多条 import（值 + 类型各一行），环里只列一次
        if (!seen.has(key)) seen.set(key, { from: rel(f), to: rel(to), line: info.line, typeOnly: info.typeOnly });
        else if (!info.typeOnly) seen.get(key).typeOnly = false;
      }
    }
    return { files: comp.map(rel), edges: [...seen.values()] };
  });

  console.log(`扫描目录：${rel(target)}`);
  console.log(`文件 ${files.length} 个，静态相对 import/export-from 边 ${edgeCount} 条，SCC ${cycles.length} 个`);
  if (!cycles.length) {
    console.log('无包内静态环 —— exit 0');
    return 0;
  }
  withEdges.forEach((c, i) => {
    const typeOnly = c.edges.length > 0 && c.edges.every((e) => e.typeOnly);
    console.log(`\n环 ${i + 1}（${c.files.length} 文件${typeOnly ? '，全部为 type-only' : ''}）：`);
    for (const f of c.files) console.log(`  · ${f}`);
    for (const e of c.edges) {
      console.log(`    ${e.from}:${e.line} -> ${e.to}${e.typeOnly ? '  [type-only]' : ''}`);
    }
  });
  console.log(`\n共 ${cycles.length} 个包内静态环 —— exit 1`);
  return 1;
}

const arg = process.argv[2] ?? 'packages';
let targets;
if (process.argv[2]) {
  const base = path.resolve(ROOT, process.argv[2]);
  targets = [fs.existsSync(path.join(base, 'src')) ? path.join(base, 'src') : base];
} else {
  targets = fs
    .readdirSync(path.join(ROOT, 'packages'), { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(ROOT, 'packages', e.name, 'src')))
    .map((e) => path.join(ROOT, 'packages', e.name, 'src'));
}

let code = 0;
for (const t of targets) code |= scan(t);
process.exit(code);
