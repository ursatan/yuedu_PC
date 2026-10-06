#!/usr/bin/env node
/**
 * 探针/脚本**静态护栏**（`#295` 起）—— 干两件事：
 *
 * ## ① 语法预检（`node --check`）
 * 扫 `scripts/*.mjs` + `scripts/pages/*.mjs`，**全部一次跑完再报**。花几十毫秒，
 * 把「跑起来 30 秒后才炸」变成「改完立刻知道」。
 *
 * ## ② 禁止「页面代码再写回模板字符串」（`D8` 方案 B 的机械保证）
 * 历史坑：探针把页面片段写在模板字符串里，内层注释只要出现一个反引号，
 * 模板串就**提前终止** ⇒ 整个文件 `SyntaxError: missing ) after argument list`，
 * 而且报错指向**模板串开头那一行**（`const b5 = await evalJs(\`(async () => {`），
 * 不是真正写了反引号的那行 —— 人会先去怀疑那一大段逻辑。本仓为此炸过 **7 次**。
 *
 * 2026-10-06 起按 `D8` 方案 B 收口：页面片段**外置**成 `scripts/pages/<探针名>.mjs` 里的
 * **真实函数**（反引号在普通注释里合法、编辑器按 JS 高亮、`node --check` 天然覆盖），
 * 探针侧只写 `evalJs(pageSrc(PG.xxx, 实参…))`。
 * 所以这里加一条硬规则：**`evalJs(...)` 的第一个实参不许是模板字符串**。
 * 于是「再踩同一个坑」从「靠记性」变成「跑一次预检就报错」。
 *
 * 用法：
 *   node scripts/check-script-syntax.mjs            # 扫 scripts/ + scripts/pages/
 *   node scripts/check-script-syntax.mjs tmp/a.mjs  # 只检查指定文件（仅语法）
 *
 * ⚠️ 为什么用**异步** spawn 而不是 execFileSync：本机（Windows + 沙箱）同步 spawn 子进程
 *    会直接 EBUSY（`spawnSync ... EBUSY`），异步 spawn 正常。踩过，别再改回去。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const REPO = path.resolve(import.meta.dirname, '..');

/** 跑 `node --check <file>`：只解析不执行 —— 安全、快。返回 {ok, out} */
function checkSyntax(file) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--check', file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => {
      out += d;
    });
    p.stderr.on('data', (d) => {
      out += d;
    });
    p.on('error', (e) => resolve({ ok: false, out: 'spawn 失败：' + e.message }));
    p.on('close', (code) => resolve({ ok: code === 0, out }));
  });
}

/** 递归收集目录下的 .mjs（`scripts/pages/` 只有一层，但递归更省心） */
function mjsDeep(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...mjsDeep(full));
    else if (e.name.endsWith('.mjs')) out.push(full);
  }
  return out;
}

/** 收集待检文件：显式参数优先，否则扫 scripts/（**含子目录** `pages/`） */
function collect(argv) {
  if (argv.length) return argv.map((p) => path.resolve(p));
  return mjsDeep(path.join(REPO, 'scripts'));
}

/**
 * `D8` 护栏：找出「`evalJs(...)` 第一个实参是模板字符串」的调用。
 * 只看顶层 `scripts/*.mjs`（探针）—— `_` 前缀是公共库，`pages/` 里本来就不该有 `evalJs`。
 */
function findInlinePageCode() {
  const dir = path.join(REPO, 'scripts');
  if (!fs.existsSync(dir)) return [];
  const hits = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.mjs') || name.startsWith('_') || name === 'check-script-syntax.mjs') continue;
    const abs = path.join(dir, name);
    const src = fs.readFileSync(abs, 'utf-8');
    const sf = ts.createSourceFile(name, src, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
    const visit = (node) => {
      if (ts.isCallExpression(node) && node.expression.getText(sf) === 'evalJs') {
        const a0 = node.arguments[0];
        if (a0 && (ts.isTemplateExpression(a0) || ts.isNoSubstitutionTemplateLiteral(a0))) {
          hits.push({ file: name, line: sf.getLineAndCharacterOfPosition(a0.getStart(sf)).line + 1 });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return hits;
}

const files = collect(process.argv.slice(2));
if (!files.length) {
  console.log('没有待检脚本。');
  process.exit(0);
}

const bad = [];
for (const f of files) {
  const r = await checkSyntax(f);
  if (!r.ok) bad.push({ f, out: r.out });
}

// `D8` 护栏（只在「全量扫」时生效；显式传路径时当纯语法检查用）
const inline = process.argv.length <= 2 ? findInlinePageCode() : [];

if (!bad.length && !inline.length) {
  console.log(`语法预检通过：${files.length} 个脚本（含 pages/）；页面片段全部已外置。`);
  process.exit(0);
}

if (bad.length) {
  console.error(`语法预检失败：${bad.length}/${files.length} 个脚本。`);
  for (const { f, out } of bad) {
    console.error(`\n── ${path.relative(REPO, f)} ──`);
    console.error(
      out
        .split('\n')
        .filter((l) => l.trim())
        .slice(0, 8)
        .join('\n'),
    );
  }
  console.error(
    '\n提示：若报 "missing ) after argument list" 且位置在 evalJs(`(async () => { 那一行，' +
      '\n几乎肯定是模板字符串内部（含注释）写了反引号 —— 把反引号去掉即可。',
  );
}

if (inline.length) {
  console.error(`\n★ 仍有 ${inline.length} 处「页面代码内联在模板字符串里」（D8 方案 B 禁止）：`);
  for (const h of inline.slice(0, 20)) console.error(`  ${h.file}:${h.line}`);
  if (inline.length > 20) console.error(`  …另有 ${inline.length - 20} 处`);
  console.error(
    '\n修法：把这段页面代码搬到 scripts/pages/<探针名>.mjs 里写成一个**真实函数**，' +
      '\n      调用点改成 `evalJs(pageSrc(PG.<函数名>[, 实参…]))`（原 `${expr}` 位置换成参数名）。',
  );
}

process.exit(1);
