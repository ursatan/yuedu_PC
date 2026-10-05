#!/usr/bin/env node
/**
 * 探针/脚本**语法预检**（`#295`）。
 *
 * ## 为什么需要它（本仓反复踩的坑）
 * 探针里大量出现「JS 里嵌 JS」的写法：
 *
 *     const r = await evalJs(`(async () => {
 *       // 页面里执行的代码
 *       const x = document.querySelector('.rd-toc');   // ← 这里若写反引号就炸
 *     })()`);
 *
 * 外层是**模板字符串**，所以内层注释里只要出现一个反引号（比如把编号写成 `` `#294` ``、
 * 把函数名写成 `` `loadNext` ``），模板字符串就会**提前终止** ⇒ 整个文件 SyntaxError。
 * 本仓 2026-10 前后为同一个坑炸了 **7 次**（probe-282 / probe-292-294 等）。
 *
 * 症状为什么特别坑人：报错信息是 `SyntaxError: missing ) after argument list`，
 * 指向**模板字符串开头那一行**（如 `const b5 = await evalJs(\`(async () => {`），
 * 而不是真正写了反引号的那一行 —— 人会先去怀疑那一大段逻辑，白花时间。
 *
 * ## 它做什么
 * 对 `scripts/*.mjs`（以及显式传入的路径）跑 `node --check`，**全部一次跑完再报**，
 * 退出码非 0 时列出所有失败文件 + 原始报错。花 50ms，把「跑起来 30 秒后才炸」
 * 变成「改完立刻知道」。
 *
 * 用法：
 *   node scripts/check-script-syntax.mjs            # 扫 scripts/ 下的 .mjs
 *   node scripts/check-script-syntax.mjs tmp/a.mjs  # 只检查指定文件
 *
 * ⚠️ 为什么用**异步** spawn 而不是 execFileSync：本机（Windows + 沙箱）同步 spawn 子进程
 *    会直接 EBUSY（`spawnSync ... EBUSY`），异步 spawn 正常。踩过，别再改回去。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '..');

/** 跑 `node --check <file>`：只解析不执行 —— 安全、快。返回 {ok, out} */
function checkSyntax(file) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--check', file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('error', (e) => resolve({ ok: false, out: 'spawn 失败：' + e.message }));
    p.on('close', (code) => resolve({ ok: code === 0, out }));
  });
}

/** 收集待检文件：显式参数优先，否则扫 scripts/ 下所有 .mjs（不递归子目录，避免扫到大目录） */
function collect(argv) {
  if (argv.length) return argv.map((p) => path.resolve(p));
  const dir = path.join(REPO, 'scripts');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => path.join(dir, f));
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

if (!bad.length) {
  console.log(`语法预检通过：${files.length} 个脚本。`);
  process.exit(0);
}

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
process.exit(1);
