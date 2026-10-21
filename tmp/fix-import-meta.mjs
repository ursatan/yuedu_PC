// 复刻 build-server.sh 的 sed 步骤（无 sh 环境下用 node 落盘执行，避免 PS 引号吃掉反斜杠）
import fs from 'node:fs';

const p = 'apps/desktop/server-bundle.mjs';
const before = fs.readFileSync(p, 'utf8');
const REPL = 'import_meta$1 = { url: require("node:url").pathToFileURL(__filename).href }';
const after = before
  .replace(/import_meta(\d*) = \{ \}/g, REPL)
  .replace(/import_meta(\d*) = \{\};/g, REPL);

const n = (before.match(/import_meta\d* = \{ \}/g) || []).length
  + (before.match(/import_meta\d* = \{\};/g) || []).length;
if (after !== before) fs.writeFileSync(p, after);
console.log(`import_meta 待补 ${n} 处；changed=${after !== before}`);
